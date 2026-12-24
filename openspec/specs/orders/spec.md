# orders Specification

## Purpose

定义业务应用接入与支付宝账号绑定、订单创建/查询/取消、2PC 状态与时间窗口、账号级串行锁以及订单级并发与错误语义。

## Requirements

### Requirement: 应用管理
管理员 SHALL 能创建业务应用并获得 AppID、AppSecret，可配置 callback_url，并可轮换 AppSecret；AppID 由系统生成且不可修改。

#### Scenario: 创建应用
- **WHEN** 管理员创建应用并填写回调 URL
- **THEN** 生成 app_id 与 app_secret，页面以掩码显示

#### Scenario: 轮换 AppSecret
- **WHEN** 管理员在应用列表点击「轮换 AppSecret」
- **THEN** 旧 Secret 立即失效，列表自动揭示一次新明文并提示保存

### Requirement: 业务 API 鉴权
业务 API SHALL 校验请求头 X-WoPay-App-Id、X-WoPay-Timestamp、X-WoPay-Nonce 与 X-WoPay-Signature（HMAC-SHA256），时间戳容差为 ±300 秒，nonce 在 300 秒内不可重复。

#### Scenario: 签名错误
- **WHEN** 请求签名与服务器计算不一致
- **THEN** 返回 401 SIGN_INVALID

#### Scenario: 重放请求
- **WHEN** 同一 nonce 在 300 秒内重复使用
- **THEN** 返回 401 并拒绝请求

### Requirement: 应用与支付宝账号绑定
每个支付宝账号 SHALL 至多绑定一个业务应用（business_app_id）；一个业务应用 MAY 绑定多个支付宝账号；订单 SHALL 只从该应用绑定的、已启用且已上传收款码的账号分配。

#### Scenario: 账号绑定到应用
- **WHEN** 管理员在账号表单选择所属业务应用并保存
- **THEN** 账号的 business_app_id 指向该应用，应用页展示已绑定账号

#### Scenario: 账号只能属于一个应用
- **WHEN** 管理员把已绑定应用 A 的账号改绑到应用 B
- **THEN** 账号仅归属于应用 B，不再参与应用 A 的新订单

#### Scenario: 有 pending 订单时禁止变更归属或停用
- **WHEN** 账号存在 pending 订单时管理员尝试删除、停用、换绑或替换/移除收款码
- **THEN** 操作被拒绝并提示先等待订单支付/过期或取消订单

### Requirement: 创建订单
系统 SHALL 提供 POST /api/v1/orders：接收 out_trade_no 与 amount（字符串小数，大于 0，最多两位）；out_trade_no 在同一应用内幂等；不再接受 expires_in；返回 order_no、out_trade_no、amount、status、pay_deadline、lock_expires_at、qr_code_url、paid_at、closed_at。

#### Scenario: 正常下单
- **WHEN** 应用提交 amount="10.00" 且存在空闲可用账号
- **THEN** 创建 pending 订单，返回上述字段，qr_code_url 指向该账号的静态收款码

#### Scenario: 重复 out_trade_no
- **WHEN** 同一应用再次提交相同 out_trade_no
- **THEN** 返回已有订单（200），不重新占锁、不刷新时间窗口

#### Scenario: 传入 expires_in 被忽略
- **WHEN** 应用在请求体中附带 expires_in
- **THEN** 系统忽略该字段，时间窗口仍由后台设置决定

#### Scenario: 全部账号忙
- **WHEN** 该应用绑定的所有启用账号均存在 pending 订单
- **THEN** 返回 409 ACCOUNT_BUSY，响应体包含 retry_after_seconds

#### Scenario: 无绑定可用账号
- **WHEN** 应用未绑定任何启用的支付宝账号
- **THEN** 返回 409 NO_BOUND_ALIPAY_ACCOUNT

#### Scenario: 账号缺少收款码
- **WHEN** 选中的账号未上传收款码
- **THEN** 返回 500 ACCOUNT_QR_CODE_MISSING

### Requirement: 账号级串行锁
同一支付宝账号同一时间 SHALL 至多存在一笔 status 为 pending 的订单，由数据库唯一部分索引保证；应用绑定多个账号时 SHALL 自动选择空闲账号（最近下单时间最久优先），不同账号可并行。

#### Scenario: 同账号并发第二单被拒绝
- **WHEN** 账号已有一笔 pending 订单，再次尝试在该账号创建订单
- **THEN** 数据库唯一约束拒绝，系统返回 409 ACCOUNT_BUSY

#### Scenario: 多账号并行
- **WHEN** 应用绑定 2 个账号且均空闲，同时下 2 单
- **THEN** 两单分别分配到 2 个账号，各自为 pending

### Requirement: 订单时间窗口
订单创建时 SHALL 记录 pay_deadline = created_at + pay_window_seconds（默认 90）与 lock_expires_at = pay_deadline + settlement_grace_seconds（默认 20）；匹配窗口结束为 lock_expires_at；90s 后不再引导付款但窗口内到账仍有效。

#### Scenario: 默认时间字段
- **WHEN** 使用默认设置创建订单
- **THEN** pay_deadline 为创建时间加 90 秒，lock_expires_at 为 pay_deadline 加 20 秒

#### Scenario: 超过 lock_expires_at 的流水不匹配
- **WHEN** 收入流水的 trans_dt 晚于 lock_expires_at
- **THEN** 该流水不匹配本订单

### Requirement: 取消订单
系统 SHALL 提供 POST /api/v1/orders/:out_trade_no/cancel（鉴权同创建订单，请求体为空）：仅 pending 且 now < pay_deadline 时置为 canceled、写 closed_at 并生成 order.canceled；pay_deadline 后返回 409 ORDER_SETTLING；已取消返回 200 幂等。

#### Scenario: 取消成功
- **WHEN** 订单为 pending 且当前时间早于 pay_deadline，业务方调用取消接口
- **THEN** 订单变为 canceled，closed_at 有值，生成 order.canceled 事件并释放账号锁

#### Scenario: 确认窗内取消被拒绝
- **WHEN** 订单为 pending 且当前时间不早于 pay_deadline，业务方调用取消接口
- **THEN** 返回 409 ORDER_SETTLING，订单保持 pending

#### Scenario: 已支付或已过期订单取消被拒绝
- **WHEN** 订单为 paid 或 expired 时调用取消接口
- **THEN** 分别返回 409 ORDER_ALREADY_PAID 或 409 ORDER_EXPIRED

#### Scenario: 已取消幂等
- **WHEN** 订单已为 canceled 时再次调用取消接口
- **THEN** 返回 200 与订单当前状态

#### Scenario: 订单不存在
- **WHEN** 业务方取消不存在的 out_trade_no
- **THEN** 返回 404 ORDER_NOT_FOUND

### Requirement: 订单过期
系统 SHALL 仅在一次成功轮询的查询结束时间覆盖 lock_expires_at 且订单仍为 pending 时，将其置为 expired、写 closed_at、生成 order.expired 并释放账号锁；轮询失败 SHALL NOT 触发过期。

#### Scenario: 成功轮询覆盖后过期
- **WHEN** 订单 lock_expires_at 已过且 Worker 完成一次查询结束时间晚于 lock_expires_at 的成功轮询仍未匹配到流水
- **THEN** 订单变为 expired，closed_at 有值，生成 order.expired 事件并释放账号锁

#### Scenario: 轮询失败不过期
- **WHEN** Worker 轮询支付宝失败，未取得覆盖 lock_expires_at 的成功结果
- **THEN** 订单保持 pending，不生成 order.expired

#### Scenario: 创建订单时补偿过期
- **WHEN** 创建订单时发现某账号存在 lock_expires_at 早于最近成功轮询覆盖时间的 pending 订单
- **THEN** 先将该订单置为 expired 并生成事件，再参与账号分配

### Requirement: 查询订单
系统 SHALL 提供 GET /api/v1/orders/:out_trade_no（鉴权同创建订单），返回 order_no、out_trade_no、amount、status、pay_deadline、lock_expires_at、qr_code_url、paid_at 与 closed_at；订单按应用隔离。

#### Scenario: 查询已支付订单
- **WHEN** 业务方查询已支付订单
- **THEN** 返回 status=paid、paid_at 与 closed_at 为 null

#### Scenario: 查询不存在的订单
- **WHEN** 业务方查询不存在或不属于该应用的 out_trade_no
- **THEN** 返回 404 ORDER_NOT_FOUND

### Requirement: 订单状态机
订单状态 SHALL 为 pending、paid、expired、canceled 之一；允许的迁移为 pending→paid、pending→expired、pending→canceled、expired→paid（后台人工关联）；所有迁移 SHALL 使用条件更新并在同一事务写入对应事件。

#### Scenario: 条件更新幂等
- **WHEN** 两条并发流程同时尝试把同一 pending 订单置为 paid
- **THEN** 只有一条成功（UPDATE ... WHERE status='pending' 受影响行数为 1），另一条按当前状态处理

#### Scenario: 人工关联 expired 订单
- **WHEN** 管理员把 orphan 流水人工关联到 expired 订单
- **THEN** 订单变为 paid、清空 closed_at，并补发 order.paid 事件

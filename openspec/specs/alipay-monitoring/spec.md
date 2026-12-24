# alipay-monitoring Specification

## Purpose

定义支付宝账号配置（含所属业务应用绑定与收款码）、账务流水轮询、过期证据、迟到流水捕获、流水去重、限流退避与测试查询。

## Requirements

### Requirement: 支付宝账号配置
管理员 SHALL 能创建、编辑、启用或停用支付宝账号。账号包含 AppID、bill_user_id 或 open_id、RSA2 应用私钥、支付宝公钥、所属业务应用（business_app_id）与收款码图片；账号不再包含匹配策略字段。

#### Scenario: 保存账号并加密私钥
- **WHEN** 管理员提交应用私钥并保存
- **THEN** 私钥以 AES-256-GCM 加密存储，页面与 API 不回显明文

#### Scenario: 缺少账号标识
- **WHEN** 账号既没有 bill_user_id 也没有 open_id
- **THEN** 保存被拒绝并提示

#### Scenario: 启用账号的前置校验
- **WHEN** 管理员尝试启用未绑定业务应用或未上传收款码的账号
- **THEN** 保存被拒绝并提示必须先绑定业务应用并上传收款码

#### Scenario: 账号只能绑定一个应用
- **WHEN** 管理员为账号选择一个所属业务应用并保存
- **THEN** 该账号归属于该应用，可参与该应用的新订单分配

### Requirement: 收款码上传
管理员 SHALL 能上传 PNG、JPEG 或 WebP 的收款码图片（不超过 2MB），并可通过公开只读地址 `/api/public/qr/account/:accountId` 访问该图片；收款码上传区在账号表单中始终显示。

#### Scenario: 上传合法图片
- **WHEN** 管理员上传不超过 2MB 的合法图片
- **THEN** 图片被保存并可经 `/api/public/qr/account/:accountId` 获取

#### Scenario: 拒绝非法文件
- **WHEN** 上传超过 2MB 或非图片文件
- **THEN** 返回错误且不保存

#### Scenario: 有 pending 订单时禁止变更收款码
- **WHEN** 账号存在 pending 订单时管理员提交新收款码或移除收款码
- **THEN** 变更被拒绝并提示先等待订单终态或取消订单

### Requirement: 账务流水轮询
Worker SHALL 对「存在 pending 订单」或「存在 expired 且 closed_at 在 late_receipt_grace_seconds 内」的启用账号调用 `alipay.data.bill.accountlog.query`，查询窗口为相关订单最早创建时间减 60 秒到当前时间（右开区间），窗口跨度不超过 31 天，并使用 RSA2 签名与响应验签。

#### Scenario: 无待付订单不查询
- **WHEN** 账号既没有 pending 订单，也没有处于迟到捕获窗口内的 expired 订单
- **THEN** 本轮不发起 accountlog.query 请求

#### Scenario: 查询窗口与分页
- **WHEN** 账号存在相关订单，最早创建时间为 T
- **THEN** start_time 为 T 减 60 秒（若早于 now − 31 天则取 now − 31 天），end_time 为当前时间；total_size 大于 page_size 时继续翻页（上限 5 页）

#### Scenario: 响应验签失败
- **WHEN** 支付宝响应验签不通过
- **THEN** 记录错误并重试，且不把空结果当作「没有收款」

### Requirement: 轮询覆盖与过期判定
Worker SHALL 在每次成功轮询后记录该账号的 last_success_at 与 last_covered_until（本轮查询 end_time），并仅对 lock_expires_at 早于 last_covered_until 的 pending 订单执行过期（置 expired、写 closed_at、生成 order.expired、释放账号锁）。

#### Scenario: 成功轮询覆盖后过期
- **WHEN** 订单 lock_expires_at 早于本轮成功查询的 end_time 且未匹配到流水
- **THEN** 订单置为 expired，生成 order.expired 事件并释放账号锁

#### Scenario: 轮询失败或未覆盖
- **WHEN** 本轮轮询失败，或查询 end_time 未越过 lock_expires_at
- **THEN** 不执行过期

### Requirement: 迟到流水捕获
订单 expired 后，Worker SHALL 在 late_receipt_grace_seconds（默认 120 秒）内继续轮询该账号，捕获的迟到流水以 account_log_id 去重入库并记为 orphan，不自动确认。

#### Scenario: 过期后迟到流水入库
- **WHEN** 订单 expired 后其窗口内的流水在迟到捕获窗口内被轮询到
- **THEN** 流水入库并标记为 orphan，可在后台人工关联到该 expired 订单

### Requirement: 流水去重与持久化
系统 SHALL 以 account_log_id 唯一约束将账务明细保存为 receipts，重复拉取不重复处理，并保留原始响应 JSON。

#### Scenario: 同一流水被重复拉取
- **WHEN** 同一 account_log_id 再次出现在 detail_list
- **THEN** 不插入新记录且不重复匹配或发事件

### Requirement: 限流与退避
系统 SHALL 对 USER_RATE_LIMIT 或 SYSTEM_RATE_LIMIT 至少等待 1 分钟再重试，对网络或系统错误使用指数退避，并在后台记录最近一次运行状态。

#### Scenario: 收到限流错误
- **WHEN** 网关返回 USER_RATE_LIMIT
- **THEN** 该账号下一轮查询至少等待 60 秒，并记录失败原因

### Requirement: 测试查询
管理员 SHALL 能在后台对指定账号手动发起一次 accountlog.query 并看到结果或错误。

#### Scenario: 应用未上线时测试
- **WHEN** 管理员在应用未上线时点「测试查询」
- **THEN** 页面显示支付宝返回的错误（如 isv.not-online-app），页面不崩溃

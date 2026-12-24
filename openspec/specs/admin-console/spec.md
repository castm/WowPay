# admin-console Specification

## Purpose

定义 WoPay 管理后台的登录会话、页面范围、敏感信息保护、账号与应用绑定、订单与流水页面以及可配置项。

## Requirements

### Requirement: 管理员登录
系统 SHALL 使用 ADMIN_USERNAME / ADMIN_PASSWORD_HASH 验证管理员登录，登录后用 HttpOnly Cookie 维持会话，表单请求带 CSRF 保护。

#### Scenario: 错误密码
- **WHEN** 使用错误密码登录
- **THEN** 拒绝登录且不设置会话

### Requirement: 管理页面
系统 SHALL 提供概览、支付宝账号、业务应用、订单、到账流水、事件投递、设置页面。

#### Scenario: 查看订单详情
- **WHEN** 管理员打开订单详情页
- **THEN** 显示金额、支付截止（pay_deadline）、锁到期（lock_expires_at）、关闭时间（closed_at）、所属账号、命中的流水、事件与投递记录

#### Scenario: 概览页
- **WHEN** 管理员打开概览页
- **THEN** 展示订单/流水/事件统计与最近记录，不显示匹配策略徽章

### Requirement: 敏感信息保护
系统 SHALL 在页面和 API 中对私钥、AppSecret 等敏感字段默认掩码显示；私钥仅提示已配置，AppSecret SHALL 允许已验证的管理员按需查看明文。

#### Scenario: 查看账号详情
- **WHEN** 管理员查看账号详情
- **THEN** 仅显示「私钥已配置」，不返回明文

#### Scenario: 编辑账号时不回显私钥
- **WHEN** 管理员打开账号编辑页
- **THEN** 应用私钥输入框不预填任何内容，留空保存表示沿用原私钥

#### Scenario: AppSecret 默认掩码并按需查看明文
- **WHEN** 管理员打开「业务应用」列表
- **THEN** 列表仅显示 AppSecret 掩码（如 `xxxxxx…xxxx`）；点击「显示明文」后通过受管理员会话保护的接口读取并展示明文，可复制或隐藏，明文不进入页面初始 HTML 与 URL

#### Scenario: 未登录访问 AppSecret 明文接口
- **WHEN** 未携带有效管理员会话或会话已失效时请求 `/api/admin/apps/<id>/secret`
- **THEN** 返回 401 且不泄露明文

#### Scenario: 轮换 AppSecret 后一次性展示新明文
- **WHEN** 管理员在应用列表点击「轮换 AppSecret」
- **THEN** 旧 Secret 立即失效，列表自动揭示一次新明文并提示保存；刷新页面后恢复掩码

### Requirement: 账号管理
管理员 SHALL 能在管理后台创建、编辑、启用/停用、删除支付宝账号；账号表单包含名称、AppID、bill_user_id、open_id、所属业务应用、应用私钥、支付宝公钥、收款码与启用状态，不包含匹配策略。

#### Scenario: 编辑支付宝账号
- **WHEN** 管理员在账号编辑页修改名称、AppID、`bill_user_id`、`open_id`、所属业务应用、应用私钥、支付宝公钥、收款码或启用状态并保存
- **THEN** 账号配置立即生效，列表显示「账号已保存修改。」

#### Scenario: 清除 `bill_user_id`
- **WHEN** 管理员同时清空 `bill_user_id` 与 `open_id` 后保存
- **THEN** 拒绝保存并提示「bill_user_id 与 open_id 至少填写一项」

#### Scenario: 替换或移除收款码
- **WHEN** 管理员在账号编辑页选择新图片替换原有收款码，或点击「移除」后保存
- **THEN** 替换时生成新文件并删除旧图片文件；移除时清空收款码并删除对应图片文件

#### Scenario: 启用账号校验
- **WHEN** 管理员启用未绑定业务应用或未上传收款码的账号
- **THEN** 保存被拒绝并提示

#### Scenario: 有 pending 订单时限制变更
- **WHEN** 账号存在 pending 订单时管理员尝试删除、停用、换绑、替换或移除收款码
- **THEN** 操作被拒绝并提示先等待订单终态或取消订单

#### Scenario: 收款码区域始终显示
- **WHEN** 管理员打开新增或编辑账号页
- **THEN** 始终显示收款码上传/替换/移除控件，不再显示匹配策略选择器或「无需收款码」提示

#### Scenario: 删除账号需二次确认
- **WHEN** 管理员在账号列表点击「删除」且账号无 pending 订单
- **THEN** 弹出确认对话框说明删除范围（凭证与收款码文件、Worker 停止轮询、已有订单/流水/事件保留不再关联）与不可恢复；仅在点击「确认删除」后执行删除，点「取消」、按 Esc 或点击遮罩层关闭对话框且不删除

#### Scenario: 列表操作列对齐
- **WHEN** 管理员查看账号/订单/流水等列表页
- **THEN** 列表单元格内容垂直居中对齐（键值对/长文本详情表保持顶部对齐）

### Requirement: 应用管理
管理员 SHALL 能创建、编辑业务应用并查看其绑定的支付宝账号；AppID 由系统生成且不可修改。

#### Scenario: 编辑业务应用
- **WHEN** 管理员在应用编辑页修改名称、回调 URL 或启用状态并保存
- **THEN** 应用配置立即生效，列表显示「应用已保存修改。」

#### Scenario: 应用展示绑定账号
- **WHEN** 管理员打开业务应用列表
- **THEN** 展示每个应用已绑定的支付宝账号数量/名称（只读）

#### Scenario: 编辑不存在的记录
- **WHEN** 管理员访问不存在的账号或应用编辑地址
- **THEN** 返回 404

### Requirement: 订单页面
订单列表 SHALL 展示订单号、商户订单号、金额、状态、支付截止（pay_deadline）、锁到期（lock_expires_at）、关闭时间（closed_at）与支付时间；订单详情 SHALL 提供手动标记已支付与取消订单操作。

#### Scenario: 订单列表
- **WHEN** 管理员打开订单列表
- **THEN** 展示上述列，不显示匹配策略与备注号列

#### Scenario: 手动操作
- **WHEN** 管理员在 pending 订单详情点击「手动标记已支付」或「取消订单」
- **THEN** 订单分别变为 paid 或 canceled，并生成对应事件

### Requirement: 到账流水页面
到账流水页 SHALL 展示流水方向、金额、入账时间、匹配状态与匹配订单；管理员 SHALL 能对 orphan 或 ambiguous 流水输入订单号人工关联。

#### Scenario: 人工关联到 pending 或 expired 订单
- **WHEN** 管理员对一笔 orphan 流水输入 pending 或 expired 订单号并点击「关联」
- **THEN** 订单变为 paid，流水记为 matched_manual，并生成或补发 order.paid 事件

### Requirement: 设置
系统 SHALL 允许配置轮询间隔、支付窗口（pay_window_seconds，默认 90）、确认窗（settlement_grace_seconds，默认 20）与迟到流水捕获窗口（late_receipt_grace_seconds，默认 120）；不再提供默认匹配策略与备注匹配字段。

#### Scenario: 修改轮询间隔
- **WHEN** 管理员把轮询间隔改为 5 秒
- **THEN** Worker 下一轮查询使用新值

#### Scenario: 修改支付窗口
- **WHEN** 管理员把支付窗口改为 60 秒、确认窗改为 30 秒并保存
- **THEN** 之后新建订单的 pay_deadline 与 lock_expires_at 按新值计算，已有订单不受影响

# WoPay 业务方 API

所有业务 API 需要签名鉴权。

## 鉴权头

| Header | 说明 |
| --- | --- |
| `X-WoPay-App-Id` | 业务应用的 AppID |
| `X-WoPay-Timestamp` | Unix 秒时间戳，容差 ±300 秒 |
| `X-WoPay-Nonce` | 随机串，300 秒内不可重复 |
| `X-WoPay-Signature` | HMAC-SHA256 签名（hex） |

签名原文：

```text
METHOD\nPATH\nTIMESTAMP\nNONCE\nhex(sha256(raw_body))
```

`signature = hex(HMAC-SHA256(appSecret, canonical))`

- `PATH` 只包含路径，不含域名和查询串。WoPay 默认挂载在 `/wopay` 子路径下：公开地址为 `https://<域名>/wopay/api/v1/orders`，签名时 `PATH` 可写相对路径 `/api/v1/orders` 或公开路径 `/wopay/api/v1/orders`（服务端两者都接受）。
- `raw_body` 为原始请求体字符串；GET 与取消订单（空 body）时 `raw_body` 为空串，其 SHA-256 为 `e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855`。

## 账号绑定与并发

- 每个支付宝账号只能绑定一个业务应用；一个业务应用可以绑定多个支付宝账号（1:N）。
- 下单时 WoPay 从该应用绑定的、已启用的、已上传收款码的账号中自动选择一个**空闲**账号（最近下单时间最久优先）。
- **每个账号严格串行**：同一账号同一时间只允许 1 笔 `pending` 订单。应用绑定 N 个账号时最多可并行 N 单；全部占用时返回 `409 ACCOUNT_BUSY`，响应体带 `retry_after_seconds`。

## 创建订单

`POST /api/v1/orders`

请求体：

```json
{ "out_trade_no": "ORDER_20261224_001", "amount": "10.00" }
```

- `out_trade_no`：业务方订单号，同一应用内幂等（重复提交返回已有订单，不重新占锁、不刷新时间窗口）
- `amount`：字符串小数，> 0，最多两位；**不做金额偏移**
- 订单时间窗口由后台「设置」统一控制（默认 90 秒支付窗 + 20 秒确认窗）

响应 `201`（新建）/ `200`（幂等命中）：

```json
{
  "order_no": "WP20261224...",
  "out_trade_no": "ORDER_20261224_001",
  "amount": "10.00",
  "status": "pending",
  "pay_deadline": "2026-12-24T10:28:21.631Z",
  "lock_expires_at": "2026-12-24T10:28:41.631Z",
  "qr_code_url": "https://pay.example.com/wopay/api/public/qr/account/acct_xxx",
  "paid_at": null,
  "closed_at": null
}
```

- `qr_code_url`：该账号的静态收款码图片（公开只读，可直接展示给用户扫码）。
- `pay_deadline`：建议用户完成付款的截止时间（默认创建后 90 秒）。
- `lock_expires_at`：真实截止 + 匹配窗口结束 + 账号锁释放点（默认 `pay_deadline + 20 秒` 确认窗）。
- `closed_at`：订单进入 `expired` / `canceled` 的时间；`paid` 时为 `null`。

## 查询订单

`GET /api/v1/orders/:out_trade_no`

返回与创建订单相同的结构（含 `status`、`pay_deadline`、`lock_expires_at`、`paid_at`、`closed_at`）。

## 取消订单

`POST /api/v1/orders/:out_trade_no/cancel`

- 请求体为空（`raw_body = ''`，签名方式同查询订单）。
- 仅当订单为 `pending` 且当前时间早于 `pay_deadline` 时取消成功：订单变为 `canceled`，写 `closed_at`，生成 `order.canceled` 事件并释放账号锁。
- `pay_deadline` 之后进入 20 秒确认窗，返回 `409 ORDER_SETTLING`（不能取消，请等待 `order.expired` 或 `order.paid`）。
- 已取消返回 `200` 幂等；已支付返回 `409 ORDER_ALREADY_PAID`；已过期返回 `409 ORDER_EXPIRED`；不存在返回 `404 ORDER_NOT_FOUND`。

## 订单状态与时间线

| 状态 | 说明 |
| --- | --- |
| `pending` | 已预占账号锁，等待付款（2PC 的 Prepare） |
| `paid` | 已匹配到账流水（Commit），生成 `order.paid` |
| `expired` | 确认窗结束且成功轮询覆盖后仍未入账（超时中止），生成 `order.expired` |
| `canceled` | 业务方或后台取消（主动中止），生成 `order.canceled` |

| 时刻 | 说明 |
| --- | --- |
| `t0` | 下单成功，`pending`，占锁 |
| `t0 + 90s`（默认） | `pay_deadline`：支付窗截止；第三方应隐藏收款码；订单仍 `pending`，`trans_dt ≤ lock_expires_at` 的付款仍有效 |
| `t0 + 110s`（默认） | `lock_expires_at`：确认窗结束、匹配窗口结束、锁到期 |
| `t0 + 110s` 后首轮成功轮询 | 未匹配则 `pending → expired`，生成 `order.expired`，释放锁 |

> **失败以 `order.expired`（或查单返回 `expired`）为准**，不要仅凭本地 90 秒或 20 秒倒计时判失败。若倒计时归零后订单仍是 `pending`（Worker 轮询延迟通常 0–3 秒），应显示「正在确认最终结果…」并继续查单。

## 推荐接入流程（匿名 portal 闭环）

1. 调 `POST /api/v1/orders` 成功 → 本地订单状态 `PENDING`；业务预留（库存/优惠券等）TTL 至少设为 `lock_expires_at + 30s`；把 `out_trade_no` 写入页面 URL（如 `/pay?order=...`）以便刷新恢复。
2. `0 ~ 90s`：展示 `qr_code_url` 收款码 + 倒计时；前端轮询你自己的后端（后端接收 Webhook + 兜底调 `GET /api/v1/orders/:out_trade_no`），浏览器不要直接持有 AppSecret 调用 WoPay。
3. `t0 + 90s`：**隐藏收款码**，显示「支付确认中（剩余 20s）」倒计时；**不判失败、不释放预留**，继续轮询同一个订单。
4. `90 ~ 110s` 内到账：收到 `order.paid`（或查单 `paid`）→ 履约，跳成功页。
5. `t0 + 110s` 后收到 `order.expired`（或查单 `expired`）→ 状态 `FAILED`，释放预留，展示失败页。
6. 失败页「继续支付」：用新的 `out_trade_no` 重新调用 `POST /api/v1/orders`（旧订单已过期、锁已释放；静态收款码图片不变，只是新的订单号与 90 秒窗口）；页面 URL 更新为新的 `out_trade_no`。若返回 `ACCOUNT_BUSY`，按 `retry_after_seconds` 重试。
7. 若在 `order.expired` 之后又收到 `order.paid`（后台把迟到流水人工关联到过期订单时会补发），以 `order.paid` 为权威：按业务规则履约或退款。
8. 所有事件按 `event_id` 幂等，按 `order_no` 去重。

## 错误码

统一格式：`{ "code": "XXX", "message": "..." }`

| code | HTTP | 说明 |
| --- | --- | --- |
| `INVALID_REQUEST` | 400 | 参数错误（含金额格式不对） |
| `MISSING_AUTH_HEADERS` | 401 | 缺少鉴权头 |
| `SIGN_INVALID` | 401 | 签名不匹配 |
| `TIMESTAMP_EXPIRED` | 401 | 时间戳超出 ±300 秒 |
| `NONCE_REPLAYED` | 401 | nonce 重放 |
| `APP_DISABLED` | 401 | 应用不存在或已停用 |
| `ACCOUNT_BUSY` | 409 | 该应用绑定的账号全部有 `pending` 订单；响应体含 `retry_after_seconds` |
| `NO_BOUND_ALIPAY_ACCOUNT` | 409 | 应用未绑定任何可用（启用）的支付宝账号 |
| `ACCOUNT_QR_CODE_MISSING` | 500 | 绑定的账号缺少收款码图片 |
| `ORDER_NOT_FOUND` | 404 | 订单不存在或不属于该应用 |
| `ORDER_SETTLING` | 409 | 订单已进入支付确认窗，不能取消 |
| `ORDER_ALREADY_PAID` | 409 | 订单已支付，不能取消 |
| `ORDER_EXPIRED` | 409 | 订单已过期，不能取消 |

`ACCOUNT_BUSY` 响应示例：

```json
{
  "code": "ACCOUNT_BUSY",
  "message": "该应用绑定的账号均在处理中，请稍后重试",
  "retry_after_seconds": 42
}
```

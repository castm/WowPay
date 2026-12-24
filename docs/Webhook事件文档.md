# WoPay Webhook

订单状态变为 `paid`、`expired` 或 `canceled` 时，WoPay 会向应用配置的 `callback_url` 发送对应事件。

## 事件类型

| 事件 | 触发时机 | `data` 字段 |
| --- | --- | --- |
| `order.paid` | 自动匹配到账流水 / 后台手动标记已支付 / 人工关联流水 | `order_no`、`out_trade_no`、`amount`、`paid_at` |
| `order.expired` | 确认窗结束且成功轮询覆盖后仍未入账 | `order_no`、`out_trade_no`、`amount`、`expired_at` |
| `order.canceled` | 业务方取消接口 / 后台手动取消 | `order_no`、`out_trade_no`、`amount`、`canceled_at` |

## 请求

```text
POST {callback_url}
Content-Type: application/json
X-WoPay-Event-Id: <event_id>
X-WoPay-Timestamp: <unix 秒>
X-WoPay-Signature: hex(HMAC-SHA256(appSecret, event_id + "." + timestamp + "." + raw_body))
```

请求体示例：

```json
{
  "id": "evt_...",
  "type": "order.paid",
  "created_at": "2026-12-24T09:05:12.000Z",
  "data": {
    "order_no": "WP20261224...",
    "out_trade_no": "ORDER_20261224_001",
    "amount": "10.00",
    "paid_at": "2026-12-24T09:05:00.000Z"
  }
}
```

`order.expired` 的 `data` 使用 `expired_at`；`order.canceled` 的 `data` 使用 `canceled_at`。

## 签名校验（Node.js 示例）

```js
const crypto = require('node:crypto');

function verify(rawBody, headers, appSecret) {
  const eventId = headers['x-wopay-event-id'];
  const timestamp = headers['x-wopay-timestamp'];
  const signature = headers['x-wopay-signature'];
  const expected = crypto
    .createHmac('sha256', appSecret)
    .update(`${eventId}.${timestamp}.${rawBody}`)
    .digest('hex');
  return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(signature));
}
```

必须使用**原始请求体字符串**参与计算，不要先 JSON 解析再序列化。

## 响应与重试

- 业务方返回 **2xx** 视为成功；其他状态码、网络错误或超时视为失败
- 单次 POST 请求超时 **10 秒**（超时按失败处理，进入重试）。
- 最多尝试 **8 次**（首次 + 7 次重试）；失败后的等待间隔依次为 `5s, 30s, 2m, 10m, 30m, 2h, 2h`；第 8 次仍失败标记 `abandoned`（后台可手动重发，重发会立即重新尝试一次）
- Worker 每个轮询周期（默认 3 秒）扫描到期的 `pending` / `retrying` 投递记录，单次最多处理 50 条
- 重试使用同一 `event_id` 与同一事件载荷；每次投递/重试都会用当前时间重新生成 `X-WoPay-Timestamp` 并重新计算签名
- 业务方应按 `event_id` 幂等
- 未配置 `callback_url` 时不发起投递，事件仍可在后台查看

## 接入建议（匿名 portal 闭环）

- 订单创建后先展示静态收款码，用 `pay_deadline` 做 90 秒倒计时；到点隐藏收款码并显示「支付确认中（剩余 20s）」，**不要判失败**。
- 收到 `order.paid` → 履约；收到 `order.expired` 或 `order.canceled` → 释放业务预留、展示失败页。
- 失败页「继续支付」= 创建新订单（新 `out_trade_no`、同一张静态收款码、新的 90 秒窗口）；旧订单已过期、账号锁已释放。
- 兜底轮询：`lock_expires_at + 15s` 仍未收到任何事件时，调用 `GET /api/v1/orders/:out_trade_no`；仍为 `pending` 则退避重试并告警，不得自行判失败。
- **`order.paid` 是最终权威**：后台把迟到流水人工关联到 `expired` 订单时会补发 `order.paid`，即使此前已收到 `order.expired` 也应以 `order.paid` 为准处理（履约或按业务规则退款）。
- 事件至少投递一次；请按 `event_id` 幂等、按 `order_no` 去重。
- 退款由收款人在支付宝 App 手动操作；WoPay 不代退款，退款类流水会被忽略。

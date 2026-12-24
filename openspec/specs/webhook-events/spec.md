# webhook-events Specification

## Purpose

定义订单事件（order.paid、order.expired、order.canceled）的生成、与状态迁移的原子性、Webhook 签名投递、重试、幂等与投递记录。

## Requirements

### Requirement: 订单事件
订单状态变为 paid、expired 或 canceled 时，系统 SHALL 在同一事务内生成对应类型的事件（唯一 event_id）与待投递记录（应用有 callback_url 时）。

#### Scenario: 订单支付成功
- **WHEN** 订单状态变为 paid
- **THEN** 产生 order.paid 事件，payload 包含 order_no、out_trade_no、amount 与 paid_at

#### Scenario: 订单超时过期
- **WHEN** 订单状态变为 expired
- **THEN** 产生 order.expired 事件，payload 包含 order_no、out_trade_no、amount 与 expired_at

#### Scenario: 订单被取消
- **WHEN** 订单状态变为 canceled
- **THEN** 产生 order.canceled 事件，payload 包含 order_no、out_trade_no、amount 与 canceled_at

#### Scenario: 人工关联 expired 订单
- **WHEN** 管理员把 orphan 流水人工关联到 expired 订单
- **THEN** 订单变为 paid 并补发 order.paid 事件（可能出现 order.expired 之后到达的 order.paid）

### Requirement: 事件与状态迁移原子性
状态迁移与事件写入 SHALL 位于同一数据库事务内；迁移失败时不得产生孤立事件，事件写入失败时状态迁移不得提交。

#### Scenario: 事务回滚
- **WHEN** 事件写入失败
- **THEN** 订单状态迁移一并回滚，不产生不一致状态

### Requirement: Webhook 投递与签名
系统 SHALL 向应用 callback_url 发送 POST JSON，携带 X-WoPay-Event-Id、X-WoPay-Timestamp 与 X-WoPay-Signature（HMAC-SHA256，签名原文为 event_id 点 timestamp 点 raw_body）。

#### Scenario: 业务方返回 2xx
- **WHEN** 业务方对 Webhook 返回 2xx
- **THEN** 该投递记录标记为 success

#### Scenario: 业务方返回非 2xx
- **WHEN** 业务方返回 500 或请求超时
- **THEN** 按 5s、30s、2m、10m、30m、2h 重试，最多 8 次，用尽后标记 abandoned

### Requirement: 幂等重投
重试 SHALL 使用同一 event_id，以便业务方按 event_id 幂等处理。

#### Scenario: 重试请求头一致
- **WHEN** 第一次投递失败后重试
- **THEN** 请求头 X-WoPay-Event-Id 与首次相同

### Requirement: 投递记录
系统 SHALL 记录每次投递的状态、尝试次数、最后响应码与响应片段（截断 2KB），并支持后台手动重发。

#### Scenario: 手动重发
- **WHEN** 管理员对 abandoned 投递点击「重发」
- **THEN** 产生一次新的投递尝试并更新记录

### Requirement: 无回调地址
应用 callback_url 为空时，系统 SHALL 不发起 HTTP 投递，事件仍可查询。

#### Scenario: callback_url 为空
- **WHEN** 应用未配置 callback_url 且订单变为 paid、expired 或 canceled
- **THEN** 事件已生成但不发起 HTTP 请求

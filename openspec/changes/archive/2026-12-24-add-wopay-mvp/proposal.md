# Proposal

## Why

个人开发者想收小额款，没有企业资质就用不了支付宝官方收单产品（当面付、网站支付）。现有开源方案（epay-web、PayPro 开源版）大多是「收款码 + 人工确认 / 备注对账」；唯一走官方账单接口的 mpay 是 PHP 且偏重。调研确认支付宝 `alipay.data.bill.accountlog.query`（商家账单数据查询及下载接口）支持个人支付宝账号、免费、QPS 1800，可以做到「定时查账 → 匹配订单 → Webhook 广播」，做一个小而薄的自托管支付平台。

实机验证结论（2026-12-24）：`alipays://…biz_data` 动态码在真实支付宝客户端确认支付时被风控中断（换付款人、换金额仍被中断）；账务流水实测不返回备注字段（`trans_memo` / `biz_desc` / `biz_nos` 缺失或为空）。因此本方案收敛为唯一的「静态收款码 + 账号级串行匹配」路线，并引入 2PC 状态机与阶段锁保证订单与支付的一致性。

## What Changes

- 新增自托管 WoPay 平台（Next.js + 独立 Worker + SQLite），覆盖：
  - 支付宝账号配置（`bill_user_id` / `open_id` + RSA2 密钥 + 所属业务应用 + 静态收款码）；每个账号只属于一个应用，一个应用可绑定多个账号（1:N）
  - 业务应用管理（AppID / Secret / 回调 URL）
  - 业务 API：创建订单、查询订单、取消订单（HMAC 签名鉴权）
  - 唯一匹配策略：账号级串行（同一支付宝账号同一时间只允许 1 笔 pending 订单，数据库唯一部分索引兜底）
  - 2PC 状态机：`pending`（预占锁）→ `paid`（提交）/ `expired`（超时中止）/ `canceled`（主动中止）；`pay_deadline`（默认 90s）与 `lock_expires_at`（默认 110s，含 20s 确认窗）
  - 定时轮询 `alipay.data.bill.accountlog.query` → 流水去重 → 匹配订单；过期需成功轮询覆盖证据；过期后保留迟到流水捕获窗口
  - 事件：`order.paid` / `order.expired` / `order.canceled` → Webhook（HMAC 签名 + 重试 + 幂等 event id）
  - 管理后台：账号/应用/订单/流水/事件/设置；支持 orphan 流水人工关联 `pending` 或 `expired` 订单
- 明确不做：**`memo_dynamic` 动态码与备注匹配**（实测不可用，全部删除）、**金额偏移**（不改金额、不让用户输入 10.0x）、平台收银台页、官方收单产品、微信、多租户、退款、付款人身份校验

## Capabilities

### New Capabilities

- `alipay-monitoring`: 支付宝账号配置与收款码、所属应用绑定、`accountlog.query` 轮询、过期证据、迟到流水捕获、流水去重入库、限流退避
- `orders`: 业务应用接入与账号绑定、下单/查单/取消 API 鉴权、账号级串行锁、2PC 状态与时间窗口、订单过期
- `receipt-matching`: 到账流水 → 订单匹配（收入/非退款/金额/时间窗）、孤儿处理、状态幂等、人工处理与迟到流水
- `webhook-events`: `order.paid` / `order.expired` / `order.canceled` 事件、Webhook 签名投递、重试与投递记录
- `admin-console`: 管理后台登录与页面、敏感信息保护、账号-应用绑定、订单/流水/设置页面

### Modified Capabilities

（无 —— 当前仓库没有既有 spec）

## Impact

- 新增 `openspec/specs/` 能力定义与实现代码（`app/`、`src/lib/`、`src/worker/`）
- 新增 SQLite schema 与迁移（含迁移 v2：移除 memo 字段、增加时间窗口与账号绑定字段）
- 外部依赖：支付宝开放平台 `alipay.data.bill.accountlog.query`（需应用上线 + 产品开通）
- 已知约束：账号级串行使单账号约 110s+ 处理 1 单，应用可绑定多个账号并行；静态收款码无法固化金额，少付/多付成为 `orphan` 需人工处理；20s 确认窗需真机实测账单入账延迟确认

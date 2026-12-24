# Design

## Context

- 需求方已确认的详细设计：`docs/superpowers/specs/2026-12-24-serial-payment-2pc-design.md`（serial-only 2PC 重构）；早期设计：`docs/superpowers/specs/2026-12-23-wopay-design.md`。
- 本仓库当前为空（无源码、非 git 仓库），v1 从零搭建；本 change 尚未归档。
- 支付宝侧硬约束（官方文档 + 实机调用复核）：`alipay.data.bill.accountlog.query` 的 QPS 1800、查询窗口 ≤31 天（超过报 `INVALID_PARAMETER[时间间隔不能超过31天]`）且只能回溯 1 年、`page_size` 1000–2000；实测返回字段仅 `account_log_id/alipay_order_no/balance/direction/merchant_order_no/other_account/trans_amount/trans_dt/type`，无 `trans_memo`/`biz_desc`/`biz_nos`。
- 实机结论（2026-12-24）：`alipays://…biz_data` 动态码在确认支付时被支付宝风控中断（不同付款人、不同金额均被中断）；备注匹配不可用。因此只保留 `serial`（静态收款码 + 账号级串行）。
- OpenSpec 行为契约见本 change 的 `specs/*/spec.md`；动机见 `proposal.md`。

## Goals / Non-Goals

**Goals:**

- 2C4G 单机可跑：`web`（Next.js）与 `worker`（独立 Node 进程）共享 SQLite；无外部数据库 / Redis。
- 账号级串行 + 2PC 状态机：`pending`（预占锁）→ `paid`（提交）/ `expired`（超时中止）/ `canceled`（主动中止）；90s 支付窗 + 20s 确认窗。
- 应用与支付宝账号 1:N 绑定：每个账号只属于一个应用，每账号串行，跨账号可并行。
- 业务侧闭环：下单 → 拿 `qr_code_url`（静态收款码）→ 收到签名 Webhook（`order.paid`/`order.expired`/`order.canceled`）；匿名 portal 可通过轮询与失败页新订单形成闭环。
- 过期判定基于成功轮询覆盖证据；支持迟到流水捕获与人工关联 `expired` 订单。

**Non-Goals:**

- 不做 `memo_dynamic` / 动态码 / 备注匹配（全部删除）。
- 不做金额偏移 / 不做平台收银台 / 不做官方收单产品 / 不做微信 / 不做多租户与退款 / 不做付款人一致性校验。
- 不做多实例高可用（SQLite 单机）；以 DAO 抽象保留迁移 Postgres 的可能。
- 不在 v1 实现插件化多渠道。

## Decisions

### D1 进程拆分：Next.js（web）+ 独立 Worker

- `web`：App Router 页面 + `/api/**` REST（业务 API、管理 API、公开收款码）。
- `worker`：常驻进程，循环 `poller`（过期回收 → 轮询 → 入库 → 匹配）+ `notifier`（Webhook 投递）。**不放在 Next.js 请求链路里**。
- 备选否决：A 全包在 Next 里；C 独立 API 服务 + Postgres（对个人/2C4G 过重）。

### D2 数据模型（SQLite，WAL）

- `alipay_accounts`: `id, name, bill_user_id, open_id, app_id, app_private_key_enc, alipay_public_key, qr_code_path, qr_code_content, business_app_id, enabled, created_at, updated_at`（删除 `match_mode`）
- `apps`: `id, app_id, app_secret, name, callback_url, enabled, ...`
- `orders`: `id, order_no(UNIQUE), app_id, out_trade_no, amount_cents, status, alipay_account_id, qr_code_url, pay_deadline, lock_expires_at, closed_at, paid_at, matched_receipt_id, created_at, updated_at`
  - `UNIQUE(app_id, out_trade_no)`；`UNIQUE(order_no)`
  - 账号级串行唯一：部分唯一索引 `(alipay_account_id) WHERE status='pending'`
  - 删除 `match_mode`、`memo_code`、`qr_content`、`expires_at`
- `receipts`: `id, alipay_account_id, account_log_id(UNIQUE), alipay_order_no, merchant_order_no, direction, amount_cents, trans_dt, other_account, type, trans_memo, biz_desc, biz_nos, raw_json, matched_order_id`
- `events`: `id, event_id(UUID), type, order_id, app_id, payload_json, created_at`
- `webhook_deliveries`: `id, event_id, app_id, url, status, attempts, next_attempt_at, last_status_code, last_response, last_error`
- `nonces`: `nonce, expires_at`；`settings`: `key, value, updated_at`；`operation_runtime_state`: 增加 `last_covered_until`
- 金额统一整数分；时间统一 UTC ISO8601 存储（`trans_dt` 解析按上海时区）。状态迁移只用 `UPDATE ... WHERE status='pending'` 受影响行数判断。

### D3 匹配策略（唯一：账号级串行）

- 静态收款码 + 金额 + 时间窗；同账号同时只 1 笔 pending（DB 部分唯一索引兜底，冲突 `409 ACCOUNT_BUSY`）。
- 匹配窗口：`trans_dt ∈ [floor_second(created_at), lock_expires_at]` 且 `amount_cents` 相等。
- `pay_deadline = created_at + pay_window_seconds`（默认 90）；`lock_expires_at = pay_deadline + settlement_grace_seconds`（默认 20）。
- 90s 到点第三方隐藏收款码并显示 20s「支付确认中」倒计时；失败以 `order.expired` 为准，不能仅凭本地计时器判失败。
- 过期后保留 `late_receipt_grace_seconds`（默认 120s）继续轮询捕获迟到流水（`orphan`），可由后台人工关联 `expired` 订单并补发 `order.paid`。
- 应用 1:N 绑定账号；下单自动选空闲账号（LRU），全部忙返回 `ACCOUNT_BUSY` + `retry_after_seconds`。
- 备选否决：`memo_dynamic`（实测风控 + 无备注字段）；金额偏移（需求方明确不要）；同金额并行（候选歧义无法区分）。

### D4 轮询（poller）

- 对「enabled 且存在 pending 订单」或「存在 expired 且 closed_at 在 late_receipt_grace_seconds 内」的账号查询；窗口 `[max(min(created_at) − 60s, now − 31d), now)`，`page_size` 1000–2000，翻页上限 5 页。
- RSA2 签名请求、验签响应；`detail_list` 按 `account_log_id` `INSERT OR IGNORE`；新流水 `direction='收入'` 且非退款 → 调 matcher。
- 成功轮询记录 `last_success_at`、`last_covered_until = 查询 end_time`；仅当 `lock_expires_at < last_covered_until` 时执行过期（`expired` + `order.expired` + 释放锁）。
- 失败：`USER_RATE_LIMIT`/`SYSTEM_RATE_LIMIT` 等 60s；其它指数退避（1s→60s）；记录最近运行状态。

### D5 业务 API 与签名

- 头：`X-WoPay-App-Id`、`X-WoPay-Timestamp`（±300s）、`X-WoPay-Nonce`（300s 去重）、`X-WoPay-Signature`。
- canonical：`method + "\n" + path + "\n" + timestamp + "\n" + nonce + "\n" + hex(sha256(raw_body))`，`HMAC-SHA256(app_secret, canonical)` 十六进制。
- `POST /api/v1/orders` → `{ order_no, out_trade_no, amount, status, pay_deadline, lock_expires_at, qr_code_url, paid_at, closed_at }`；忽略 `expires_in`。
- `GET /api/v1/orders/:out_trade_no` 返回同上字段。
- `POST /api/v1/orders/:out_trade_no/cancel`（空 body）：`pay_deadline` 前取消成功；之后 `409 ORDER_SETTLING`；已支付 `409 ORDER_ALREADY_PAID`；已过期 `409 ORDER_EXPIRED`；已取消幂等 200。
- 公开只读：仅 `GET /api/public/qr/account/:accountId`（静态收款码）；删除动态码渲染接口。

### D6 事件与 Webhook

- 状态迁移与事件写入同一事务（outbox）：`order.paid`、`order.expired`、`order.canceled`。
- 投递：`POST callback_url`，头 `X-WoPay-Event-Id` / `X-WoPay-Timestamp` / `X-WoPay-Signature = hex(HMAC-SHA256(app_secret, event_id + "." + timestamp + "." + raw_body))`。
- 2xx 成功；否则 `5s, 30s, 2m, 10m, 30m, 2h` 重试，最多 8 次 → `abandoned`；重试同 `event_id`；后台可手动重发。
- 第三方以 `order.paid` 为最终权威（人工关联 `expired` 订单时会补发 `order.paid`）。

### D7 安全

- 支付宝私钥 AES-256-GCM（key = `WOPAY_SECRET_KEY`）加密存库；页面/API 不回显；`app_secret` 掩码显示，按需通过受管理员会话保护的接口查看明文。
- 管理后台：`ADMIN_USERNAME` + `ADMIN_PASSWORD_HASH`、HttpOnly Cookie 会话、CSRF token。
- 不把密钥/签名写日志；上传文件限制类型与大小。

### D8 配置与部署

- Node ≥ 22.13（开发 v24，内置 `node:sqlite`）；PM2（或 systemd）两个进程：`wopay-web`（`next start`）、`wopay-worker`（`node/tsx src/worker/index.ts`）。
- 环境变量：`DATABASE_PATH`、`WOPAY_SECRET_KEY`、`ADMIN_USERNAME`、`ADMIN_PASSWORD_HASH`、`POLL_INTERVAL_SECONDS`、`WOPAY_BASE_URL`、`ALIPAY_GATEWAY`。
- 设置：`poll_interval_seconds`、`pay_window_seconds`（90）、`settlement_grace_seconds`（20）、`late_receipt_grace_seconds`（120）。
- Nginx 反代 → 3100；SQLite 每日备份。

## Risks / Trade-offs

- 支付宝账单入账延迟 → 20s 确认窗可能不够：真机首次 serial 测试实测延迟，必要时调大 `settlement_grace_seconds`；过期后迟到捕获 + 人工关联兜底。
- 付款人不可校验 → 同账号同金额窗口内任何人付款都会归属唯一 pending 订单；已接受，短窗口 + 账号级串行降低误配概率。
- 静态收款码无法固化金额 → 少付/多付成为 `orphan`，后台人工处理；退款需在支付宝 App 手动操作。
- Worker 停机 → 锁无法释放、不匹配、不过期；后台手动取消释放，恢复后补处理；第三方查单兜底并告警。
- 账号级串行吞吐 → 每账号约 110s+ 1 单；应用可绑定多个账号并行，全部忙返回 `ACCOUNT_BUSY`。
- SQLite 单机写锁 → WAL + `busy_timeout`，低频写入足够；不承诺水平扩展。

## Migration Plan

1. 迁移 v2：orders 增加 `pay_deadline`、`lock_expires_at`、`closed_at` 并回填历史行，删除 memo 相关列与旧索引，创建账号级串行唯一索引；alipay_accounts 增加 `business_app_id`、删除 `match_mode`；operation_runtime_state 增加 `last_covered_until`；清理 settings 旧键。
2. 现有账号需在后台绑定所属业务应用并确认已上传收款码后启用。
3. 用 mock 网关完成开发与测试；真机 serial 验证：静态收款码付款 → paid/order.paid；不付款 → expired/order.expired；取消 → order.canceled；测量入账延迟。
4. 切换 `WOPAY_BASE_URL`、配置回调 URL，开放给业务方。

回滚：本次为绿地项目，无旧线上行为；如 20s 确认窗不足，调大 `settlement_grace_seconds` 即可。

## Open Questions

- 支付宝账单实际入账延迟（决定 20s 确认窗是否足够，真机 serial 测试后确认）。
- `bill_user_id` vs `open_id` 的最终使用方式（当前实机用 `bill_user_id` 成功）。
- 产品开通/审核是否被拒、是否需要补充主体材料。
- 是否需要支持更多账号并行/未来官方渠道。

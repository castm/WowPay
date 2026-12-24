# Tasks

## 1. 脚手架与基础设施

- [x] 1.1 初始化 Next.js (App Router) + TypeScript 工程（package.json、tsconfig.json、next.config.ts、app/layout.tsx、app/page.tsx），验证 `pnpm build` 通过
- [x] 1.2 接入 SQLite（Node 内置 `node:sqlite`）+ migrations runner + `src/lib/db.ts`（WAL、busy_timeout），用临时数据库验证迁移可重复执行
- [x] 1.3 实现 `src/lib/config.ts` 读取环境变量（DATABASE_PATH、WOPAY_SECRET_KEY、ADMIN_USERNAME、ADMIN_PASSWORD_HASH、POLL_INTERVAL_SECONDS、WOPAY_BASE_URL、ALIPAY_GATEWAY），用单测验证解析与默认值
- [x] 1.4 配置 vitest 与测试辅助（临时 SQLite、mock 支付宝网关 HTTP server），验证 `pnpm test` 能跑通示例用例
- [x] 1.5 在 README.md 写明本地开发与环境变量，验证文档中的命令可照做

## 2. 数据模型与迁移

- [x] 2.1 迁移：alipay_accounts（id、name、bill_user_id、open_id、app_id、app_private_key_enc、alipay_public_key、qr_code_path、qr_code_content、enabled 等）
- [x] 2.2 迁移：apps（app_id、app_secret、callback_url、enabled），验证唯一约束生效
- [x] 2.3 迁移：orders 基础表（order_no UNIQUE、`UNIQUE(app_id, out_trade_no)`、amount_cents、status、alipay_account_id、qr_code_url、paid_at、matched_receipt_id 等）
- [x] 2.4 迁移：receipts（account_log_id UNIQUE）、events、webhook_deliveries、nonces、settings、admin_sessions、operation_runtime_state，验证唯一约束与索引
- [x] 2.5 为各表实现 DAO 辅助函数（含 account_log_id 的 INSERT OR IGNORE），用单测覆盖读写
- [x] 2.6 迁移 v2：orders 增加 `pay_deadline`、`lock_expires_at`、`closed_at` 并回填历史行；删除 `match_mode`、`memo_code`、`qr_content`、`expires_at`；删除旧索引并创建账号级串行唯一索引 `idx_orders_account_pending (alipay_account_id) WHERE status='pending'`
- [x] 2.7 迁移 v2：alipay_accounts 增加 `business_app_id`（索引）并删除 `match_mode`；operation_runtime_state 增加 `last_covered_until`；清理 settings 旧键（`default_match_mode`、`match_memo_fields`、`order_expire_seconds`）

## 3. 加密与基础库

- [x] 3.1 `src/lib/crypto.ts`：AES-256-GCM 加解密、HMAC-SHA256、随机 ID；单测覆盖往返与篡改检测
- [x] 3.2 `src/lib/money.ts`：金额字符串 → 分（严格解析，拒绝非法格式）；单测覆盖 0、0.01、10.001、非数字
- [x] 3.3 `src/lib/alipay.ts`：RSA2 签名、`alipay.data.bill.accountlog.query` 请求构造、响应验签、错误码映射；用固定测试密钥对 + fixture 做单测
- [x] 3.4 删除 `src/lib/qrcode.ts` 动态码构造与渲染、`qrcode` 依赖、`app/api/public/qr/order/[orderNo]` 路由；保留静态收款码公开接口

## 4. 管理认证与支付宝账号

- [x] 4.1 管理员登录/登出（环境变量凭据、HttpOnly Cookie 会话、Next.js Server Actions 同源校验），单测覆盖登录成功与失败
- [x] 4.2 支付宝账号 CRUD（加密存私钥、页面与 API 不回显明文），单测验证响应中无明文私钥
- [x] 4.3 收款码上传（≤2MB，PNG/JPEG/WebP）与 `GET /api/public/qr/account/:accountId`，单测覆盖合法/超限上传
- [x] 4.4 账号页「测试查询」：调用一次 accountlog.query 展示结果或错误；用 mock 网关测试成功与 `isv.not-online-app` 路径
- [x] 4.5 账号删除确认对话框（说明删除范围、Esc/遮罩取消、提交中禁用）；列表单元格垂直居中对齐（详情表保持顶部对齐）
- [x] 4.6 账号表单与编辑页：移除匹配策略；新增「所属业务应用」选择；启用校验（必须绑定应用 + 已上传收款码）；有 pending 订单时禁止删除、停用、换绑、替换/移除收款码
- [x] 4.7 删除 `MatchModeQrField` 与按策略动态显示；收款码上传区始终显示；账号列表展示所属业务应用
- [x] 4.8 更新 README/docs 中账号配置说明（移除匹配策略与动态码说明）

## 5. 应用与业务 API

- [x] 5.1 应用管理：创建应用、生成 AppID/Secret、轮换 Secret、设置 callback_url；单测覆盖
- [x] 5.1a 业务应用编辑页（`/admin/apps/[id]/edit`）：可改名称、callback_url、启用状态（AppID 不可改）；列表展示启用/停用状态
- [x] 5.1b AppSecret 明文查看：列表默认掩码；管理员点「显示明文/复制/隐藏」通过受会话保护的 `GET /api/admin/apps/:id/secret` 读取（`Cache-Control: no-store`，未登录 401）；轮换后自动一次性展示新明文并提示，刷新恢复掩码
- [x] 5.2 鉴权中间件：`X-WoPay-App-Id`/`Timestamp`/`Nonce`/`Signature`，±300s 容差、nonce 防重放；单测覆盖合法、签名错误、重放
- [x] 5.3 `POST /api/v1/orders`：只保留 serial 行为；按应用绑定账号自动选空闲账号（LRU）；返回 `pay_deadline`/`lock_expires_at`/`qr_code_url`/`paid_at`/`closed_at`；错误 `ACCOUNT_BUSY`（含 `retry_after_seconds`）、`NO_BOUND_ALIPAY_ACCOUNT`、`ACCOUNT_QR_CODE_MISSING`；忽略 `expires_in`
- [x] 5.4 `POST /api/v1/orders/:out_trade_no/cancel`：`pay_deadline` 前取消成功并生成 `order.canceled`；之后 `409 ORDER_SETTLING`；已支付 `ORDER_ALREADY_PAID`；已过期 `ORDER_EXPIRED`；已取消幂等
- [x] 5.5 `GET /api/v1/orders/:out_trade_no`：返回新字段（`pay_deadline`、`lock_expires_at`、`closed_at`）
- [x] 5.6 删除 `/api/public/qr/order/:orderNo`；保留 `/api/public/qr/account/:accountId`
- [x] 5.7 更新 `docs/业务方API文档.md`（签名、下单/查单/取消接口、错误码、匿名 portal 闭环流程）

## 6. Worker：过期回收、轮询与匹配

- [x] 6.1 轮询调度：对存在 pending 订单或处于迟到捕获窗口内的 expired 订单的启用账号查询；窗口 `[min(created_at) − 60s, now)`；成功轮询记录 `last_success_at` 与 `last_covered_until`
- [x] 6.2 过期判定：仅当成功轮询 `last_covered_until > lock_expires_at` 时将 pending 置为 expired、写 `closed_at`、生成 `order.expired` 并释放锁；轮询失败不过期；创建订单时做补偿过期
- [x] 6.3 matcher：只保留 serial（收入/非退款/金额相等/时间窗）；未命中记 `orphan`；不再产生 `ambiguous`
- [x] 6.4 迟到流水：过期后 `late_receipt_grace_seconds` 内继续轮询，迟到流水入库并记 `orphan`
- [x] 6.5 失败处理：限流错误等 60s、其它指数退避、记录最近运行状态；单测（假时钟）覆盖
- [x] 6.6 更新 README/docs 中 Worker 与匹配策略说明（移除 memo_dynamic）

## 7. 事件与 Webhook

- [x] 7.1 订单 paid/expired/canceled 时在同一事务创建对应事件与 `webhook_deliveries`；payload 含 `order_no`、`out_trade_no`、`amount` 与对应时间字段
- [x] 7.2 后台人工关联 `orphan` 流水到 `pending` 或 `expired` 订单：订单变 paid、清 `closed_at`、补发 `order.paid`
- [x] 7.3 notifier：POST callback_url、`X-WoPay-*` 头与 HMAC 签名、2xx 判定、`5s/30s/2m/10m/30m/2h` 重试最多 8 次 → abandoned；用 mock 接收端 + 假时钟单测
- [x] 7.4 投递记录与后台手动重发；单测覆盖重发后 attempts 递增
- [x] 7.5 更新 `docs/Webhook事件文档.md`（三种事件载荷、签名、重试、匿名 portal 对 `order.paid`/`order.expired`/`order.canceled` 的处理建议）

## 8. 管理后台页面

- [x] 8.1 后台布局/导航与登录页；`pnpm build` 通过且页面可访问
- [x] 8.2 业务应用页（含编辑入口与编辑页）；页面测试通过
- [x] 8.3 订单列表与详情页：移除匹配策略与备注号，展示 `pay_deadline`/`lock_expires_at`/`closed_at`/所属账号；保留手动标记已支付/取消
- [x] 8.4 到账流水页：人工关联支持 `pending` 或 `expired` 订单；状态徽章与说明更新
- [x] 8.5 设置页：轮询间隔、支付窗口（默认 90）、确认窗（默认 20）、迟到流水捕获窗口（默认 120）；移除默认匹配策略、备注匹配字段、订单默认过期
- [x] 8.6 概览页移除匹配策略徽章；业务应用页展示已绑定账号数量/名称
- [x] 8.7 事件投递页 + 重发按钮；页面测试通过

## 9. 端到端与验证

- [x] 9.1 集成测试（mock 网关）：账号级串行锁/多账号分配/`ACCOUNT_BUSY`；下单时间字段；窗口内匹配 → paid + order.paid；窗口外/金额不符 → orphan；轮询覆盖后 expired + order.expired；取消（成功/ORDER_SETTLING/幂等）；迟到流水捕获与人工关联 expired → paid + order.paid
- [x] 9.2 真机端到端：静态收款码付 0.10 → paid + order.paid；不付款等约 110–113s → expired + order.expired；立即取消 → canceled + order.canceled；实测支付宝账单入账延迟并确认 20s 确认窗是否足够
- [x] 9.3 跑全量 `pnpm test` + `pnpm typecheck` + `pnpm build` 并记录结果

## 10. 部署

- [x] 10.1 PM2 ecosystem 配置与 systemd/Nginx 说明写入 README；验证 `wopay-web` 与 `wopay-worker` 启动命令可在本地运行
- [x] 10.2 SQLite 备份脚本/说明，验证备份文件生成

## Workflow follow-up

- [x] 真机 serial 验证后记录入账延迟；若接近或超过 20s，调大 `settlement_grace_seconds` 并重新验证（实测入账/检测延迟约 1–2 秒，20 秒确认窗足够）
- [x] 完成代码评审（`continue-review`）→ 归档 OpenSpec change（`continue-archive`）

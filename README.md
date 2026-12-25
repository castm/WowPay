# WoPay

面向个人开发者的**收款到账监听 + 事件广播**平台：使用一个支付宝个人账号与静态收款码，轮询支付宝账务流水识别到账，按「金额 + 时间窗 + 账号级串行锁」匹配业务方订单，并通过 Webhook 把 `order.paid` / `order.expired` / `order.canceled` 事件广播给已接入的业务应用。

- 技术栈：Next.js (App Router) + TypeScript + SQLite（Node 内置 `node:sqlite`）+ 独立 Worker 进程
- 默认端口：`3100`
- 挂载路径：本地默认根路径 `http://localhost:3100/`；生产环境通过 `NEXT_PUBLIC_WOPAY_BASE_PATH=/wopay` 在构建时启用 Next.js `basePath`，挂在 `https://<域名>/wopay`
- 唯一匹配策略：**账号级串行（serial）**——同一支付宝账号同一时间只允许 1 笔 `pending` 订单
- 支付窗口：默认 90 秒支付窗 + 20 秒确认窗（`lock_expires_at = created_at + 110s`）

## 文档

- [docs/业务方API文档.md](docs/业务方API文档.md)：业务方 API（下单 / 查单 / 取消）、错误码、匿名 portal 接入闭环
- [docs/Webhook事件文档.md](docs/Webhook事件文档.md)：三种事件、签名校验、重试与幂等
- [docs/三方系统集成文档.md](docs/三方系统集成文档.md)：三方系统集成指南（含 WowPortal 落地样例与通用模板，面向 vibe coding agent）
- [docs/测试与验证文档.md](docs/测试与验证文档.md)：从零部署到真机验收的完整测试指南
- [docs/数据库表结构文档.md](docs/数据库表结构文档.md)：数据库表结构、ER 关系（Mermaid）与字段业务语义
- 本地联调脚本：`tools/create-order.mjs`、`tools/query-order.mjs`、`tools/cancel-order.mjs`、`tools/webhook-receiver.mjs`
- 设计文档（开发者参考）：`docs/superpowers/specs/2026-12-24-serial-payment-2pc-design.md`

## 集成准备流程图

从零接入需要五方配合：**开发者（WoPay 使用者）**、**支付宝开放平台**、**支付宝商家平台**、**WoPay 程序端**、**三方程序端**。

```mermaid
flowchart TD
  subgraph DEV [用户端：开发者 / WoPay 使用者]
    D1["1. 注册支付宝开放平台与商家平台账号"]
    D2["2. 生成 RSA2 密钥对：应用私钥 + 应用公钥"]
    D3["3. 部署 WoPay，配置 .env：<br/>DATABASE_PATH / WOPAY_SECRET_KEY / 管理员 / WOPAY_BASE_URL / ALIPAY_GATEWAY"]
    D4["4. 启动 Web（默认 3100）与 Worker"]
    D5["5. 后台创建业务应用<br/>获得业务应用 AppID / AppSecret，填 callback_url"]
    D6["6. 后台新增支付宝账号<br/>填支付宝 AppID、bill_user_id、应用私钥、支付宝公钥<br/>选择所属业务应用、上传静态收款码并启用"]
    D7["7. 点「测试查询」验证账单接口连通"]
    D8["8. 把业务应用 AppID / AppSecret / API 地址 / 回调地址交付三方程序"]
  end

  subgraph OPEN [支付宝开放平台端]
    O1["创建网页/移动应用<br/>获得支付宝 AppID"]
    O2["配置 RSA2 公钥模式<br/>上传应用公钥，获得支付宝公钥"]
    O3["添加「商家账单数据查询及下载接口」<br/>提交审核并上线"]
  end

  subgraph MERCHANT [支付宝商家平台端]
    M1["产品中心开通<br/>「商家账单数据查询及下载接口」"]
    M2["对账中心 → 资金流水<br/>从「账单下载/资金账单」链接取得 billUserId"]
    M3["支付宝 App 首页「收钱」<br/>保存或截图静态收款码"]
  end

  subgraph WOPAY [WoPay 程序端]
    W1["管理后台 / 业务 API / 公开收款码 / Webhook 投递"]
    W2["校验账号启用条件：绑定业务应用 + 已上传收款码"]
    W3["轮询 accountlog.query<br/>金额 + 时间窗 + 账号级串行锁匹配"]
    W4["生成 order.paid / order.expired / order.canceled"]
  end

  subgraph THIRD [三方程序端]
    T1["配置业务应用 AppID / AppSecret / API 地址 / 回调地址"]
    T2["服务端签名调用下单 / 查单 / 取消 API"]
    T3["实现 callback_url 验签与事件幂等处理"]
    T4["前端展示收款码与 90s 倒计时<br/>90s 隐藏收款码，失败页重新下单"]
  end

  D1 --> O1
  D2 --> O2
  O1 -->|"支付宝 AppID"| D6
  O2 -->|"支付宝公钥"| D6
  D1 --> M1
  O3 --> M1
  M1 --> M2
  M2 -->|"bill_user_id（2088...）"| D6
  M3 -->|"静态收款码图片"| D6
  D3 --> D4 --> W1
  D4 --> D5
  D5 -->|"业务应用 AppID / AppSecret"| T1
  D6 --> W2
  W2 --> W3
  W3 --> W4
  D7 --> W1
  D8 --> T1
  T1 --> T2
  T2 -->|"HMAC 签名请求"| W1
  W4 -->|"Webhook 事件（HMAC 签名）"| T3
  T3 --> T4
```

准备阶段各主体的产出：

| 主体 | 要做的事 | 产出 / 交给谁 |
| --- | --- | --- |
| 开发者（WoPay 使用者） | 注册开放平台与商家平台、生成 RSA2 密钥、部署并启动 WoPay、配置账号与应用 | 账号凭证、业务应用 AppID / AppSecret、API 地址、回调地址 |
| 支付宝开放平台 | 创建应用、配置 RSA2 公钥模式、添加账单接口权限并上线 | 支付宝应用 `AppID`、`支付宝公钥` |
| 支付宝商家平台 | 开通「商家账单数据查询及下载接口」、获取 `bill_user_id` | `bill_user_id`（2088 开头）、账单查询权限 |
| WoPay 程序端 | 管理后台绑定「账号 ↔ 业务应用」、存储收款码、提供 API 与 Webhook、Worker 轮询匹配 | `qr_code_url`、业务 API、三种订单事件 |
| 三方程序端 | 配置凭证、服务端签名调 API、实现回调验签、前端支付页与失败页 | 下单请求、Webhook 接收端、用户支付页 |

## 完整支付流程

从三方程序用户的视角：用户扫码付款后，三方程序通过 Webhook 收到 `order.paid` 完成履约；若超时未付款，则按 `order.expired` 展示失败页并允许重新下单。

```mermaid
sequenceDiagram
    autonumber
    participant U as 用户（三方程序使用者）
    participant T as 三方程序（前端 + 后端）
    participant W as WoPay Web / API
    participant K as WoPay Worker
    participant A as 支付宝

    U->>T: 选择商品，点击「支付」
    T->>T: 生成 out_trade_no，服务端计算 HMAC 签名
    T->>W: POST /api/v1/orders（out_trade_no, amount）
    W->>W: 校验签名；选择空闲绑定账号；占账号锁；创建 pending 订单
    W-->>T: order_no、pay_deadline（+90s）、lock_expires_at（+110s）、qr_code_url
    T-->>U: 展示静态收款码 + 90s 倒计时（URL 保存 out_trade_no）

    U->>A: 扫静态收款码，输入金额并付款
    A-->>U: 付款完成
    A->>A: 生成账务流水（收入、金额、trans_dt）

    loop 每 3 秒（有 pending 或迟到捕获订单时）
        K->>A: alipay.data.bill.accountlog.query
        A-->>K: detail_list 流水
        K->>K: 按 account_log_id 去重入库；按金额 + 时间窗 + 账号唯一 pending 匹配
    end

    alt 支付成功：金额相等且 trans_dt <= lock_expires_at
        K->>K: 订单 pending → paid；流水 matched；写 order.paid 事件
        K->>T: POST callback_url（order.paid，HMAC 签名）
        T->>T: 验签、按 event_id 幂等处理、履约
        T-->>U: 展示支付成功页
    else 金额不符 / 时间窗外 / 无 pending 订单
        K->>K: 流水记为 orphan（不自动确认）
        Note over K,T: 管理员可在后台把 orphan 人工关联到 pending 或 expired 订单，补发 order.paid
    else 90 秒仍未收到成功事件
        T-->>U: 隐藏收款码，显示「支付确认中（剩余 20 秒）」
        alt 90–110 秒内到账并匹配成功
            K->>K: 匹配成功，写 order.paid
            K->>T: POST callback_url（order.paid）
            T-->>U: 跳转支付成功页
        else 110 秒后仍无入账
            K->>K: 成功轮询覆盖 lock_expires_at 后 pending → expired
            K->>T: POST callback_url（order.expired）
            T-->>U: 展示支付失败页，释放业务预留
            U->>T: 点击「继续支付」
            T->>W: 用新的 out_trade_no 重新下单
            W-->>T: 新订单、新 90 秒窗口、同一静态收款码
            T-->>U: 重新展示收款码与倒计时
        end
    end

    opt pay_deadline 前三方主动取消
        T->>W: POST /api/v1/orders/:out_trade_no/cancel
        W->>W: pending → canceled；写 order.canceled 事件
        W-->>T: 200 canceled
        K->>T: POST callback_url（order.canceled）
    end

    Note over T,W: 兜底：lock_expires_at + 15 秒仍未收到事件时，三方后端调用 GET /api/v1/orders/:out_trade_no 查单
```

关键规则：

- 同一支付宝账号同一时间只允许 1 笔 `pending` 订单；同一应用绑定多个账号时可并行，全部占用返回 `409 ACCOUNT_BUSY` + `retry_after_seconds`。
- `pay_deadline`（默认 +90 秒）是建议付款截止，第三方到点应隐藏收款码并显示 20 秒确认倒计时；**失败以 `order.expired` 为准**，不要仅凭本地倒计时判失败。
- `order.paid` 是最终权威：后台把迟到流水人工关联到 `expired` 订单时会补发 `order.paid`。
- 金额不符、少付/多付、时间窗外、订单已过期都不会自动确认，流水记为 `orphan`，可在后台人工关联。
- 退款类流水标记为 `ignored_not_income` 并跳过；WoPay 不接入退款接口，退款需在支付宝 App 手动操作。

## 环境要求

- Node.js ≥ 22.13（开发与服务器统一使用 **26 LTS**，已验证 v26.15.1；数据库使用 Node 内置 `node:sqlite`，无需安装 SQLite 或运行数据库服务）
- pnpm

## 本地开发

```bash
pnpm install
cp .env.example .env   # 填写环境变量
pnpm dev               # 启动 Web：http://localhost:3100
pnpm worker            # 另开终端：启动轮询 / 投递 Worker
```

访问 `http://localhost:3100` 会跳转到 `/login`，使用 `ADMIN_USERNAME` / 对应 `ADMIN_PASSWORD_HASH` 的密码登录。（本地不要在 `.env` 里设置 `NEXT_PUBLIC_WOPAY_BASE_PATH`，否则会多出一层 `/wopay` 前缀。）

### 环境变量

| 变量 | 说明 | 默认 |
| --- | --- | --- |
| `DATABASE_PATH` | SQLite 文件路径 | `data/wopay.db` |
| `WOPAY_SECRET_KEY` | 32 字节密钥，用于 AES-256-GCM 加密支付宝应用私钥 | 开发占位值 |
| `ADMIN_USERNAME` | 管理后台用户名 | `admin` |
| `ADMIN_PASSWORD_HASH` | 管理后台密码的 SHA-256（hex） | 空（无法登录） |
| `POLL_INTERVAL_SECONDS` | 默认轮询间隔（秒）；后台设置可覆盖 | `3` |
| `WOPAY_BASE_URL` | 对外访问地址（域名，不含子路径；服务端会自动拼接 basePath 生成 `qr_code_url`） | `http://localhost:3100` |
| `NEXT_PUBLIC_WOPAY_BASE_PATH` | 挂载子路径（构建时生效）；本地留空即根路径 | 空 |
| `ALIPAY_GATEWAY` | 支付宝网关 | `https://openapi.alipay.com/gateway.do` |
| `LOG_LEVEL` | 日志级别：`DEBUG` / `INFO` / `WARN` / `ERROR` | `DEBUG` |
| `LOG_DIR` | 日志文件目录；文件名为 `wopay.log` | `logs` |
| `WOPAY_LOG_MAX_BYTES` | 单个日志文件最大字节数，超过后轮转 | `3145728`（3MB） |
| `WOPAY_LOG_MAX_FILES` | 最多保留的日志文件数量（含当前文件） | `3` |
| `LOG_CONSOLE` | 显式覆盖是否同时输出 console：`1` / `0`；不设置时本地（非 production）输出，生产环境只写文件 | 按 `NODE_ENV` |

生成管理员密码 hash：

```bash
node -e "console.log(require('crypto').createHash('sha256').update(process.argv[1]).digest('hex'))" "你的密码"
```

## 后台使用要点

- **业务应用**：创建应用获取业务应用 `AppID` / `AppSecret`，配置 `callback_url`；AppSecret 默认掩码，可按需查看明文或轮转。
- **支付宝账号**：填写支付宝 AppID、`bill_user_id`、应用私钥、支付宝公钥、所属业务应用，并上传静态收款码；**启用前必须绑定业务应用且已上传收款码**。一个账号只属于一个应用，一个应用可绑定多个账号。
- **账号约束**：存在 `pending` 订单时，不能删除、停用、换绑业务应用或替换/移除收款码；删除账号带确认对话框。
- **订单 / 流水**：订单列表展示 `pay_deadline`、`lock_expires_at`、`closed_at`；订单详情支持手动标记已支付、取消订单；到账流水页可把 `orphan` 流水人工关联到 `pending` 或 `expired` 订单。
- **设置**：轮询间隔、支付窗口（默认 90 秒）、确认窗（默认 20 秒）、迟到流水捕获窗口（默认 120 秒）；修改只影响之后新建的订单。
- **列表搜索与分页**：账号、业务应用、订单、流水、事件、投递记录六个列表共用 `app/(admin)/admin/_components/admin-list-panel.tsx`，服务端 SQL 分页（`LIMIT/OFFSET` + `COUNT`）。每个列表按业务语义配置可搜索列（例如订单支持订单号 / 商户订单号 / 金额 / 状态中英文 / 业务应用名；流水支持流水号 / 支付宝订单号 / 商户订单号 / 备注 / 匹配状态 / 匹配订单号），搜索词中的 `%`、`_` 按字面匹配。状态存在 URL 查询参数中（`q` / `page` / `size`，事件与投递两个面板用 `events_*` / `deliveries_*` 前缀），刷新、分享链接和浏览器前进后退都会保留；每页可选 10 / 20 / 50 / 100 条，默认 10 条；分页控件始终显示首页 / 上一页 / 页码 / 下一页 / 末页（单页时边界按钮禁用），多页时额外显示跳页输入。

## Worker 与匹配逻辑

- `src/worker/index.ts`：常驻循环，每轮执行 `pollAllEnabledAccounts` → `deliverPendingWebhooks`。
- **日志**：统一使用 `src/lib/logger.ts`，格式与 WowPortal 一致：`时间 - 级别 - requestId - 文件:行 - 消息 - key=value`；`WARN`/`ERROR` 输出到 stderr。
  - 本地开发（`NODE_ENV !== 'production'`）：同时输出 console 和写入 `logs/wopay.log`；生产环境只写日志文件。
  - 日志文件轮转：当前文件写满后轮转为 `wopay.log.1`、`wopay.log.2`，最多保留 `WOPAY_LOG_MAX_FILES=3` 个文件，每个文件默认最多 3MB。
  - Worker 周期探测/轮询的纯请求日志使用 `DEBUG` 级别；`INFO` 仅记录业务日志（订单创建/查询/取消、流水匹配成功、订单过期、Webhook 投递成功/失败重试、Worker 启动、后台管理操作等）。设置 `LOG_LEVEL=INFO` 可关闭周期探测日志，只保留业务日志。周期内发生订单变化或轮询失败时，会用 `INFO`/`WARN` 记录。
- 轮询对象：存在 `pending` 订单的启用账号，或存在 `expired` 且 `closed_at` 在 `lateReceiptGraceSeconds`（默认 120 秒）内的账号；查询窗口为相关订单最早创建时间减 60 秒到当前时间（右开区间），并钳制在 31 天内。
- 匹配规则：只考虑 `direction=收入` 且非退款；到账按「金额相等 + `trans_dt ∈ [floor_second(created_at), lock_expires_at]`」命中；未命中记为 `orphan`。
- 过期判定：只有成功轮询且查询结束时间覆盖 `lock_expires_at` 后，才会把未匹配的 `pending` 订单置为 `expired` 并生成 `order.expired`；轮询失败不会过期。过期后继续轮询 120 秒捕获迟到流水。
- 命中支付宝限流（`USER_RATE_LIMIT` / `SYSTEM_RATE_LIMIT`）后退避 60 秒；其他错误指数退避 1s→60s；失败信息记录到 `operation_runtime_state`（含 `last_covered_until`）。

## 测试与校验

```bash
pnpm test        # Vitest：8 个测试文件、60 个用例（mock 支付宝网关 / mock webhook / 日志器）
pnpm typecheck   # tsc --noEmit
pnpm build       # 生产构建
```

完整的端到端验收步骤（获取 `bill_user_id` 与密钥、配置账号、下单扫码、验证 Webhook 验签、过期/取消/并发测试）见 [docs/测试与验证文档.md](docs/测试与验证文档.md)。

## 生产部署（2C4G 单机，与 Travel 共用服务器）

仓库内置 GitHub Actions 流水线 [.github/workflows/deploy.yml](.github/workflows/deploy.yml) 与服务器脚本 [deploy/deploy.sh](deploy/deploy.sh)：

- 服务器目录 `/var/www/wopay`，与 Travel 共用同一个 `deploy` 用户和 PM2 daemon；
- 只 reload `wopay-web` / `wopay-worker`（`pm2 startOrReload ... --only`，绝不 `pm2 kill`）；
- 部署脚本与 Travel 共用 `/tmp/www-deploy.lock`，避免两个仓库同时操作 PM2；
- Node.js 统一为 26 LTS（Travel 的 `setup-server.sh` / CI 已同步）；
- Nginx 在 Travel 的 `deploy/nginx-tpa.conf` 里新增 `location ^~ /wopay` 反代到 `127.0.0.1:3100`（不改写路径），Travel 部署时会自动同步该配置。

服务器一次性准备（以 `deploy` 用户）：

```bash
sudo npm install -g pnpm@11       # 安装 pnpm（WoPay 用 pnpm-lock.yaml）
mkdir -p /var/www/wopay
```

GitHub Secrets（仓库 Settings → Secrets and variables → Actions）：

| Secret | 说明 |
| --- | --- |
| `ALIYUN_HOST` / `ALIYUN_USER` / `ALIYUN_SSH_KEY` | 与 Travel 相同的服务器地址、deploy 用户与私钥 |
| `ALIYUN_SSH_KNOWN_HOSTS` | `ssh-keyscan -H <host>` 的输出，用于校验主机指纹 |
| `WOPAY_SECRET_KEY` | 32 字节密钥（AES-256-GCM 加密支付宝私钥，上线后不可更改） |
| `ADMIN_USERNAME` / `ADMIN_PASSWORD_HASH` | 管理员账号与密码 SHA-256 |
| `WOPAY_BASE_URL` | 公网域名（如 `https://example.com`，不要带 `/wopay`） |
| `WOPAY_DATABASE_PATH` | 可选，默认 `/var/www/wopay/data/wopay.db` |
| `POLL_INTERVAL_SECONDS` / `ALIPAY_GATEWAY` / `WOPAY_LOG_LEVEL` | 可选，默认 `3` / 支付宝正式网关 / `INFO` |
| `NEXT_PUBLIC_WOPAY_BASE_PATH` | 可选；流水线写入 `.env` 时默认 `/wopay`（未配置该 Secret 也是 `/wopay`） |

流水线会把 `.env` 从 Secrets 写到服务器（权限 600），`data/`、`logs/`、`.env`、`node_modules/`、`.next/` 不会被 rsync 覆盖。

手动部署（可选）：

```bash
pnpm install --frozen-lockfile --prod=false && pnpm build
pm2 startOrReload ecosystem.config.cjs --only wopay-web,wopay-worker --update-env
pm2 save
```

Nginx：域名下 `/wopay` 子路径整体反代到 `http://127.0.0.1:3100`（不改写路径，Next.js 按构建时的 `basePath=/wopay` 处理前缀）；`WOPAY_BASE_URL` 填公网域名（如 `https://example.com`，不要带 `/wopay`）。

- 业务 API 的公开地址为 `https://example.com/wopay/api/v1/orders`；签名 `PATH` 用相对路径（`/api/v1/orders`）或公开路径（`/wopay/api/v1/orders`）均可通过校验。
- 后台入口：`https://example.com/wopay`。

SQLite 备份：每日执行 `scripts/backup-sqlite.ps1`（Linux 用 `sqlite3 /var/www/wopay/data/wopay.db ".backup ..."` 或 Node `VACUUM INTO`）备份 `data/wopay.db` 到备份目录。

## 支付宝接入前提

1. 在开放平台创建网页/移动应用，配置 RSA2 接口加签方式；
2. 提审上线（约 1 工作日）；
3. 上线后在商家平台（b.alipay.com）产品中心开通「商家账单数据查询及下载接口」；
4. 在管理后台「支付宝账号」填入支付宝 AppID、`bill_user_id`、应用私钥、支付宝公钥、所属业务应用，并上传静态收款码；启用账号前必须绑定业务应用且已上传收款码；
5. 点「测试查询」验证账务流水连通性。

## 安全说明

- 支付宝应用私钥以 AES-256-GCM 加密存库（密钥来自 `WOPAY_SECRET_KEY`），页面只显示「已配置」。
- 业务应用 AppSecret 在列表默认掩码展示；管理员可点「显示明文」按需查看/复制，明文通过受管理员会话保护的 `/api/admin/apps/<id>/secret` 接口读取（`Cache-Control: no-store`），不写入 HTML 初始载荷与 URL；轮换后自动一次性展示新明文，刷新页面后回到掩码。
- 管理后台使用 `HttpOnly` + `SameSite=Lax` 会话 Cookie；写操作通过 Next.js Server Actions 提交，依赖框架内置的同源校验与 CSRF 防护。
- 业务 API 与 Webhook 双向 HMAC 签名；业务 API 校验时间戳 ±300 秒与 nonce 防重放。

## 业务方接入

见 [docs/业务方API文档.md](docs/业务方API文档.md)、[docs/Webhook事件文档.md](docs/Webhook事件文档.md) 与 [docs/三方系统集成文档.md](docs/三方系统集成文档.md)：包含下单/查单/取消接口、账号级串行与 `ACCOUNT_BUSY`、90s 支付窗 + 20s 确认窗、匿名 portal 闭环流程、`order.paid` / `order.expired` / `order.canceled` 事件，以及面向 vibe coding agent 的三方集成指南（含 WowPortal 落地样例）。

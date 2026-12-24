# receipt-matching Specification

## Purpose

定义到账流水与 pending 订单的匹配规则：收入/非退款前置条件、金额相等与时间窗、账号级唯一候选、孤儿处理、状态幂等、人工处理与迟到流水。

## Requirements

### Requirement: 匹配前置条件
匹配 SHALL 只考虑 direction 为「收入」且非退款的流水，以及 status 为 pending 的订单；并要求流水 amount_cents 等于订单 amount_cents，trans_dt 位于 [floor_second(订单 created_at), 订单 lock_expires_at] 区间内。

#### Scenario: 支出流水不匹配
- **WHEN** 流水 direction 为「支出」
- **THEN** 该流水不参与订单匹配，记为 ignored_not_income

#### Scenario: 退款流水不匹配
- **WHEN** 流水 type 含「退款」
- **THEN** 该流水不参与订单匹配，记为 ignored_not_income

#### Scenario: 时间窗外的流水
- **WHEN** trans_dt 早于订单创建时间（按秒向下取整）或晚于 lock_expires_at
- **THEN** 不匹配该订单，记为 orphan

### Requirement: serial 匹配
系统 SHALL 以「同一支付宝账号 + 金额相等 + 时间窗符合 + 唯一 pending 订单」作为唯一匹配条件；命中时订单变为 paid、流水记为 matched、生成 order.paid 事件。

#### Scenario: 金额唯一命中
- **WHEN** 收入 10.00 到账，该账号存在唯一 pending 的 10.00 订单且 trans_dt 在窗口内
- **THEN** 该订单变为 paid，receipt 关联该订单，并生成 order.paid 事件

#### Scenario: 金额不符
- **WHEN** 收入金额与账号唯一 pending 订单金额不一致
- **THEN** 订单保持 pending，receipt 记为 orphan，不生成事件

### Requirement: 孤儿处理
候选为 0 时系统 SHALL 将流水记为 orphan，不自动确认；账号级串行锁保证同一账号至多一笔 pending，自动匹配不再产生 ambiguous。

#### Scenario: 无 pending 订单
- **WHEN** 到账流水金额与时间窗均未命中任何 pending 订单
- **THEN** receipt 标记为 orphan，后台可见并可由管理员人工处理

#### Scenario: 历史 ambiguous 数据
- **WHEN** 后台存在历史 ambiguous 流水
- **THEN** 流水仍可展示并可被人工关联

### Requirement: 状态迁移幂等
系统 SHALL 保证订单只能从 pending 迁移到 paid 一次，同一 account_log_id 不会触发多次确认。

#### Scenario: 并发确认同一订单
- **WHEN** 两条并发流程同时尝试把同一订单置为 paid
- **THEN** 只有一条成功（UPDATE ... WHERE status='pending' 的受影响行数为 1）

#### Scenario: 重复流水
- **WHEN** 同一 account_log_id 再次被轮询到
- **THEN** 不插入新流水、不重复匹配或生成事件

### Requirement: 人工处理
管理员 SHALL 能在后台把 orphan 或 ambiguous 流水关联到 pending 或 expired 订单，或手动把 pending 订单标记为已支付、取消 pending 订单。

#### Scenario: 手动关联 pending 订单
- **WHEN** 管理员把一笔 orphan 流水关联到 pending 订单
- **THEN** 订单变为 paid，流水记为 matched_manual，并生成 order.paid 事件

#### Scenario: 手动关联 expired 订单
- **WHEN** 管理员把一笔 orphan 流水关联到 expired 订单
- **THEN** 订单变为 paid、清空 closed_at，流水记为 matched_manual，并补发 order.paid 事件

#### Scenario: 手动标记已支付
- **WHEN** 管理员在 pending 订单详情点击「手动标记已支付」
- **THEN** 订单变为 paid，不关联流水，并生成 order.paid 事件

#### Scenario: 手动取消订单
- **WHEN** 管理员在任意 pending 订单详情点击「取消订单」
- **THEN** 订单变为 canceled、写 closed_at，生成 order.canceled 事件并释放账号锁

### Requirement: 迟到流水
订单 expired 后，trans_dt 落在其窗口内的迟到流水 SHALL NOT 自动匹配新订单，也 SHALL NOT 自动把 expired 订单改回 paid；迟到流水在捕获窗口内记为 orphan，可由管理员人工关联。

#### Scenario: 迟到流水不误配新订单
- **WHEN** 旧订单已 expired，账号已创建新 pending 订单，旧订单窗口内的迟到流水才入库
- **THEN** 该流水不匹配新订单，记为 orphan

#### Scenario: 迟到流水人工关联
- **WHEN** 管理员把该迟到流水人工关联到旧 expired 订单
- **THEN** 旧订单变为 paid 并补发 order.paid 事件

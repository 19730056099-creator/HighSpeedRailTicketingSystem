# 高铁购票系统 · 数据库设计说明（DB_Schema.md）

> 版本：v1.4（v1.3 + 作业 1：新增 rail_station / national_train / national_train_stop 三张全国铁路数据表，详见 §2.1）｜ DDL：`backend/src/main/resources/schema.sql`（幂等，启动自动执行）
> 引擎 InnoDB，字符集 utf8mb4。答辩时"表间关系"照本文讲。

---

## 1. ER 关系（文字版）

```
user 1 ──── n passenger            （一个用户维护多个常用乘车人）
user 1 ──── n orders               （一个用户多个订单）
train 1 ── n train_stop            （一趟车多个经停站，按 seq 排序）
train 1 ── n train_price           （每席别每相邻区段一条单价）
train 1 ── n seat_occupancy        （一趟车一天多个"座位×区间"占用记录 ⭐核心表）
user 1 ──── n waitlist             （一个用户多条候补）
orders 1 ─ n order_passenger       （一单多人，每人一座，姓名/证件为下单快照）
orders 1 ─ n seat_occupancy        （一单占多个座位段）
orders 1 ─ n op_log                （一单多条操作流水）
```

## 2. 表清单（核心业务 10 张 + 全国数据 3 张 = 13 张）

| 表 | 行数级 | 存什么 | 类比 |
|---|---|---|---|
| `user` | 十级 | 账号、角色、BCrypt 密码哈希 | 员工名册 |
| `passenger` | 十级 | 常用乘车人（归属用户） | 随行名单 |
| `train` | 个级 | 车次号 + 运营状态 | 列车目录 |
| `train_stop` | 十级 | 站序、站名、到发时刻 | 时刻表 |
| `train_price` | 百级 | 席别×区段单价 | 分段价目牌 |
| `orders` | 千级 | 订单主表（区间/状态/金额/时间/退款/改签） | 订单簿 |
| `order_passenger` | 千级 | 订单乘车人快照（含座位号） | 订单随行明细 |
| **`seat_occupancy`** ⭐ | 千级 | 车次×日期×席别×座位×区间 `[a,b)`×订单 | **椅子分段出租登记簿** |
| `waitlist` | 十级 | 候补（区间、席别、截止、按 created_at 排队） | 等位叫号单 |
| `op_log` | 万级 | 登录/下单/支付/退票/改签/超时操作日志 | 操作流水簿 |
| `rail_station` | 3,423 | 全国铁路车站（12306 官方站名表：站名/电报码/拼音/城市） | 全国站名簿 |
| `national_train` | 10,810 | 全国列车车次（12306 车次详情快照：车次号/类型/起终点/首末时刻/站数/历时） | 全国列车目录 |
| `national_train_stop` | 103,274 | 全国列车经停站明细（站序/站名/到发时刻/跨日/累计历时） | 全国时刻表 |

### 2.1 全国数据表（作业 1 第 3 题：上网获取全国数据导入）

- 数据来源：12306 官方站名表 `station_name.js`（3,423 站）+ GitHub 开源项目
  `HerbertHe/cr-12306-train-info` Release `data-20260617` 的全国车次详情快照
  （10,810 车次 / 103,274 条经停站）。原始快照与 SHA-256 见
  `backend/data/national/SOURCE.md`。
- 导入方式：`python3 backend/scripts/import_national_data.py`（读 `backend/.env` 连库，
  幂等：先 TRUNCATE 三张全国表再整批写入；不触碰核心业务表）。
- 三张全国数据表与核心业务表（`train` / `train_stop` / `train_price`）**相互独立**：
  核心业务继续使用北京→济南→南京→上海四站演示线路；全国数据用于作业 1 的数据导入与
  SQL 查询展示（如按站名查经停车次、按城市统计车站数、车次类型分布等）。

## 3. 核心表 `seat_occupancy`（分段复用的实现基础）

```
id | train_id | travel_date | cls   | seat | a | b | order_id | status    | created_at
 5 |    1     | 2026-12-08 | 二等座 | 05A  | 0 | 1 |   17     | 已支付    | ...
 6 |    1     | 2026-12-08 | 二等座 | 05A  | 1 | 2 |   18     | 已支付    | ...   ← 首尾相接，都能卖
 7 |    1     | 2026-12-08 | 二等座 | 05A  | 2 | 3 |   19     | 已支付    | ...
 8 |    1     | 2026-12-08 | 二等座 | 05B  | 1 | 3 |   20     | 已退票    | ...   ← 释放，可再卖
```

- 一行 = "某座位在某趟车某一天的某段区间被某订单占用"。
- **冲突判定**：新 `[a,b)` 与已有生效记录满足 `newA < oldB && newB > oldA` 即冲突；首尾相接不冲突。
- **生效口径**：`status IN ('待支付','已支付','已乘车')` 才占座；`已退票/已取消/已改签` 视为释放。
- `status` 与订单状态**同步更新**（冗余换查询速度：座位图/占用表/余票都不用 join orders 判断状态）。
- `pax_name`：乘车人**姓名快照**（下单/改签时写入）。改签后 `order_passenger.seat` 已移到新车次座位，原车次灰线记录按 `(order_id, seat)` join 会丢姓名（BUG-15）——快照保证占用表灰线始终显示“张*”；历史空值行回退 join 兜底。老库启动时自动 `ALTER` 补列（幂等，见 SeedService）。
- 锁入口：`idx_q(train_id, travel_date, cls, seat)` 索引上的 `FOR UPDATE`（配合 train 行锁，见 architecture.md §3）。

## 4. 设计取舍（答辩可能被问，提前想好答案）

| 问题 | 选择与理由 |
|---|---|
| 为什么时间用 BIGINT 毫秒时间戳，不用 DATETIME？ | 与前端毫秒时间戳**直通**，省掉时区/格式转换一层 bug；索引比较同样高效。互联网公司常见做法。若老师要求 DATETIME，改列类型 + 一个 MyBatis TypeHandler 即可，表结构不变。 |
| 为什么 seat_occupancy 冗余 status？ | 订单状态变了要同步 update 一次（写放大），但座位图/占用表/余票统计是最高频查询，冗余让它们免 join。演示与课程场景稳赚。 |
| 为什么订单号 `HT+日期+id+23` 要"插临时号再回填"？ | 正式号依赖自增 id，而 id 只有 INSERT 之后才有。同一事务内两步完成，原子且无并发撞号。临时号必须短（`TMP-`+UUID 前 12 位=16 字符 ≤ VARCHAR(20)，候补 `TW-`+9 位=12 ≤ VARCHAR(12)）；不用固定占位值，因为 code 唯一索引会让并发下单在常量临时号上互相阻塞甚至死锁（BUG-12）。 |
| 为什么 seat_occupancy 要快照 pax_name？ | 改签会更新 order_passenger.seat 到新车次座位，原车次已释放记录（已改签）按 (order_id, seat) join 不到姓名。占用创建时写入姓名快照，灰线永远显示“张*”；与 order_passenger 的下单快照语义同源（BUG-15）。 |
| 为什么不建 seats（座位库存表）？ | 座位由"席别排布常量"生成（二等座 3车 5-10 排 ABCD=24 座等，与前端 rules.js 同口径），库存由 seat_occupancy 动态表达——不存在"座位还没被卖过就没有记录可查"的问题。新增车次零额外维护。 |
| 为什么 waitlist 不绑车次？ | 候补登记的是"线路+席别"（北京→上海 二等座），兑现时哪个车次有余座就配哪个——与 12306 候补语义一致（前端登记表单也只有站+席别）。 |
| ⭐ seat_occupancy 没有任何唯一约束，数据库层怎么防超卖？ | **区间重叠不是等值约束，唯一索引防不住**（MySQL 也没有部分索引/区间排除约束），这个取舍是对的。防线在应用层：`SELECT ... FOR UPDATE` 把"查冲突+插占用"关进同一个事务，锁粒度是 `idx_q(train_id, travel_date, cls, seat)` 上的行/间隙锁；另外先锁 train 车次行做两级锁（空座位无占用行可锁，必须靠车次行串行化），改签按 id 升序取两把锁防死锁。详见 architecture.md §3。 |

## 5. 索引设计（对应查询路径）

| 索引 | 支撑的查询 |
|---|---|
| `user.uk_username` | 登录按用户名查 |
| `train.uk_no` | 车次号查询/锁定 |
| `train_stop.uk_train_seq` | 按车次取有序经停 |
| `train_price.uk_train_cls_seg` | 按车次取某席别全部区段价 |
| `orders.uk_code` | 订单号定位（支付/退票/详情） |
| `orders.idx_user_created` | 我的订单（按时间倒序） |
| `orders.idx_status_expire` | sweep 扫过期待支付 |
| `orders.idx_train_date` | 按车次+日期聚合统计 |
| `orders.idx_trainno_date` | 按车次号+日期（train_no 冗余列，与生产库结构对齐）。**OBS-01：当前无查询使用，保留理由见表格下方注** |
| `seat_occupancy.idx_q` | 座位图/占用表/余票/**FOR UPDATE 锁定** |
| `seat_occupancy.idx_order` | 订单状态变化时同步其占用行 |
| `waitlist.idx_match` | 兑现时按 席别+日期 捞排队候选 |
| `op_log.idx_order` | 订单详情取操作流水 |

> **OBS-01 注（答辩说词）：`idx_trainno_date` 没有任何查询用到，为什么建、为什么不删？**
> ① **结构对齐是首要原因**：`train_no` 冗余列是生产库热修（缺陷 A / BUG-12 时期）手工补上的，索引随列一起存在；schema.sql 补上它，是为了让「空库冷启动建出的结构」与生产库逐列一致——v6 冷启动 CS-04 已验证 84 列全对齐。删掉它 = 让两套结构重新分叉。
> ② **预留访问路径**：将来管理端若做「按车次号+日期」查订单/统计，这正是对外口径 `train_no` 的自然索引；与已有 `idx_train_date`（内部 `train_id` 口径）前导列不同，互不替代。
> ③ **成本可忽略**：演示规模下多维护一个二级索引的写开销无关痛痒。
>
> 老师若问「没用的索引为什么建」：答「为了与打过补丁的生产库结构保持一致，并为按车次号统计预留」——不要答「忘了删」。

## 6. 数据字典（关键字段）

**orders（订单主表）**
- `code`：对外订单号 `HT + yyyyMMdd + 4位id + 23`
- `train_no`：车次号冗余快照（如 G1，改签时更新；`train_id` 是数字键，`train_no` 供展示与按车次号统计）
- `a,b`：上/下车站序，区间 `[a,b)` 左闭右开
- `amount`：`区间单价 × 人数`（区间单价 = 逐区段求和）
- `status`：待支付 → 已支付 → 已乘车；中途可 已退票 / 已取消
- `expire_at`：下单时间 + 30 分钟，超时由 sweep 自动转已取消并释放区间
- `refund_fee / refund_back / refund_tier_label`：退票时**落库**的历史值（展示不随时间漂移）
- `rebook_from_train / rebook_diff / rebook_at`：最近一次改签的历史与差价

**order_passenger（订单乘车人）**
- `pax_id` 可空：来源乘车人（其他乘客的种子订单无来源）
- `name / idno`：下单时**快照**——之后改常用乘车人不影响历史订单展示

**waitlist（候补）**
- `code`：对外候补号 = `HB + 4 位零填充 id`（BUG-22 修复后规则，种子 HB0001/HB0002 同规则）。旧库存量号是两位段 HB18/HB21/HB22——修复前发号用 `HB+%02d`，id 到 21/22 时与种子写死的 HB21/HB22 撞 `uk_code` 必现 500；4 位段与两位段形状不同，永不重叠
- `created_at` 决定排队顺序（兑现按它升序）
- `deadline`：截止时间（当日 23:59），过点 sweep 自动作废
- `fulfilled_order_id`：兑现后生成的订单（前端"去支付"入口）

## 7. 初始化与重置

- **建表**：`schema.sql` 全部 `IF NOT EXISTS`，应用启动自动执行，幂等。
- **种子**：`SeedService` 检测 `orders` 为空才写入（3 账号 / 4 车次 / 19 订单 / 2 候补，与前端 mock 同口径，密码均 `123456`）。
- **重置演示数据**：见 `RUNBOOK.md`（TRUNCATE 后重启应用即重新播种）。

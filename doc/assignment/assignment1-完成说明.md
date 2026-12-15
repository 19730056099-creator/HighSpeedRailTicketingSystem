# 作业 1 完成说明

> 任务文件：`doc/assignment/assignment1.md`
>
> 1. 基于后端结构制作数据库表
> 2. 打通后端和数据库数据，然后前端使用真实的数据，但是当后端数据库未正常运行时，可以使用 mock 数据
> 3. 上网获得一份 12306 或者其他的数据，全国的，导入数据库中

完成日期：2026-12-15　｜　环境：WSL2 Ubuntu 24.04 · MySQL 8.0.46 · JDK 21 · Spring Boot 3.5.16 · Vue 3 + Vite

---

## 0. 结果总览

| 任务要求 | 完成情况 | 主要证据 |
|---|---|---|
| 1. 基于后端结构制作数据库表 | ✅ `schema.sql` 共 13 张表（10 张核心业务表 + 3 张全国铁路数据表），后端启动自动幂等建表 | `backend/src/main/resources/schema.sql`、`backend/DB_Schema.md` v1.4、`SHOW TABLES`（13 张）、Maven 单测 50/50 |
| 2. 后端连库 + 前端真实数据 + 断库可降级 mock | ✅ 后端连 MySQL 真实数据；前端默认走真实接口；网络失败/超时/HTTP 5xx 自动降级到本地 mock，页面顶部提示且业务不中断 | 真实链路：`integration-check` 13 项全过、Playwright `ui-check` 13/13；降级链路：`fallback-check` 全过、HTTP 500 模拟通过、停后端浏览器实测通过（截图见 `test-artifacts/assignment1/`） |
| 3. 上网获取全国数据并导入数据库 | ✅ 12306 官方站名表 3,423 站 + 全国车次详情快照 10,810 车次 / 103,274 条经停站明细，已导入 `rail_station` / `national_train` / `national_train_stop` | `backend/data/national/SOURCE.md`、`backend/scripts/import_national_data.py`、导入核对输出、SQL 查询结果 |

当前本地数据库 `hsr_ticketing` 状态：

```
核心业务：train=4, orders=19, waitlist=2, seat_occupancy=19, passenger=3（干净种子数据）
全国数据：rail_station=3423, national_train=10810, national_train_stop=103274
```

---

## 1. 基于后端结构制作数据库表

### 1.1 后端结构与表映射

后端 MyBatis Mapper / 模型对应的核心表全部落在 `backend/src/main/resources/schema.sql`：

| 后端模块 | 表 |
|---|---|
| Auth / Passengers | `user`、`passenger` |
| Train | `train`、`train_stop`、`train_price` |
| Order / Rebook / Refund | `orders`、`order_passenger`、`seat_occupancy` |
| Waitlist | `waitlist` |
| Admin / Audit | `op_log` |

本次作业 1 第 3 题新增 3 张全国数据表（仍由同一份 `schema.sql` 幂等创建）：

| 表 | 行数 | 说明 |
|---|---|---|
| `rail_station` | 3,423 | 全国铁路车站（12306 官方站名表） |
| `national_train` | 10,810 | 全国列车车次（车次号、类型、起终点、首末时刻、站数、历时） |
| `national_train_stop` | 103,274 | 全国列车经停站明细（站序、站名、到发时刻、跨日、累计历时） |

建表脚本特点（沿用项目设计）：

- 所有 `CREATE TABLE IF NOT EXISTS`，可重复执行；`application.yml` 中
  `spring.sql.init.mode: always`，后端每次启动自动执行 `schema.sql`；
- InnoDB + utf8mb4；时间统一用 BIGINT 毫秒时间戳（核心业务表）；
- 核心业务 10 张表保持原设计（含 `seat_occupancy` 座位区间占用分段复用核心表）；
- 新增 3 张全国数据表与核心业务表解耦，不破坏 G1/G9/D3 演示线路；
- 设计说明已更新：`backend/DB_Schema.md` v1.4。

### 1.2 验证证据

`SHOW TABLES` 实际输出（13 张）：

```
national_train
national_train_stop
op_log
order_passenger
orders
passenger
rail_station
seat_occupancy
train
train_price
train_stop
user
waitlist
```

- 后端启动日志：`Started HsrApplication` + `种子数据完成：3 个演示账号 + 19 笔订单 + 2 条候补`；
- `./mvnw test`：`Tests run: 50, Failures: 0, Errors: 0, Skipped: 0`，`BUILD SUCCESS`；
- 清空核心表后重启后端，`schema.sql` 与 `SeedService` 能从零建表/播种：
  `/api/health` 返回 `{"status":"ok","db":"8.0.46-0ubuntu0.24.04.6","orders":19}`。

---

## 2. 打通后端和数据库 + 前端使用真实数据 + 不可用时使用 mock

### 2.1 后端与数据库打通

- 连接配置：`backend/.env`（不入库）→ `application.yml` → HikariCP → MySQL `hsr_ticketing`；
- 健康检查：`GET http://localhost:8080/api/health` 实测返回
  `{"status":"ok","db":"8.0.46-0ubuntu0.24.04.6","orders":19}`；
- 真实接口抽检：`GET /api/trains/search?from=北京&to=上海&date=2026-12-17` 返回
  G1/G9/D3 三趟车次、区间票价与逐席别余票（来自 MySQL 中的 `train`/`train_stop`/`train_price`/`seat_occupancy`）。
- 前端默认走真实后端：`frontend/src/api/index.js` 的 `BASE` 默认 `/api`
  （本地 Vite dev proxy → `http://localhost:8080`；线上 nginx 同源反向代理）。

**真实链路验证（后端 + MySQL 均正常时，未触发 mock）**：

- `node frontend/scripts/integration-check.mjs`（页面同款请求层直连真实后端）：
  13 项全过——登录/错误密码、查票 per-item a/b、座位图/余票、下单支付退票分档释放、
  Q1 开车后不可退票、改签、并发冲突点名、候补登记取消、乘车人 CRUD、管理端车次、
  占用表分段复用/已改签灰线、管理端订单/看板、越权 403；末尾断言 `store.mockMode === false`；
- `node frontend/scripts/ui-check.mjs`（Playwright 真实浏览器 + 真后端）：
  `--- 汇总：13/13 通过 ---`，全程无 JS 运行时错误；
- `npm run check:rules`、`npm run check:smoke` 均通过；
- `npm run build` 构建成功（产出 `dist/`，mock 为按需异步 chunk）。

### 2.2 后端/数据库不可用时自动降级 mock（本次新增实现）

实现文件：

- `frontend/src/api/index.js`：
  - `req()` 增加 8 秒超时（`AbortController`）；
  - 把**网络失败 / 超时 / HTTP 5xx（含数据库断开导致的 `INTERNAL` 500）**标记为
    `ApiError.unavailable = true`；
  - 新增 `withFallback(realFn, mockFn)`：真实请求遇到不可用错误时，动态 `import('./mock.js')`，
    用本地 mock 数据继续完成请求，并设置 `store.mockMode = true`、`store.mockReason`；
  - 4xx 业务错误（`SEAT_CONFLICT` / `BAD_STATUS` / `FORBIDDEN` / `BAD_LOGIN` 等）**不会降级**，
    原样抛给页面；
  - 为 mock 方法适配页面参数（`myOrders` / `myWaitlist` / `listPax` / `savePax` / `submitWaitlist` /
    `createOrder` 自动注入当前登录用户名；mock 会话补 `token: 'mock-local'`）；
  - 降级后本次会话锁定 mock 模式（避免真实会话与 mock 数据混用）；
  - **BUG-23 修复**：mock 会话（`token='mock-local'`）刷新后直接继续走 mock，不把假凭证发给真实后端；
    即使真实请求收到 401 且 token 为 `mock-local`，也不清会话/不登出，而是按“不可用”继续降级；
    “重试连接后端”按钮先探测真实 `/api/health`，恢复后清掉 mock 假凭证（真实 JWT 会话保留）并刷新重连。
- `frontend/src/store.js`：新增 `mockMode`、`mockReason` 响应式状态；
- `frontend/src/App.vue`：mock 模式下页面顶部显示黄色提示条
  “后端或数据库暂不可用，当前已自动切换为本地 Mock 演示数据…”，并提供“重试连接后端”按钮（刷新重试）；
- `frontend/scripts/fallback-check.mjs`：新增自动降级链路自检脚本；
- `frontend/README.md`：补充降级策略与自检命令说明。

**降级链路验证证据**：

1. **后端完全不可用（网络失败）**：`node frontend/scripts/fallback-check.mjs` 全过：
   - 自动进入 `mockMode=true`，登录 → 查票（G1/G9/D3）→ 座位图/余票 → 乘客人列表 → 下单 → 支付 →
     退票 → 我的订单 → 候补列表/登记/取消 → 管理端车次/看板/订单/占用表全部跑通；
   - mock 模式业务错误码 `BAD_LOGIN` 仍原样透传。
2. **后端进程在但数据库不可用（HTTP 5xx）**：临时起本地 HTTP 服务对所有 `/api` 返回
   `500 {"code":"INTERNAL",...}`，通过真实 `api/index.js` 请求层调用 `api.login`，
   实测自动降级 mock 成功（`store.mockMode=true`，原因“服务暂时不可用，请稍后重试。”），
   随后 `api.searchTrains` 返回 3 趟车次。
3. **真实浏览器实测（Playwright，停止后端进程）**：
   - 页面登录 `passenger/123456` 后跳转 `/search`，列表渲染 G1/G9/D3；
   - 页面顶部出现“本地 Mock 演示数据”提示条；
   - `/orders` 页面正常显示 mock 种子订单；
   - 无 JS 运行时错误；
   - 截图：`test-artifacts/assignment1/mock-fallback-search.png`、
     `test-artifacts/assignment1/mock-fallback-orders.png`。
4. **恢复真实后端**：重新启动后端并刷新页面，`store.mockMode` 复位为 `false`，再次运行
   `integration-check.mjs` 仍全部通过（真实数据链路）。
5. **BUG-23 回归（后端进程活着、仅数据库断开）**：用隔离环境（后端 8081 + 临时 MySQL 3307 +
   静态页 5178）实测 `test-scripts/a1-bug23-repro.mjs`：首次登录降级 mock，刷新访问 `/orders`
   无任何 401 请求、URL 保持 `#/orders`、会话仍在；`a1-offline-browser.mjs` 8/8 通过、JS 错误 0。
   数据库恢复后点击“重试连接后端”→ 清 mock 假凭证并刷新到登录页 → 真实登录得到真实 JWT、
   提示条消失、订单页渲染真实数据。`fallback-check.mjs` 也新增了该场景的 Node 回归断言。

---

## 3. 上网获取全国 12306 数据并导入数据库

### 3.1 数据来源（详见 `backend/data/national/SOURCE.md`）

1. **12306 官方全国车站站名表**
   - URL：<https://kyfw.12306.cn/otn/resources/js/framework/station_name.js>
   - 下载日期：2026-12-15；记录数：**3,423** 个车站（站名/电报码均唯一，覆盖 431 个城市）；
   - 本地快照：`backend/data/national/station_name.js.gz`（170,200 字节解压后）。
2. **全国列车车次详情快照（12306 搜索接口公开数据）**
   - 来源仓库：<https://github.com/HerbertHe/cr-12306-train-info> Release `data-20260617`
   - URL：<https://github.com/HerbertHe/cr-12306-train-info/releases/download/data-20260617/train_detail_20260617.json>
   - 下载日期：2026-12-15；车次数 **10,810**、经停站明细 **103,274** 条；
   - 数据质量检查：0 条空站名、0 条非法时刻、`train_no` 无重复；
   - 类型分布：高速 4,641 / 动车 4,428 / 快速 960 / 市郊 471 / 直特 176 / 特快 126 /
     普快 6 / 快慢 2；
   - 本地快照：`backend/data/national/train_detail_20260617.json.gz`（压缩前 36.9MB，压缩后 2.1MB）。

两份文件的 SHA-256、字段解析口径、字段映射表见 `backend/data/national/SOURCE.md`。

### 3.2 导入方式与结果

导入脚本：`backend/scripts/import_national_data.py`（仅用 Python 标准库 + 本机 `mysql` 客户端，
自动读取 `backend/.env` 的数据库连接，不把密码写进代码；幂等：先 TRUNCATE 三张全国表再整批写入，
不触碰核心业务表）。

执行与输出（实际）：

```
$ python3 backend/scripts/import_national_data.py
==> 读取全国车站数据 ...
    车站 3423 条
==> 读取全国车次时刻表数据 ...
    车次 10810 条，经停站 103274 条（快照日期 20260617）
==> 执行 schema.sql（幂等建表，目标库 hsr_ticketing） ...
==> 生成并执行导入 SQL ...
    SQL 字符数约 7,787,681
==> 导入结果核对：
    rail_station: 3423
    national_train: 10810
    national_train_stop: 103274
    覆盖城市数(车站表): 431
    车次类型分布: 高速 / 4641 | 动车 / 4428 | 快速 / 960 | 市郊 / 471 | 直特 / 176 | 特快 / 126 | 普快 / 6 | 快慢 / 2
    样例车次 G1: G1  北京南  06:30  上海虹桥  11:24  7
    样例 G1 经停: 1.北京南 -> 2.沧州西(07:18/07:20) -> 3.德州东(07:45/07:47) -> 4.曲阜东(08:34/08:36) -> 5.南京南(10:13/10:15) -> 6.苏州北(10:59/11:01) -> 7.上海虹桥
==> 全国数据导入完成。
```

数据库查询实测样例：

```sql
-- 三表行数：3423 / 10810 / 103274
SELECT code, start_station, start_time, end_station, end_time, stop_count, train_class
  FROM national_train WHERE primary_code IN ('G1','G10','D1','Z1','K1') ORDER BY primary_code;
-- G1  北京南 06:30 上海虹桥 11:24 7 高速
-- G10 上海虹桥 09:00 北京南 13:26 4 高速
-- D1  北京西 17:59 长沙 08:16 6 动车

-- G1 经停站
SELECT seq, station_name, arr_time, dep_time, arrive_day
  FROM national_train_stop
 WHERE train_id=(SELECT id FROM national_train WHERE primary_code='G1' ORDER BY id LIMIT 1)
 ORDER BY seq;
-- 1 北京南 NULL 06:30 当日到达
-- 2 沧州西 07:18 07:20 当日到达
-- ... 7 上海虹桥 11:24 NULL 当日到达

-- 城市车站数 Top 10：北京 65 / 哈尔滨 58 / 广州 45 / 承德 43 / 成都 38 / 呼伦贝尔 37 ...
```

### 3.3 边界说明

- 全国数据表与演示线路表相互独立：前端购票/查票仍使用课程演示的
  `train`/`train_stop`/`train_price` 四站线路（北京→济南→南京→上海），不受全国数据影响；
- 全国数据为 2026-06-17（车次）/ 2026-12-15（车站）静态快照，不接 12306 实时接口；
- 可随时重新执行导入脚本刷新数据，脚本幂等。

---

## 4. 复现步骤

```bash
# 1) 启动 MySQL（本机已运行）与后端
cd backend
set -a && . ./.env && set +a
./mvnw -q package -DskipTests
~/tools/jdk-21/bin/java -jar target/hsr-backend-1.0.0.jar
# 验证：curl http://localhost:8080/api/health → {"status":"ok",...,"orders":19}

# 2) 导入全国 12306 数据（可重复执行）
cd ..
python3 backend/scripts/import_national_data.py

# 3) 启动前端
cd frontend && npm run dev   # http://localhost:5173

# 4) 自检
node scripts/fallback-check.mjs     # 后端不可用 → mock 自动降级全流程
node scripts/integration-check.mjs  # 真实后端全流程（需后端运行）
node scripts/ui-check.mjs           # Playwright 浏览器真实链路（需 dev server 5173 + 后端 8080）
npm run check:rules && npm run check:smoke && npm run build
```

---

## 5. 本次改动文件清单

新增：

- `backend/data/national/station_name.js.gz` — 12306 官方全国站名表快照
- `backend/data/national/train_detail_20260617.json.gz` — 全国车次详情快照
- `backend/data/national/SOURCE.md` — 数据来源、SHA-256、字段映射与边界说明
- `backend/scripts/import_national_data.py` — 全国数据导入脚本（幂等）
- `frontend/scripts/fallback-check.mjs` — 后端不可用自动降级 mock 自检脚本
- `doc/assignment/assignment1-完成说明.md` — 本报告
- `test-artifacts/assignment1/mock-fallback-search.png` / `mock-fallback-orders.png` — 浏览器降级实测截图

修改：

- `backend/src/main/resources/schema.sql` — 新增 `rail_station`、`national_train`、`national_train_stop`
- `backend/DB_Schema.md` — v1.4，补充全国数据表设计说明（§2.1）
- `backend/RUNBOOK.md` — 新增 §10 全国铁路数据导入与核对
- `frontend/src/api/index.js` — 真实接口 + 不可用时自动降级 mock（超时/网络/5xx）
- `frontend/src/store.js` — 新增 `mockMode` / `mockReason`
- `frontend/src/App.vue` — mock 降级顶部提示条 + “重试连接后端”按钮
- `frontend/scripts/integration-check.mjs` — 支持 Node 指定 `VITE_API_BASE`，并断言真实链路未降级
- `frontend/README.md` — 补充降级策略与自检说明

（未改动核心业务表结构与 G1/G9/D3 演示数据口径；本地核心业务表已重置为干净种子状态并保留
19 笔演示订单，原有测试残留已清理。）

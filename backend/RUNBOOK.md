# 高铁购票系统 · 后端运维手册（RUNBOOK.md）

> 版本：v1.2（缺陷 A/B 修复：schema.sql 补 orders.train_no 列与索引；§5 重置改为连车次三表一起清）｜ 适用：本机（WSL2 Ubuntu）演示与答辩
> 目标：5 分钟内从零把后端跑起来。

---

## 1. 环境要求（已就绪）

| 组件 | 状态 | 位置/说明 |
|---|---|---|
| JDK 21 | ✅ 已装 | `~/tools/jdk-21`（免安装版，系统 JDK11 不受影响） |
| Maven 3.9.9 | ✅ 已装 | `~/tools/maven-3.9.9`；全局镜像已配 `~/.m2/settings.xml`（阿里云，免代理直连） |
| MySQL 8 | ✅ 运行中 | `127.0.0.1:3306` |
| 数据库账号 | ✅ 已建 | 库 `hsr_ticketing`，账号 `hsr_app`（密码你保管） |

`backend/mvnw` 会自动优先使用 `~/tools` 里的 JDK21 和 Maven，其他机器上运行则自动下载。

## 2. 首次启动（一次性）

```bash
cd ~/HighSpeedRailTicketingSystem/backend
cp .env.example .env
# 编辑 .env：填 DB_PASSWORD（你给 hsr_app 设的密码）
#           JWT_SECRET 换成任意 ≥32 字符的随机串（可用 openssl rand -hex 32 生成）
set -a && . ./.env && set +a     # ⭐ 必须：Spring Boot 只读环境变量，不会自动读 .env 文件（ENV-02）
./mvnw spring-boot:run
```

⚠️ 两个拒启保护（故意设计，不是故障）：
- 忘了 `set -a && . ./.env && set +a` → 空密码连库，报 `Failed to execute database script`。
- `JWT_SECRET` 仍是默认值/模板值 → 直接拒绝启动并提示更换（防伪造 token）。

启动日志看到 `写入课程演示种子数据` 与 `Started HsrApplication` 即成功：
- 建表（`schema.sql`，幂等）→ 种子数据（orders 为空时才写）→ 定时任务开始巡检。
- 验证：浏览器或 curl 访问 `http://localhost:8080/api/health`，返回 `{"status":"ok","db":"8.0.46","orders":19}`。

**演示账号（密码均为 123456）**：
| 账号 | 角色 | 用途 |
|---|---|---|
| `passenger` / 123456 | 乘客 | 8 笔各状态订单 + 3 个常用乘车人 + 2 条候补 |
| `admin` / 123456 | 管理员 | 车次管理/订单/座位区间占用表/看板 |
| `other` / 123456 | 其他乘客 | 11 笔订单——管理端"分段复用"占用表证据 |

## 3. 日常启动 / 停止

```bash
# 启动（开发，Ctrl+C 停止）
cd ~/HighSpeedRailTicketingSystem/backend
set -a && . ./.env && set +a     # ⭐ 每次新开终端都要先导出（ENV-02）
./mvnw spring-boot:run

# 或：先打包再跑 jar（答辩推荐，启动快）
./mvnw -q package -DskipTests
set -a && . ./.env && set +a
~/tools/jdk-21/bin/java -jar target/hsr-backend-1.0.0.jar   # 系统若是 JDK11，必须用 ~/tools/jdk-21/bin/java

# 停止
Ctrl+C（或 kill 对应 java 进程）
```

## 4. 健康检查

```bash
curl http://localhost:8080/api/health
# 正常：{"status":"ok","db":"8.0.46","orders":19}
# degraded：数据库连不上 → 检查 .env 密码 / MySQL 是否运行
```

## 5. 重置演示数据（答辩前建议做一次）

```bash
# 1) 先停后端（Ctrl+C 或 kill java 进程），避免清库瞬间有写入
# 2) ⚠️ 车次三表必须一起清——SeedService 见 orders 为空就重插车次，
#    漏清会报 Duplicate entry 'G1' for key 'train.uk_no' 无限崩溃重启（缺陷 B）
mysql -u hsr_app -p hsr_ticketing <<'SQL'
SET FOREIGN_KEY_CHECKS=0;
TRUNCATE TABLE op_log; TRUNCATE TABLE seat_occupancy; TRUNCATE TABLE order_passenger;
TRUNCATE TABLE orders; TRUNCATE TABLE waitlist; TRUNCATE TABLE passenger; TRUNCATE TABLE `user`;
TRUNCATE TABLE train_price; TRUNCATE TABLE train_stop; TRUNCATE TABLE train;
SET FOREIGN_KEY_CHECKS=1;
SQL
# 3) 重启后端：SeedService 检测到 orders 为空，自动重播 3 账号 + 4 车次 + 19 订单
#    验证：curl http://localhost:8080/api/health → orders:19
```

## 6. 前端联调（后端跑起来之后）

前端 API 层把 mock 换成真实请求（前端交接单既定动作，页面代码零改动）：
1. 启动后端（见上）。
2. 前端 `src/api/index.js` 各方法改为 `fetch('http://localhost:8080/api/...')`，登录后存 token 并在请求头带 `Authorization: Bearer <token>`。
3. `cd frontend && npm run dev` → 打开 `http://localhost:5173`。
4. 冒烟顺序：登录(passenger/123456) → 查票 → 选座下单 → 支付 → 退票（看手续费分档）→ 候补 → 管理端占用表（分段复用证据）→ 看板。
   （该替换动作需你确认后由后端执行，见交付说明。）

## 7. 常见故障排查

| 症状 | 原因与处理 |
|---|---|
| 启动报 `Access denied for user 'hsr_app'` | `.env` 的 DB_PASSWORD 与你设的不一致；改完重启 |
| 启动报 `Failed to execute database script`（空密码连库） | 没导出 .env：先 `set -a && . ./.env && set +a` 再启动（ENV-02） |
| 启动报 `JWT_SECRET …拒绝启动` | .env 的 JWT_SECRET 仍是默认/模板值：`openssl rand -hex 32` 生成一串换上 |
| 启动报 `Communications link failure` | MySQL 没起：`sudo service mysql start` |
| 启动报 `Duplicate entry 'G1' for key 'train.uk_no'` | 重置时漏清车次表：按 §5 连 `train/train_stop/train_price` 一起清后重启 |
| 空库首次启动报 `Unknown column 'train_no'` | 用了旧版 schema.sql 建的库：更新到 v1.2 代码后重新建表（缺陷 A 已修） |
| 端口占用（8080） | 改 `.env` 的 `PORT`（如 8081），或杀掉旧进程 |
| 前端请求 401 AUTH | token 过期（24h）→ 重新登录 |
| 前端请求 CORS 失败 | 确认前端跑在 5173；其他端口需加进 `.env` 的 `CORS_ORIGINS` |
| 查票一直转圈 | `curl /api/health` 看后端是否活着；看后端控制台异常栈 |
| 想看 SQL 与锁 | `mysql -u hsr_app -p hsr_ticketing` 里 `SHOW PROCESSLIST;` 可看到 FOR UPDATE 等待 |

## 8. 日志与审计

- 应用日志输出到控制台（`logging.level.com.hsr=INFO`）。
- 业务审计在 `op_log` 表：登录、下单、支付、取消、退票、改签、超时、已乘车、候补全记录，订单详情页"操作记录"即读它。
- 查最近操作：`SELECT at, action, text FROM op_log ORDER BY at DESC LIMIT 20;`

## 9. 答辩演示脚本（照 ui-flow §9 走，后端真数据版）

1. **登录**：passenger/123456。
2. **查票**：北京→上海，明天，G1 各席别余票与票价（按区间算）。
3. **分段复用（A6）**：管理端占用表 G1+今天+二等座 → 05A 三个互不重叠区间（张三/李四/王五），05C 已退票灰线可再卖。
4. **下单选座**：座位图 hover 看 05A 的区间明细 → 选空位下单（30 分钟倒计时）→ 支付。
5. **退票分档（A7）**：对"已支付"订单退票 → 报价弹窗显示档位/手续费/距开车小时数 → 确认。
6. **候补（F7）**：登记候补 → 管理端或另一账号退同区间票 → 30 秒内 sweep 自动兑现 → 候补列表变"已兑现"带订单号。
7. **改签**：已支付订单 → 选新车次 → 差价多退少补 → 原区间灰线"已改签"。
8. **并发（A2/A3）**：两个浏览器窗口同时提交同一座位同区间 → 一成一败，败方收到 SEAT_CONFLICT 点名订单号；或跑并发脚本（测试岗产出）。
9. **看板**：管理员登录 → 今日销售额/上座率/热门线路。


## 10. 全国铁路数据导入（作业 1 第 3 题）

数据快照与来源说明见 `backend/data/national/SOURCE.md`（12306 官方站名表 + 全国车次详情）。
导入脚本已随仓库提供，会把数据写入 `rail_station`（3,423 行）、`national_train`（10,810 行）、
`national_train_stop`（103,274 行）；脚本自动读取 `backend/.env` 的数据库连接，无需手填密码：

```bash
# 在仓库根目录执行（依赖本机 mysql 客户端；无需 Python 第三方库）
python3 backend/scripts/import_national_data.py
```

输出末尾会打印三张表行数、覆盖城市数、车次类型分布与 G1 样例校验。脚本幂等，可重复执行；
**不会**动 `train/train_stop/train_price/orders/...` 等核心业务表。注意 §5 重置演示数据
只清空核心业务表，全国数据三张表不受影响、无需重新导入。

手工核对示例：

```sql
SELECT COUNT(*) FROM rail_station;          -- 3423
SELECT COUNT(*) FROM national_train;        -- 10810
SELECT COUNT(*) FROM national_train_stop;   -- 103274
SELECT code, start_station, start_time, end_station, end_time, stop_count
  FROM national_train WHERE primary_code='G1' LIMIT 1;
SELECT seq, station_name, arr_time, dep_time
  FROM national_train_stop
 WHERE train_id=(SELECT id FROM national_train WHERE primary_code='G1' ORDER BY id LIMIT 1)
 ORDER BY seq;
```

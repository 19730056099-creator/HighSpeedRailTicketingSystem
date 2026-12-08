# 高铁购票系统 · 部署交付说明书（DEPLOYMENT.md）

> 版本：**v1.0.0（生产）** ｜ 部署时间：2026-12-08 09:59 ｜ 部署人：运维部署工程师
> 测试依据：`test-report.md` v5（结论：通过）｜ 执行计划：`deployment-plan.md`
> **本文件是唯一权威运维文档**，`backend/RUNBOOK.md` 是本地开发版（其中 §5 重置步骤有缺陷，见 §12）

---

## 1. 访问地址与演示账号

| 项 | 值 |
|---|---|
| **访问地址** | **http://124.222.182.116** |
| 乘客账号 | `passenger` / `123456` |
| 管理员账号 | `admin` / `123456`（车次管理 / 订单 / 占用表 / 看板） |
| 对照账号 | `other` / `123456`（11 笔订单，管理端"分段复用"占用表的证据来源） |
| 后端接口 | `http://124.222.182.116/api/...`（同源，无 CORS） |

⚠️ 三个账号密码都是 `123456`，任何人知道地址就能登录管理端。**答辩结束建议立刻改密码**，命令见 §7。

---

## 2. 系统架构

```
浏览器 ──HTTP:80──► nginx (0.0.0.0:80)
                      ├── /            → /opt/hsr/web          （前端 dist，静态）
                      └── /api/        → 127.0.0.1:8080        （Spring Boot，仅本机监听）
                                          └── MySQL 8 (127.0.0.1:3306, 库 hsr_ticketing)
```

**只对外暴露 80 与 22 两个端口**（实测外网连 8080/3306 均被拒绝）。后端与数据库都不直接对外。

---

## 3. 服务器与环境

| 项 | 值 |
|---|---|
| 主机 | `124.222.182.116`（腾讯云 CVM，Ubuntu 24.04.4 LTS，主机名 `VM-0-15-ubuntu`） |
| 登录 | `ubuntu`（sudo 免密）；运维机公钥已加入其 `authorized_keys` |
| 规格 | 2 vCPU / 1.9 GiB 内存 / 50 GB 盘（用了约 6 GB） |
| 运行时 | OpenJDK **21.0.13.1**（`/usr/bin/java`） |
| 数据库 | MySQL **8.0.46**（`127.0.0.1:3306`，账号 `hsr_app`，库 `hsr_ticketing`） |
| Web | nginx **1.24.0** |
| 交换区 | `/swapfile` 1 GB（另有云厂商自带 `/swap.img` 1.9 GB） |
| 系统用户 | `hsr`（无登录 shell，跑后端进程） |

**内存分配**（1.9 GB 机器的关键参数，不要随意改大）

| 组件 | 参数 | 位置 |
|---|---|---|
| JVM | `-Xmx384m -XX:MaxMetaspaceSize=128m -Xss512k -XX:+UseSerialGC` | systemd 单元 |
| MySQL | `innodb_buffer_pool_size=128M`、`performance_schema=OFF`、`max_connections=50` | `/etc/mysql/mysql.conf.d/zz-hsr.cnf` |

实测稳态：内存占用约 720 MB，可用约 1.2 GB。

---

## 4. 部署清单（文件都在服务器上）

| 路径 | 说明 |
|---|---|
| `/opt/hsr/backend/hsr-backend-1.0.0.jar` | 后端程序（**sha256 = 90d68fcd…d134**，与测试通过的那一版字节一致） |
| `/opt/hsr/backend/.env` | 运行配置（600，`hsr` 所有）：库密码 `test123456`、JWT 密钥（64 位随机，服务器现场生成，未外传） |
| `/opt/hsr/backend/.my.cnf` | 备份脚本用的 MySQL 客户端凭据（600） |
| `/opt/hsr/web/` | 前端静态文件（`www-data` 所有，280 KB） |
| `/opt/hsr/backups/` | 数据库备份（700） |
| `/opt/hsr/backup.sh` | 备份脚本（750） |
| `/opt/hsr/logs/` | 预留日志目录（当前后端日志走 journald） |
| `/etc/systemd/system/hsr-backend.service` | 后端服务单元（开机自启 + 崩溃重启 + 60 秒内最多 5 次防风暴） |
| `/etc/nginx/sites-available/hsr` | 站点配置（`sites-enabled/hsr` 已链接） |
| `/etc/nginx/default-site.bak` | 原 nginx 默认站点（**改名备份，未删除**） |
| `/etc/cron.d/hsr-backup` | 每日 03:00 备份 |

**本次未改动服务器上任何原有文件**（唯一的 `sites-enabled/default` 是改名移出，可随时还原）。

---

## 5. 启动 / 停止 / 重启

```bash
# 查看状态
sudo systemctl status hsr-backend nginx mysql

# 停止 / 启动 / 重启后端
sudo systemctl stop hsr-backend
sudo systemctl start hsr-backend
sudo systemctl restart hsr-backend

# 停止 / 启动 nginx
sudo systemctl stop nginx
sudo systemctl start nginx

# 整机重启（服务会全部自动起来，实测 55 秒内公网恢复）
sudo reboot
```

三个服务均为 `enabled`（开机自启）。整机开机顺序：`mysql` → `hsr-backend`（单元里 `Requires=mysql.service`）→ `nginx`。

---

## 6. 健康检查

```bash
# ① 本机应用与数据库（最准确）
curl -s http://127.0.0.1:8080/api/health
# 正常：{"status":"ok","db":"8.0.46-0ubuntu0.24.04.6","orders":19}
# degraded：库连不上 → 查 §14

# ② 公网经 nginx（用户视角）
curl -s http://124.222.182.116/api/health
curl -s -o /dev/null -w '%{http_code}\n' http://124.222.182.116/     # 期望 200

# ③ 端口暴露面核对（应只有 80 与 22 对外）
sudo ss -lntp | grep -E ':(80|8080|3306) '
```

**业务快速自检**（1 分钟，不造脏数据也能看）：
登录 `passenger/123456` → 查北京→上海 → 看 G1 余票与区间票价 → 管理端 `admin/123456` → 座位区间占用表（应看到 G1 三车 05A 被张\*/李\*/王\* 三段买走、05C 已退票灰线）。

完整自动冒烟脚本：`deploy-artifacts/ops-smoke.mjs`（17 项，含下单→支付→退票→释放、403/401、20 并发）

```bash
node deploy-artifacts/ops-smoke.mjs
```

---

## 7. 日志

| 看什么 | 命令 |
|---|---|
| 后端实时日志 | `sudo journalctl -u hsr-backend -f` |
| 后端今天 | `sudo journalctl -u hsr-backend --since today` |
| 只看错误 | `sudo journalctl -u hsr-backend -p err --since today` |
| nginx 访问 | `sudo tail -f /var/log/nginx/hsr-access.log` |
| nginx 错误 | `sudo tail -f /var/log/nginx/hsr-error.log` |
| 慢 SQL（>2s） | `sudo tail -f /var/log/mysql/slow.log` |
| 业务审计 | `mysql -u hsr_app -p hsr_ticketing -e "SELECT at,action,text FROM op_log ORDER BY at DESC LIMIT 20"` |

日志里**没有**明文密码：登录只记动作，密码是 BCrypt 哈希入库（`$2a$10$` 开头）。

**修改演示账号密码**（答辩后收紧用）：

```bash
# 1) 生成 BCrypt 哈希（10 轮，与后端一致）
python3 -c "import bcrypt;print(bcrypt.hashpw(b'换成你的新密码', bcrypt.gensalt(10)).decode())"
# 2) 写回数据库（把 <哈希> 换成上一步输出）
mysql -u hsr_app -p hsr_ticketing -e "UPDATE \`user\` SET pwd_hash='<哈希>' WHERE username='admin';"
```

---

## 8. 备份与恢复

**自动备份**：每天 03:00 由 `/etc/cron.d/hsr-backup` 调用 `/opt/hsr/backup.sh`，输出 `/opt/hsr/backups/hsr-<日期>_<时刻>.sql.gz`（640，`hsr` 所有）。
**不自动删除历史备份**（避免误删），攒多了手工按明确文件名删：`sudo rm -f /opt/hsr/backups/hsr-2026-12-09_0300.sql.gz`。

**当前已有备份**

| 文件 | 内容 |
|---|---|
| `hsr-baseline-2026-12-08_final.sql.gz` | **上线基线**：干净 19 笔种子单（首选恢复点） |
| `hsr-baseline-2026-12-08.sql.gz` | 首次播种后的基线（内容等价） |
| `hsr-2026-12-08_1002.sql.gz` | 备份脚本试跑产物 |

**手工备份一次**

```bash
sudo -u hsr /opt/hsr/backup.sh
```

**恢复（会把库覆盖成备份时的状态，先停后端）**

```bash
sudo systemctl stop hsr-backend
sudo -u hsr sh -c "gunzip -c /opt/hsr/backups/hsr-baseline-2026-12-08_final.sql.gz | mysql --defaults-extra-file=/opt/hsr/backend/.my.cnf hsr_ticketing"
sudo systemctl start hsr-backend
curl -s http://127.0.0.1:8080/api/health
```

---

## 9. 更新发布

### 9.1 只更新前端（最常见，10 秒）

```bash
# 本地
cd frontend && npm run build
tar czf /tmp/hsr-web.tar.gz -C dist .
scp /tmp/hsr-web.tar.gz ubuntu@124.222.182.116:/tmp/

# 服务器（新目录准备好再整体切换，避免半更新的空白页）
sudo mkdir -p /tmp/web_new && sudo tar xzf /tmp/hsr-web.tar.gz -C /tmp/web_new
sudo cp -a /opt/hsr/web /opt/hsr/web.prev          # 留上一版
sudo rsync -a --delete /tmp/web_new/ /opt/hsr/web/ # 只同步 /opt/hsr/web，不碰其他目录
sudo chown -R www-data:www-data /opt/hsr/web
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1/
```

### 9.2 只更新后端（约 30 秒停机）

```bash
# 本地：mvn -q package -DskipTests
scp backend/target/hsr-backend-1.0.0.jar ubuntu@124.222.182.116:/tmp/

# 服务器
sudo cp /opt/hsr/backend/hsr-backend-1.0.0.jar /opt/hsr/backend/hsr-backend-1.0.0.jar.prev
sudo install -o hsr -g hsr -m 640 /tmp/hsr-backend-1.0.0.jar /opt/hsr/backend/hsr-backend-1.0.0.jar
sudo systemctl restart hsr-backend
curl -s http://127.0.0.1:8080/api/health     # 必须 ok 且 orders 正常
sudo journalctl -u hsr-backend -n 30 --no-pager
```

> 版本号变了要同步改 `ExecStart` 里的 jar 文件名：`sudo systemctl edit --full hsr-backend`。

---

## 10. 回退

| 场景 | 动作 | 停机 |
|---|---|---|
| 后端新版本有问题 | `sudo cp .jar.prev .jar && sudo systemctl restart hsr-backend` | ~30 s |
| 前端新版本有问题 | `sudo rsync -a --delete /opt/hsr/web.prev/ /opt/hsr/web/` | 0 s |
| 数据被改坏 | 按 §8 恢复基线备份 | ~1 min |
| 整站下线（保留文件） | `sudo systemctl disable --now hsr-backend nginx` | ~20 s |

---

## 11. 重置演示数据（**正确版，勿用 RUNBOOK §5**）

RUNBOOK §5 只清业务表不清车次表，重启会因为 `G1` 唯一键冲突**起不来**（实测崩溃循环，见 §12）。正确步骤：

```bash
sudo systemctl stop hsr-backend
mysql -u hsr_app -p hsr_ticketing hsr_ticketing <<'SQL'
SET FOREIGN_KEY_CHECKS=0;
TRUNCATE TABLE op_log; TRUNCATE TABLE seat_occupancy; TRUNCATE TABLE order_passenger;
TRUNCATE TABLE orders; TRUNCATE TABLE waitlist; TRUNCATE TABLE passenger; TRUNCATE TABLE `user`;
TRUNCATE TABLE train_price; TRUNCATE TABLE train_stop; TRUNCATE TABLE train;   -- ← 这三张表不能漏
SET FOREIGN_KEY_CHECKS=1;
SQL
sudo systemctl start hsr-backend
# 约 10 秒后自动播种：3 账号 + 4 车次 + 19 订单 + 19 占用 + 2 候补
curl -s http://127.0.0.1:8080/api/health      # 期望 orders:19
```

**演示前提醒（来自测试报告）**：退票分档演示请挑"明天/后天"的车票——今天的车多数已发车，按 Q1 规则**开车后不可退**，会全部落到 20% 档并被拒。

---

## 12. 本次部署发现的两个真缺陷（需回 `@后端` / `@测试` 处理）

### 🔴 缺陷 A：`schema.sql` 缺 `orders.train_no` 列 → 空库首次启动必崩

- **现象**：全新数据库按 `backend/src/main/resources/schema.sql` 建表后启动，播种阶段报 `Unknown column 'train_no' in 'field list'`，应用启动失败、systemd 反复重启。
- **原因**：历次修 bug 时用 `ALTER` 手工给本地库加了列，`schema.sql` 没同步。测试全程跑在有数据的旧库上，所以 36/36 单测 + 81 条接口都能过——**只有干净的库才会暴露**。
- **取证**：把"测试过的本地库结构"和"schema.sql 新建的库"逐表逐列比对，**10 张表全在，差额只有 1 列**：`orders.train_no varchar(8) NOT NULL`。
- **本次处置**：不改代码（jar 保持与测试版本字节一致），在服务器上执行等价的补齐：
  ```sql
  ALTER TABLE orders ADD COLUMN train_no VARCHAR(8) NOT NULL AFTER train_id;
  ALTER TABLE orders ADD INDEX idx_trainno_date (train_no, travel_date);
  ```
  已用 information_schema 逐列复核，服务器库结构与测试库**完全一致**。
- **建议修复**（一行）：`schema.sql` 的 `orders` 表在 `train_id` 之后补上
  `` `train_no` VARCHAR(8) NOT NULL COMMENT '冗余车次号（改签会更新）', ``
  并请 `@测试` 补一条"空库冷启动"用例（drop 新建库 → 启动 → 下单成功）。

### 🟠 缺陷 B：RUNBOOK §5 的重置流程会导致启动崩溃循环

- **现象**：按 RUNBOOK §5 只清业务表 → 重启 → `Duplicate entry 'G1' for key 'train.uk_no'` → 应用循环重启。
- **原因**：`SeedService` 在 `orders` 为空时无条件插入车次，而车次表没被清空。
- **本次处置**：改用 §11 的正确步骤（连 `train/train_stop/train_price` 一起清）；并已在 `DEPLOYMENT.md` 固化。
- **建议修复**：`@后端` 把种子里的车次插入改成幂等（先判存在），或 RUNBOOK §5 补上三张车次表；`@测试` 用"按 RUNBOOK 走一遍"来验收这块。

### 🟡 另外记录（不阻塞）

- 用户指定 `DB_PASSWORD=test123456`（按要求使用）；`JWT_SECRET` 仍为服务器现场生成的 64 位随机串——弱密钥会让登录令牌可被离线伪造，此项未让步。
- `frontend npm run check:smoke` 有**时间依赖**：退票用例退的是"今天 G1 08:00"的种子单，08:00 之后跑必失败（Q1 规则正确拒绝）。`check:rules`、`build` 不受影响。建议改成"明天"的车。
- BUG-09（主按钮口径）仍待 `@UI` 拍板，属视觉问题，本次不擅自动。

---

## 13. 已知限制与风险

| 风险 | 影响 | 现状与对策 |
|---|---|---|
| **无 HTTPS（纯 HTTP）** | 登录密码、令牌明文传输，可被同网络嗅探 | 答辩演示可接受。要加 HTTPS：买域名解析到本机 + `sudo apt install certbot python3-certbot-nginx && sudo certbot --nginx -d 你的域名`，nginx 配置会自动改成 443 并跳转 |
| 演示密码 `123456` 公网可登 | 任何人可进管理端改车次/看全量订单 | 默认保留（答辩需要）；改密码命令见 §7 |
| 1.9 GB 内存 | 高并发或多实例会吃紧 | 已限 JVM 384 MB + MySQL 128 MB 缓冲 + 1 GB swap；演示够用 |
| 单机单实例 | 机器挂了服务即不可用 | 课程项目不做高可用，靠每日备份 + §8 恢复 |
| 定时备份不自动清理 | 磁盘长期缓慢增长 | 每天约 5 KB；按 §8 手工删明确文件名 |
| 无 HTTPS 证书/无 WAF | 无法防 CC 攻击 | 演示期可接受；异常时 `sudo systemctl stop nginx` 即阻断 |

---

## 14. 常见故障速查

| 症状 | 原因与处理 |
|---|---|
| 首页打不开（连接超时） | 服务器或 nginx 挂了：`sudo systemctl status nginx` → `sudo systemctl start nginx` |
| 首页 502 / 页面空白但能打开 | 后端没起来：`sudo systemctl status hsr-backend`、`journalctl -u hsr-backend -n 50` |
| 接口 500 | 看后端日志尾部；多数是数据库连接或锁冲突 |
| 启动报 `Access denied for user 'hsr_app'` | `.env` 的 `DB_PASSWORD` 与 MySQL 账号密码不一致 |
| 启动报 `JWT_SECRET …拒绝启动` | `.env` 的密钥被改成了默认/模板值，换回 64 位随机串 |
| 启动报 `Duplicate entry 'G1'` | 用了 RUNBOOK §5 的错误重置流程 → 按 §11 做 |
| 启动报 `Unknown column 'train_no'` | 在全新库上用了旧 `schema.sql` → 见 §12 缺陷 A 的补列语句 |
| 服务反复重启后进入 failed | `sudo systemctl reset-failed hsr-backend` 再 start（60 秒 5 次的上限保护） |
| 前端一片空白、控制台 404 `/api` | nginx 站点配置丢了：`sudo nginx -t`、检查 `sites-enabled/hsr` 链接 |
| 登录后立刻被踢回登录页 | JWT 24 小时过期，重新登录即可 |
| 内存告急、响应变慢 | `free -m`、`sudo journalctl -u hsr-backend --since "10 min ago" \| grep -i oom` |

---

## 15. 上线验收记录（2026-12-08 实测）

| # | 验收项 | 结果 | 证据 |
|---|---|---|---|
| 1 | 公网首页 | ✅ HTTP 200，标题「高铁购票系统」，真实浏览器 0 JS 报错、0 失败请求 | `deploy-artifacts/ops-01..04-*.png` |
| 2 | 接口连通 | ✅ `{"status":"ok","db":"8.0.46…","orders":19}` | curl |
| 3 | 登录与越权 | ✅ passenger/admin 均能登录；乘客访问管理端 403、无令牌 401 | ops-smoke 17/17 |
| 4 | 主流程 | ✅ 查票→座位图→下单→支付→退票报价→退票释放 全通（公网真实链路） | ops-smoke |
| 5 | 防超卖 | ✅ 下单后同座位区间立即锁；重复提交返回 `SEAT_CONFLICT` | ops-smoke / 测试报告 A2 |
| 6 | 开机自启 | ✅ `reboot` 后 **55 秒**公网恢复，三服务自动 active | uptime 与 health 实测 |
| 7 | 日志可查 | ✅ journald / nginx / 慢查询日志均可用；日志无明文密码 | 抽样检查 |
| 8 | 暴露面 | ✅ 外网仅 80、22 可达；8080/3306 全部拒绝 | 端口探测 |
| 9 | 性能 | ✅ 20 并发查票 214 ms（公网）；单次查票 55–100 ms | ops-smoke |
| 10 | 数据一致性 | ✅ 19 订单（已支付14/已退票2/已乘车1/已取消1/待支付1）、4 车次、19 占用、2 候补；种子单开车时间与时刻表一致（BUG-17 回归） | 库内查询 |
| 11 | 备份可用 | ✅ 基线快照 + 每日 03:00 定时任务，脚本试跑成功 | `/opt/hsr/backups/` |

**结论：系统已上线并可用。** 待 `@产品经理` 按 `design/PRD.md` 的业务目标做最终验收。

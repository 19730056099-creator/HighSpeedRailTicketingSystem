# 高铁购票系统 · 部署交付说明书（DEPLOYMENT.md）

> 版本：**v1.0.1（生产）** ｜ 首次上线：2026-12-08 09:59 ｜ **本次更新发布：2026-12-08 16:23–16:28（停机累计 16 秒）**
> 测试依据：`test-report.md` **v9**（BUG-22 关闭，单测 50/50、冷启动 28/28、接口 79/81 零 500）｜ 执行计划：`deployment-plan.md` §十五
> 本次带上线的修复：**BUG-20（看板上座率恒 0.0%）/ BUG-18（null→500）/ BUG-19（404·405）/ OBS-06（候补文案分档）/ BUG-22（第 19、20 次登记候补必现 500）/ 缺陷 A（schema.sql 缺列）**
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
| 登录 | `ubuntu`（sudo 免密）；运维机公钥已加入其 `authorized_keys`（**仅 1 把**，指纹 `SHA256:SVj5AyDBqn+40P9KvRjfog8ecNWLFmbkhAn9jLcN1tk` = 运维机 `id_rsa.pub`） |
| SSH 主机密钥 | **2026-12-08 16:11 发现与本机 `known_hosts` 记录不一致**，已经学员在腾讯云控制台 VNC（带外通道）核对 ED25519 指纹 `SHA256:lJ4D9r6NIhqfCDoStl+TDHkZThjpytzna5slbTKvRpk` 后重新收录。原因：系统盘 09:45 装机/重置时 cloud-init 重新生成主机密钥（详见 `deployment-plan.md` §15.8） |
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
| `/opt/hsr/backend/hsr-backend-1.0.0.jar` | 后端程序 **v1.0.1**（**sha256 = `cc78430f…1a34`**，与 `test-report.md` v9 被测那一版字节一致；jar 文件名沿用 1.0.0，版本号只在本文件记） |
| `/opt/hsr/backend/hsr-backend-1.0.0.jar.v1.0.0.bak-1623` | **回退点**：v1.0.0 旧包（sha256 `90d68fcd…d134`，改名保留，未删除） |
| `/opt/hsr/backend/hsr-backend-1.0.0.jar.prev` | 同上内容的 `.prev` 别名（`DEPLOYMENT.md` §10 一条命令回退用） |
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
| `hsr-baseline-2026-12-08_v1.0.1.sql.gz` | **当前基线（推荐恢复点）**：v1.0.1 上线并重置后的干净 19 单 + 候补 `HB0001`/`HB0002`（= 16:26 快照） |
| `hsr-2026-12-08_1623.sql.gz` | **本次发布前的快照**（旧 jar + 旧两位候补号 `HB21`/`HB22`），万一要连数据一起回退用它 |
| `hsr-baseline-2026-12-08_final.sql.gz` | v1.0.0 上线基线：干净 19 笔种子单 |
| `hsr-baseline-2026-12-08.sql.gz` / `hsr-2026-12-08_1002.sql.gz` / `hsr-2026-12-08_0959.sql.gz` | 首次上线当天的基线与试跑产物（内容等价，留档） |

**手工备份一次**

```bash
sudo -u hsr /opt/hsr/backup.sh
```

**恢复（会把库覆盖成备份时的状态，先停后端）**

```bash
sudo systemctl stop hsr-backend
sudo -u hsr sh -c "gunzip -c /opt/hsr/backups/hsr-baseline-2026-12-08_v1.0.1.sql.gz | mysql --defaults-extra-file=/opt/hsr/backend/.my.cnf hsr_ticketing"
sudo systemctl start hsr-backend
curl -s http://127.0.0.1:8080/api/health
```

> 注意：`hsr-2026-12-08_1623.sql.gz` 是 **v1.0.0 时代**的库（候补号仍是 `HB21`/`HB22`）；若只想回到“旧 jar + 旧数据”整套状态，先按 §10 换回旧 jar，再恢复该快照。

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

### 9.2 只更新后端（约 30 秒停机，**16:23 实测 7 秒**）

```bash
# 本地：./mvnw -q package -DskipTests，先记下指纹
sha256sum backend/target/hsr-backend-1.0.0.jar

scp backend/target/hsr-backend-1.0.0.jar ubuntu@124.222.182.116:/tmp/hsr-backend-1.0.0.new.jar

# 服务器（每步都留证据，指纹不一致就停手）
sha256sum /tmp/hsr-backend-1.0.0.new.jar                     # 必须 = 本地值
TS=$(date +%H%M%S)
sudo cp -a /opt/hsr/backend/hsr-backend-1.0.0.jar /opt/hsr/backend/hsr-backend-1.0.0.jar.v1.0.0.bak-$TS
sudo cp -a /opt/hsr/backend/hsr-backend-1.0.0.jar /opt/hsr/backend/hsr-backend-1.0.0.jar.prev
sudo -u hsr /opt/hsr/backup.sh                                # 换包前先备份数据库
sudo install -o hsr -g hsr -m 640 /tmp/hsr-backend-1.0.0.new.jar /opt/hsr/backend/hsr-backend-1.0.0.jar
sudo systemctl restart hsr-backend
curl -s http://127.0.0.1:8080/api/health     # 必须 ok 且 orders 正常
sudo journalctl -u hsr-backend -n 30 --no-pager
```

> 换包后若要干净演示态，按 §11 重置一次（新 jar 播种的候补号是四位规则 `HB0001`/`HB0002`）。
> ⚠ **发布前先比对 jar 指纹**：12-08 上午上线的是 v1.0.0，v7/v8/v9 三轮修复直到 16:23 才上线——**本地测好了不等于线上好了**。

> 版本号变了要同步改 `ExecStart` 里的 jar 文件名：`sudo systemctl edit --full hsr-backend`。

---

## 10. 回退

| 场景 | 动作 | 停机 |
|---|---|---|
| 后端新版本有问题 | `sudo cp /opt/hsr/backend/hsr-backend-1.0.0.jar.v1.0.0.bak-1623 /opt/hsr/backend/hsr-backend-1.0.0.jar && sudo systemctl restart hsr-backend`（或 `.jar.prev`，两份同一指纹 `90d68fcd…`） | ~10 s |
| 后端新版本有问题 **并且要连数据一起回退** | 先换回旧 jar，再按 §8 恢复 `hsr-2026-12-08_1623.sql.gz` | ~1.5 min |
| 前端新版本有问题 | `sudo rsync -a --delete /opt/hsr/web.prev/ /opt/hsr/web/` | 0 s |
| 数据被改坏 | 按 §8 恢复 `hsr-baseline-2026-12-08_v1.0.1.sql.gz` | ~1 min |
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

## 12. 本次部署发现的两个真缺陷（**均已在 v1.0.1 关闭**）

### ✅ 缺陷 A：`schema.sql` 缺 `orders.train_no` 列 → 空库首次启动必崩（**已修**）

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
- **v1.0.1 现状**：`backend/src/main/resources/schema.sql`（12-08 10:34）已补列与 `idx_trainno_date` 索引；**PUB-02 已逐列比对关闭**：新 jar 内 `schema.sql` = **84 列 / 17 个二级索引**，生产库 **84 列 / 17 索引，同名同列**，本次升级 **不需要任何 DDL**（证据：`test-artifacts/ops-v2/prod-columns.txt`、`prod-indexes.txt`）。
- 🟡 顺带发现（不阻塞，主责 `@后端`/`@测试`）：**本地开发库** `orders.train_no` **没有** `idx_trainno_date` 索引（生产有）——本地库是历史 ALTER 攒出来的，不是当前 `schema.sql` 建的；按 `backend/RUNBOOK.md` §5 重置一次即会带上新索引。

### ✅ 缺陷 B：RUNBOOK §5 的重置流程会导致启动崩溃循环（**已修**）

- **现象**：按 RUNBOOK §5 只清业务表 → 重启 → `Duplicate entry 'G1' for key 'train.uk_no'` → 应用循环重启。
- **原因**：`SeedService` 在 `orders` 为空时无条件插入车次，而车次表没被清空。
- **本次处置**：改用 §11 的正确步骤（连 `train/train_stop/train_price` 一起清）；并已在 `DEPLOYMENT.md` 固化。
- **建议修复**：`@后端` 把种子里的车次插入改成幂等（先判存在），或 RUNBOOK §5 补上三张车次表；`@测试` 用"按 RUNBOOK 走一遍"来验收这块。
- **v1.0.1 现状**：`backend/RUNBOOK.md` 升 v1.2，§5 已包上 `train` / `train_stop` / `train_price` 三表；`@测试` v9 已在临时库**逐字执行 RUNBOOK §5 的 bash 块**验证通过（清完 10 表 → 重启 → 自动重播 19 单 + `HB0001`/`HB0002`，不崩溃循环）。本文件 §11 与它现在口径一致。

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
| **sshd 开着密码认证** | 16:15 盘点：自 09:59 开机以来 `/var/log/auth.log` 有 **220 次密码爆破失败**（源 IP 分散），非本机成功登录 **0 次** | 未被入侵。要收緊：`sudo sed -i 's/^PasswordAuthentication.*/PasswordAuthentication no/' /etc/ssh/sshd_config.d/60-cloudimg-settings.conf && sudo systemctl restart ssh`（**改前先确认自己的公钥已在 `authorized_keys`，否则会被锁在外面**）；或装 fail2ban。属服务器加固，需单独授权 |
| 演示库重置会清掉线上全部数据 | 误操作不可逆 | 先 `sudo -u hsr /opt/hsr/backup.sh` 再按 §11 做；当前恢复点见 §8 |
| jar 文件名仍是 `1.0.0` | 容易误判线上版本 | 本次学员已同意沿用；**认版本靠 sha256**（v1.0.1 = `cc78430f…1a34`）；下次大改建议真升版本号 |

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

---

## 16. v1.0.1 二次发布记录（2026-12-08 16:23–16:28）

### 16.1 时间线（证据全部落盘在 `test-artifacts/ops-v2/`）

| 时间 | 动作 | 结果 | 证据 |
|---|---|---|---|
| 16:11–16:20 | SSH 主机密钥带外核对 + 只读盘点 + PUB-02 逐列比对 | 放行；服务器无人换包、无异常；**库结构 84 列 / 17 索引与 schema.sql 一致** | `S1-backup-before.txt` 前的盘点记录、`prod-columns.txt`、`prod-indexes.txt`（结论见 `deployment-plan.md` §15.8） |
| 16:23:28 | **发布前备份** | `hsr-2026-12-08_1623.sql.gz`（5296 B） | `S1-backup-before.txt` |
| 16:23:33 | 上传新 jar + 指纹校验 | `cc78430f…1a34` = 本地被测包 **字节一致** | `S2-upload.txt` |
| 16:23:43 | 旧 jar 改名保留 → 装入 → `restart` | **停机 7 秒**，`health ok / orders 19`，启动日志 0 ERROR | `S3-5-swap.txt` |
| 16:24:09 | 第一次重置（§11 流程，含车次三表） | **再停 8 秒**；自动重播 3 账号 + 4 车次 + 19 单 + 候补 **`HB0001`/`HB0002`** | `S6-reset.txt` |
| 16:24–16:26 | **6 项定点复验**（公网真实实例） | **16/16 通过**（2 项初判 FAIL 系脚本取错字段名，改判通过并当场取消候补） | `S7-verify.txt` + 取消响应 `HB0003 → 已作废` |
| 16:25:46 | 公网全链路冒烟 `ops-smoke.mjs` | **17 通过 / 0 失败**（含下单→支付→退票→释放、403/401、20 并发 157 ms） | `S8-smoke.txt` |
| 16:26:08 | 冒烟后**再重置**回干净 19 单 + 最终基线备份 | **再停 9 秒**；`hsr-baseline-2026-12-08_v1.0.1.sql.gz` | `S82-final-reset.txt` |
| 16:27–16:28 | 真实浏览器（Chromium）验收 | **0 JS 报错、0 失败请求、0 个 5xx**；截图 5 张 `deploy-artifacts/ops-v2-*.png` | `S9-browser-ui.txt` |
| 16:28:27 | 外网端口探测（从运维机，非服务器本机） | 80 / 22 可连；**8080 / 3306 拒绝** | `S10-ports.txt` |

### 16.2 五个修复是否真的上线（**逐项实测，不再看本地**）

| 修复 | 公网实测结果 | 判定 |
|---|---|---|
| **OBS-06** 候补文案分档 | 空/缺站名 → 400「请填写出发站和到达站。」；火星站 → 「暂时只支持…」；上海→北京 → 「出发站必须在到达站之前」 | ✅ 已上线（发布前实测是旧文案） |
| **BUG-18** null/缺字段 | 不传 `cls` → 400「请选择席别。」；显式 `null` → 400；`cls=无座` → 400「席别不合法：无座」；**零 500、零 INTERNAL** | ✅ 已上线 |
| **BUG-19** 路由/方法 | `GET /api/never-registered` → **404**；`DELETE /api/auth/login` → **405**；`POST /api/orders/mine` → **405**（无令牌时先 401，鉴权先于路由，属预期） | ✅ 已上线 |
| **BUG-20** 看板上座率 | `今日平均上座率 = 6.8%`，副文案「G1 最高 16%」，与热力图今日列 `[16,2,2]` 同口径（均值 6.67%）；**不再是恒 0.0%** | ✅ 已上线（页面截图 `ops-v2-05-dashboard.png`） |
| **BUG-22** 候补发号 | 重置后种子号 = **`HB0001` / `HB0002`**（库里非 6 位号 **0 条**）；新登记 → **`HB0003`** → 当场取消 → `已作废`；本人候补列表 200 | ✅ 已上线（页面截图 `ops-v2-03-waitlist.png`） |
| **缺陷 A** `schema.sql` | PUB-02：生产库与 jar 内 `schema.sql` 84 列 / 17 索引逐条一致 | ✅ 已修 + 结构对齐 |

### 16.3 与计划的偏差

**无偏差**——§15.3 的 9 步全部按序完成，停机合计 **24 秒**（7 + 8 + 9，比预估的 55 秒好），一个文件都没删。

### 16.4 当前线上状态（16:28 复核）

| 项 | 值 |
|---|---|
| 访问地址 | http://124.222.182.116 （首页 200 / `/api/health` `{"status":"ok","db":"8.0.46-0ubuntu0.24.04.6","orders":19}`） |
| 后端 | jar `cc78430f…1a34`（v1.0.1），`hsr-backend` / `nginx` / `mysql` 全 **active + enabled**，自 16:23 起 **ERROR/Exception 0 条** |
| 数据 | **干净演示态**：19 单（已支付 14 / 已退票 2 / 已乘车 1 / 已取消 1 / 待支付 1）、4 车次 G1·G9·D3·G2、占用 19、乘车人 3、候补 `HB0001`(排队中)/`HB0002`(已作废)、op_log 42 |
| 资源 | 内存用 745 / 1967 MB，磁盘 16%，对外仅 22 与 80 |
| 回退 | 旧 jar 两份保留（`90d68fcd…`）+ 发布前快照 `hsr-2026-12-08_1623.sql.gz`，见 §10 |

### 16.5 交回其他岗位

1. 👉 **`@测试`**：做一轮**公网冒烟复测**（约 15 分钟、只读为主）。本轮运维已跑过的 16 项定点复验与 17 项 smoke 直接取 `test-artifacts/ops-v2/` 即可，**建议补的是 v9 的 A2/A3 并发与候补 FIFO 在公网的复现**。
2. 👉 **`@产品经理`**：v9 提的 **OBS-07（「当前排在第 N 位」口径）** 仍待你拍板；`design/业务验收报告.md:141` 的旧种子号 `HB21` 建议补注「BUG-22 后为 `HB0001`」。
3. **学员本人**：① `backend/` `frontend/` `test-*` 至今全部 untracked，答辩前建议提交 git；② 答辩结束立刻按 §7 改演示密码；③ 本地演示库（145 单）与 `OBS-09`（前端 mock 仍是 `HB21/HB22`）按需处理；④ §13 的 sshd 加固需另行授权。

**结论：v1.0.1 已上线，公网为带全部修复的干净演示态，系统可用。** 待 `@产品经理` 按 `design/PRD.md` 的业务目标做最终验收。

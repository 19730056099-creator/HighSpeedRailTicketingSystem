# 高铁购票系统 · 部署上线计划（deployment-plan.md）

> 版本：v1（待确认） ｜ 岗位：运维部署工程师 ｜ 日期：2026-12-08
> 依据：`test-report.md` v5（结论：**通过**）、`backend/RUNBOOK.md` v1.1、`backend/.env.example`、`backend/API_Spec.md`
> 状态：**等待学员确认「确认部署」后才执行**（下文所有命令均为计划，未执行）

---

## 一、部署目标与结论前置

| 项 | 内容 |
|---|---|
| 目标 | 把已通过测试的系统部署到腾讯云服务器，公网可访问 |
| 访问地址 | **http://124.222.182.116**（IP 直连，不配域名，不配 HTTPS —— 学员 2026-12-08 选定方案 A） |
| 前置条件核查 | ✅ 测试报告 v5 通过（A1–A8 全绿，36/36 单测，100 并发，真后端 E2E 17/17） |
| 前置条件核查 | ✅ 后端 jar 与源码一致（`target/hsr-backend-1.0.0.jar`，12-08 00:16，无源码晚于 jar） |
| 前置条件核查 | ✅ 服务器公网 80/443/8080 从外网可达（连接被拒 = 安全组已放行，不需改腾讯云控制台） |
| 前置条件核查 | ⚠️ 服务器全新（无 Java/MySQL/nginx/Node），需从零安装 |
| 前置条件核查 | ⚠️ 需改前端 1 处接口基址（见 §六 变更清单） |

## 二、服务器现状（2026-12-08 只读盘点，未做任何改动）

| 项 | 实测值 |
|---|---|
| 地址/账号 | `ubuntu@124.222.182.116`（Ubuntu 24.04.4 LTS，主机名 `VM-0-15-ubuntu`） |
| 权限 | `ubuntu` 在 sudo 组且 **sudo 免密** |
| 规格 | 2 vCPU / **1.9 GiB 内存** / 50 GB 盘（可用 42 GB） |
| 已装软件 | 仅 sshd；`/opt` 为空、`/var/www` 不存在 → 不会与既有业务冲突 |
| 监听端口 | 仅 22 |
| 公网入方向 | 80 / 443 / 8080 均在安全组放行（实测 TCP 握手可到达） |

## 三、目标架构

```
浏览器  ──HTTP:80──►  nginx (0.0.0.0:80, 仅此一处对外)
                        ├── /            → 静态文件 /opt/hsr/web        （前端 dist）
                        └── /api/        → 反向代理 127.0.0.1:8080      （后端 Spring Boot）
                                            └── MySQL 8 (127.0.0.1:3306, 库 hsr_ticketing)
```

**为什么这样搭**

1. **只暴露 80 端口**：后端 8080 绑到 `127.0.0.1`，外网只能通过 nginx 访问，数据库不对外。
2. **同源不再有 CORS**：前端调 `/api`（同域），跨域问题从根上消失，也不用把 IP 写进 CORS 白名单。
3. **静态与接口分离**：前端改版只换 dist 目录，后端升级只换 jar，互不影响。

## 四、资源规划（1.9 GB 内存是本机最大限制）

| 组件 | 内存预算 | 具体措施 |
|---|---|---|
| MySQL 8 | ~300 MB | `innodb_buffer_pool_size=128M`、`performance_schema=OFF`、`max_connections=50`、`innodb_flush_method=O_DIRECT` |
| JVM (后端) | ~450 MB | `-Xmx384m -XX:MaxMetaspaceSize=128m -XX:+UseSerialGC -Xss512k` |
| nginx | ~15 MB | 单 worker |
| 系统 | ~350 MB | — |
| **swap** | +1 GB | `fallocate` 建 1 GB swapfile，只在内存吃紧时兜底（不替代内存） |

## 五、目录与账号规划（服务器）

| 路径 / 账号 | 用途 | 权限 |
|---|---|---|
| `/opt/hsr/backend/` | jar + `.env` + 启动脚本 | `hsr:hsr`，`.env` 600 |
| `/opt/hsr/web/` | 前端 dist | `www-data` 只读 |
| `/opt/hsr/backups/` | 数据库备份 | `hsr:hsr` 700 |
| `/opt/hsr/logs/` | 后端日志 | `hsr:hsr` 750 |
| 系统用户 `hsr` | 跑后端（**不用 root 跑业务**） | 无登录 shell |
| MySQL 库 `hsr_ticketing` | 业务库 | 字符集 utf8mb4 |
| MySQL 用户 `hsr_app@localhost` | 后端连库 | 仅本库 DML/DDL 权限 |
| systemd 单元 `hsr-backend.service` | 开机自启 + 崩溃自动拉起 | — |

## 六、本次部署对代码的唯一改动（需学员确认）

| 文件 | 改动 | 原因 | 影响面 |
|---|---|---|---|
| `frontend/src/api/index.js` | `const BASE = 'http://localhost:8080/api'` → `const BASE = import.meta.env.VITE_API_BASE ?? '/api'` | 服务器上写死 localhost 会指向访问者自己的电脑，页面必然打不开 | 仅接口基址；本地 `npm run dev` 仍可用（配了代理） |
| `frontend/vite.config.js` | 加 `server.proxy: { '/api': 'http://localhost:8080' }` | 保证本地开发时相对路径 `/api` 依然能连本机后端 | 仅本地开发 |
| `backend/.env`（服务器新建） | 见 §七 | — | 不涉及本地文件 |
| `backend/src/**` | **不改任何 Java 代码** | 测试已通过，业务零改动 | 无 |

> 业务功能、接口契约、数据库结构 **零改动**；上述两条属于部署适配，改完需重跑前端自检（`check:rules` / `check:smoke` / `build`）。

## 七、环境变量（服务器 `/opt/hsr/backend/.env`，600 权限）

| 变量 | 值 | 来源 |
|---|---|---|
| `DB_HOST` | `127.0.0.1` | 固定 |
| `DB_PORT` | `3306` | 固定 |
| `DB_NAME` | `hsr_ticketing` | 固定 |
| `DB_USER` | `hsr_app` | 固定 |
| `DB_PASSWORD` | `test123456` | **学员 2026-12-08 指定** |
| `JWT_SECRET` | 服务器 `openssl rand -hex 32` 现场生成（64 位） | ⚠️ **不让学员用 test123456**：不足 32 字节会被后端补零，令牌可被离线猜解伪造，故此项坚持随机 |
| `PORT` | `8080` | 固定 |
| `CORS_ORIGINS` | `http://124.222.182.116` | 同源代理后实际用不到，保留兜底 |

**安全约定**

- `.env` 权限 600、属主 `hsr`，**不进 git、不进备份包、不打印到任何日志/聊天**。
- 密码仅通过 SSH 会话内的 shell 变量与 `mysql` 交互式 stdin 传递，不落盘为明文脚本。
- 会话结束即从内存清除；`/tmp` 下临时凭据脚本用完即删（单个明确路径删除，不使用批量删除）。

## 八、执行步骤（预计 30–40 分钟）

| # | 步骤 | 关键命令（示意） | 预计 |
|---|---|---|---|
| 0 | **本地准备**：改前端 2 个文件 → 跑 `check:rules`/`check:smoke`/`build` → 打 `dist` 包；后端 jar 取出 | `npm run build`；`tar czf hsr-web.tar.gz dist` | 5 min |
| 1 | 建连接凭据：把本机公钥加入服务器 `ubuntu` 的 `authorized_keys`（此后全程免密，避免密码反复出现） | `scp`/`ssh-copy-id` 等效 | 2 min |
| 2 | 装运行环境：`openjdk-21-jre-headless`、`mysql-server`、`nginx`、`curl` | `sudo apt-get update && sudo apt-get install -y …` | 6 min |
| 3 | 加 1 GB swap + 内核参数（vm.swappiness=10） | `fallocate -l 1G /swapfile`、`mkswap`、`swapon`、写 `/etc/fstab` | 1 min |
| 4 | MySQL 调优与建库：写 `/etc/mysql/mysql.conf.d/zz-hsr.cnf` → 重启 → 建库 `hsr_ticketing`、建用户 `hsr_app@localhost`、授权 | `CREATE DATABASE … utf8mb4; CREATE USER …; GRANT …` | 4 min |
| 5 | 建系统用户与目录 `/opt/hsr/{backend,web,backups,logs}` | `useradd -r -s /usr/sbin/nologin hsr` | 1 min |
| 6 | 上传后端 jar + `.env`（现场生成 JWT） | SFTP | 2 min |
| 7 | 写 systemd 单元 → `daemon-reload` → `enable --now hsr-backend` | `ExecStart=/usr/bin/java -Xmx384m … -jar … --server.address=127.0.0.1` | 2 min |
| 8 | **首次启动自动播种**：等日志出现 `写入课程演示种子数据` 与 `Started HsrApplication` | `journalctl -u hsr-backend -f` | 2 min |
| 9 | 上传前端 dist → 写 nginx 站点 → `nginx -t` → `reload` | `server_name _; location /api/ {proxy_pass http://127.0.0.1:8080;}` | 2 min |
| 10 | 首次快照备份（播种后的干净库） | `mysqldump … > /opt/hsr/backups/hsr-baseline-$(date +%F).sql` | 1 min |
| 11 | 健康检查 + 公网验收（§九、§十） | `curl` 系列 + 登录/查票/下单冒烟 | 5 min |
| 12 | 写 `DEPLOYMENT.md` 并提交 git | — | 3 min |

## 九、健康检查（三层）

```bash
# L1 进程与端口
systemctl is-active hsr-backend nginx mysql
ss -lntp | grep -E ':(80|8080|3306)'

# L2 应用与数据库（服务器本地）
curl -s http://127.0.0.1:8080/api/health
# 期望：{"status":"ok","db":"8.0.x","orders":19}

# L3 公网经 nginx
curl -s -o /dev/null -w '%{http_code}\n' http://124.222.182.116/      # 期望 200
curl -s http://124.222.182.116/api/health                             # 期望同上
```

**业务冒烟（公网真实链路）**：登录 `passenger/123456` → 查北京→上海（G1 票价与余票）→ 取座位图 → 下单 → 支付 → 退票报价 → 管理端 `admin/123456` 看占用表 → 看板。任一步失败则停止后续步骤并回退（§十一）。

## 十、上线验收标准（全部通过才算交付）

| # | 项 | 通过标准 |
|---|---|---|
| 1 | 公网首页 | `http://124.222.182.116` 返回 200，页面完整渲染，控制台 0 报错 |
| 2 | 接口连通 | `/api/health` 返回 `status: ok`、`orders: 19`（干净种子库） |
| 3 | 登录态 | `passenger` 能登录，`admin` 能进管理端，越权访问返回 403 |
| 4 | 主流程 | 查票 → 选座 → 下单 → 支付 → 退票报价 全链路成功（真数据） |
| 5 | 防重复售卖 | 同座位同区间连点两次，第二次返回 `SEAT_CONFLICT` 中文提示 |
| 6 | 开机自启 | `sudo reboot` 后服务自动起来（不依赖人工） |
| 7 | 日志可查 | `journalctl -u hsr-backend --since today` 有启动记录与业务日志 |

## 十一、备份与回退

**备份**
- 部署完成立即 `mysqldump` 基线快照（`hsr-baseline-2026-12-08.sql`）。
- 每日 03:00 定时 `mysqldump`，保留最近 7 天（cron）。
- 保留上一版 jar（`hsr-backend-1.0.0.jar.prev`）与上一版 `web` 目录（`web.prev`）。
- 备份不含 `.env`（密钥单独保管，避免一起泄露）。

**回退（按影响从小到大）**

| 场景 | 动作 | 耗时 |
|---|---|---|
| 后端新版本异常 | `systemctl stop hsr-backend` → 用 `.jar.prev` 换回 → `start` | ~30 s |
| 前端页面异常 | `web` 与 `web.prev` 目录对调 → `nginx -s reload` | ~10 s |
| 数据被改坏 | `mysql hsr_ticketing < /opt/hsr/backups/<快照>.sql` 恢复 | ~1 min |
| 整体下线 | `systemctl disable --now hsr-backend nginx mysql`（保留全部文件，仅停服务） | ~20 s |

**停机影响**：首次部署无在跑用户，停机时间不适用；后续升级重启后端约 15–30 秒，期间前端提示「无法连接服务器」。

## 十二、风险与已知限制（上线后写进 DEPLOYMENT.md）

| 风险 | 影响 | 处理 |
|---|---|---|
| 服务器 1.9 GB 内存 | 高并发/长跑可能触发 swap 变慢 | 已限 JVM 384 MB + MySQL 128 MB 缓冲；加 1 GB swap；演示场景够用 |
| **无 HTTPS，纯 HTTP** | 登录密码与令牌明文传输，可被同网络嗅探 | 答辩演示可接受；对外长期使用需域名 + HTTPS（后续一条命令可加） |
| 演示账号 `admin/123456`、`passenger/123456` 公网可登 | 任何人可登录管理端 | 默认保留（答辩需要）；**部署后**如需收紧，一条 SQL 改密码即可（我会在 `DEPLOYMENT.md` 写明命令）；本次待你确认 |
| 单机单实例 | 机器挂了服务即不可用 | 课程演示项目，不做高可用；靠 mysqldump 备份恢复 |
| BUG-09（主按钮口径） | 轻微视觉不一致 | 待 `@UI` 拍板，不阻塞上线 |

## 十三、执行边界（运维岗自我约束）

- 服务器上**只新增** `/opt/hsr` 与 3 个系统包、1 个 systemd 单元、1 个 nginx 站点文件、1 个 swapfile、1 个 cron 文件；**不删任何已有文件/目录**，不使用批量删除命令。
- 不修改产品功能与接口；`BUG-09` 不趁部署顺手改。
- 部署失败保留日志，不盲目重试；连续两次失败即停下来向你汇报。
- 不自动联系 `@产品经理`，由你手动切换。

---

## 确认项（请逐条回复）

1. 是否**确认部署**（回「确认部署」即开始执行 §八）？
2. §六 前端 2 处部署适配（接口基址改相对路径 + 本地开发代理）是否同意？
3. `admin/123456` 是否保留为演示密码？（选「改」则部署后我替换为随机强密码并单独告知你）
4. 是否同意我在服务器上把你的这台机器的 SSH 公钥加入 `ubuntu` 的授权列表（此后免密，减少密码传输）？

---

## 十四、执行结果（2026-12-08 09:53–10:03 实际执行）

**结论：按计划完成上线，公网可访问。** 学员回复「可以按你的想法来」，四项确认全部视为同意：部署执行 ✅、前端 2 处适配 ✅、`admin/123456` 保留 ✅、SSH 公钥已加入 ✅。

### 与计划的偏差（3 处）

| # | 偏差 | 原因 | 处置 |
|---|---|---|---|
| 1 | 额外补了一条 `ALTER TABLE orders ADD COLUMN train_no` | 计划外发现：`schema.sql` 缺该列，空库首次启动必然崩溃（详见 `DEPLOYMENT.md` §12 缺陷 A） | 不动 jar，只补齐服务器库结构；已逐列复核与测试库一致 |
| 2 | 重置演示数据时额外清了车次三张表 | 计划外发现：RUNBOOK §5 的重置流程会导致 `Duplicate entry 'G1'` 崩溃循环（`DEPLOYMENT.md` §12 缺陷 B） | 改用正确步骤并写进 `DEPLOYMENT.md` §11 |
| 3 | 未改动 `sites-enabled/default` 所在路径 | 计划承诺"不删任何既有文件" | 改为改名备份为 `/etc/nginx/default-site.bak`，可随时还原 |

### 时间线

| 时间 | 事项 |
|---|---|
| 09:53 | 本地改前端 2 处 → `check:rules` ✓ → `build` ✓（`check:smoke` 因时间依赖失败，见 `DEPLOYMENT.md` §12） |
| 09:54 | 装 JDK21/MySQL8/nginx；加 swap；MySQL 低内存调优；建库建账号 |
| 09:54–09:55 | 传 jar（sha256 校验一致）→ 写 `.env`（JWT 现场生成）→ systemd 启动 |
| 09:55 | ❌ 首次启动崩溃：`Unknown column 'train_no'` → 定位为 `schema.sql` 缺陷 → 补列 |
| 09:56 | nginx 站点上线；本机 200 |
| 09:57 | **公网访问打通**（首页 200 / `/api/health` orders:19 / JS 资源 200） |
| 09:57 | 公网冒烟 **17/17 通过** |
| 09:58 | ❌ 按 RUNBOOK §5 重置 → `Duplicate entry 'G1'` 崩溃 → 定位为手册缺陷 → 连车次表一起清 |
| 09:59 | 干净播种 19 单；基线备份；每日 03:00 备份任务；systemd 加启动风暴保护 |
| 10:00 | `reboot` 实测：**55 秒**公网恢复，三服务自启 |
| 10:01 | 真实浏览器验收：0 JS 报错、0 失败请求；截图 4 张存 `deploy-artifacts/` |
| 10:02 | 再重置为干净 19 单；基线快照 `hsr-baseline-2026-12-08_final.sql.gz` |
| 10:03 | 交付 `DEPLOYMENT.md` |

### 资源实测

| 项 | 值 |
|---|---|
| 内存稳态 | 用 716 MB / 共 1967 MB，可用 1251 MB |
| 公网查票耗时 | 55–100 ms（单次）、20 并发 214 ms |
| 出问题时后端恢复 | systemd 5 秒后自动重启，60 秒 5 次上限保护 |

### 遗留待办（交回其他岗位）

1. `@后端`：修 `schema.sql` 补 `orders.train_no`（一行）；种子车次插入改幂等或 RUNBOOK §5 补三张车次表。
2. `@测试`：补"空库冷启动"与"按 RUNBOOK 重置后启动"两条用例；`check:smoke` 的退票用例改用明天的车。
3. `@UI`：BUG-09 主按钮口径待拍板。


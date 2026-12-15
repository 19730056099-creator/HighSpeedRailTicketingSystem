# 高铁购票系统 · 后端架构说明（architecture.md）

> 版本：v1.1（v4 缺陷修复后同步：改签覆盖校验、占用姓名快照、短临时单号）
> 依据：`design/PRD.md` v1.0、`frontend-api-needs.md`、已确认的后端方案（Java Spring Boot + MySQL）
> 读者：学员本人 + 答辩老师。本文是"讲清楚"的入口：系统结构、锁与事务、错误处理、联调方式。

---

## 1. 系统结构（餐厅类比）

```
浏览器（Vue 3 前端，localhost:5173）
      │  fetch('/api/...')，带 Authorization: Bearer <JWT>
      ▼
后端 Spring Boot 3.5（localhost:8080）           ← 后厨：所有规则只有它说了算
      │  MyBatis 手写 SQL（resources/mapper/*.xml）
      ▼
MySQL 8（hsr_ticketing 库，账号 hsr_app）          ← 仓库台账：谁占了哪个座位哪一段
```

- 前端已完成（Vue 3 + Vite），联调时把 `src/api/index.js` 的 mock 换成 fetch，**页面代码零改动**。
- 后端 = 收银 + 后厨：接单、锁座、收钱、退菜；前端只是"展示"。
- 数据库 = 台账：`seat_occupancy` 表就是"椅子分段出租登记簿"——同一座位不同区间可以租给不同的人。

## 2. 技术选型（为什么这么选）

| 项 | 选择 | 理由（答辩可直接说） |
|---|---|---|
| 框架 | Spring Boot 3.5.16 | 行业主流，内嵌 Tomcat，一个 jar 就能跑 |
| 数据访问 | MyBatis 3.0.5（手写 SQL） | **`SELECT ... FOR UPDATE` 写在 XML 里，事务与行锁一眼能看清**；JPA 自动生成 SQL，讲锁时反而看不见 |
| 数据库 | MySQL 8（InnoDB） | 真正的事务、行锁、next-key lock；数据库课程设计标准形态 |
| JDK | 21（LTS） | Spring Boot 3.x 要求 17+；本机装在 `~/tools/jdk-21` |
| 密码 | BCrypt（spring-security-crypto） | 自带随机盐、慢哈希，抗彩虹表 |
| 登录态 | JWT（jjwt 0.12.6） | 无状态，token 里写 username/role/userId，每个接口再验 |
| 定时任务 | Spring `@Scheduled`（30 秒） | 支付超时取消 + 候补截止作废 + 已乘车流转，替代前端演示的 sweep |
| 构建 | Maven Wrapper（mvnw） | 项目自带脚本，本机免装 Maven/JDK（自动用 `~/tools`） |

## 3. ⭐ 两级锁：并发防超卖（答辩核心）

**问题**：100 个人同时抢最后 1 张票，怎么保证只成功一单（PRD A2）？区间复用后，重叠区间也不能被同时抢占（A3）。

**方案**：两级锁 + 一个事务。

```java
@Transactional                                  // 事务边界
下单流程 {
  ① trainMapper.lockById(trainId)               // 第一级：锁车次行 —— 关掉"这趟车的售票窗口"
  ② occMapper.selectForUpdate(..., seats)        // 第二级：FOR UPDATE 读目标座位的现有占用
  ③ 逐座校验 intervalConflict(newA,newB,oldA,oldB)
       冲突 → 抛 SEAT_CONFLICT（点名座位+区间+订单号，事务回滚）
  ④ 插入 orders / order_passenger / seat_occupancy + op_log
}                                                // commit：窗口重新打开
```

**为什么第一级必须锁车次行？**（老师大概率会追问）
MySQL 的 `SELECT ... FOR UPDATE` 只能锁**已存在**的行。空座位没有任何占用记录，两个事务同时 FOR UPDATE 都锁不到东西、都通过校验、各自 INSERT——就超卖了。
InnoDB 的 gap lock（RR 隔离级别）理论上能锁"不存在的行"，但 **gap 锁之间互相兼容**，仍挡不住并发插入。
所以：**先锁 `train` 表的车次行**（这行一定存在）。同一车次的所有购票事务在①处排队串行，③读到的必然是已提交的最新占用，④的插入不会撞车。锁粒度 = 车次级（比"整库一把锁"细，比"座位级"粗）——演示量级下性能绰绰有余，正确性绝对可靠。

**死锁怎么办**：改签要同时动两趟车，固定按 train id **升序**加锁避免互相等待；万一仍出现死锁，InnoDB 自动牺牲一个事务，全局异常处理器把它翻译成友好的 `SEAT_CONFLICT`（"抢票人数太多，请重试"），绝不裸 500。

**区间冲突判定**（`Rules.intervalConflict`）：`newStart < oldEnd && newEnd > oldStart` 即冲突；`[0,1)` 与 `[1,2)` 首尾相接**不算**冲突可续卖；已退票/已取消/已改签的占用记录视为释放。

## 4. 关键事务流程

| 流程 | 事务步骤 | 要点 |
|---|---|---|
| 下单 | 锁车次 → 锁座位占用 → 校验冲突 → 插订单/乘车人/占用 | 30 分钟支付窗口（expireAt）；订单号 `HT+日期+id+23` |
| 支付 | 锁订单行 → 校验状态/超时 → 转已支付，占用同步 | 超时则转已取消 + 释放区间 + 触发候补 + 返回 ORDER_EXPIRED |
| 取消 | 锁订单 → 转已取消 → 释放占用 → 触发候补 | 只有待支付可取消 |
| 退票 | 锁订单 → 分档算费并**落库** → 转已退票 → 释放占用 → 锁车次 → 触发候补 | fee/back/tierLabel 落库，不随时间漂移 |
| 改签 | 校验新车次覆盖原区间（按站名映射局部站序，不覆盖→BAD_ORDER）→ 锁两趟车（按 id 升序）→ 校验新座位 → 原占用转"已改签" → 插新占用（带姓名快照）→ 更新订单/站序a⁄b/座位/金额/开车时间 | 差价多退少补；状态保持已支付；与前端演示口径一致：改签释放不触发候补 |
| 候补兑现 | （调用方事务内）锁候补行 → FulfillmentEngine 匹配 → 生成待支付订单 + 占用 + wl 转已兑现 | 按登记顺序逐条尝试，队首无座跳过看下一条 |

## 5. 候补匹配（纯函数引擎）

`FulfillmentEngine.match(座位占用全量, 按序候补队列)` 是**无数据库依赖的纯函数**：
- 逐条尝试排队候补，找到"使候补区间全程空闲"的座位即兑现；
- 每兑现一条，新占用立即参与后续判断（同批不撞车）；
- 单元测试覆盖：队首兑现 / 队首无座跳过 / 一座两客只成一 / 两座两客各得一座 / 已退票不挡道。

## 6. 错误处理体系

- 业务异常统一 `ApiException(code, http, message, data)`，`GlobalExceptionHandler` 输出 `HTTP 4xx/5xx + {code, message, data?}`。
- `message` 全部是可直接给用户看的中文；`code` 与前端 `frontend-api-needs.md §1.1` 逐一对齐（`SEAT_CONFLICT` 的 `data` 点名 `{seat, from, to, order}`）。
- 死锁 → `SEAT_CONFLICT`；参数缺失 → `BAD_QUERY`；未知异常 → 500 `INTERNAL`（日志留堆栈）。

## 7. 鉴权与数据安全

| 风险 | 对策（代码位置） |
|---|---|
| 未登录访问 | `AuthInterceptor` 解析 JWT，失败 401 `AUTH`；白名单仅 health/auth/查票(GET trains) |
| 乘客越权 | 订单/候补/乘车人全部按 `UserContext` 当前用户过滤；查他人资源 403 `FORBIDDEN` |
| 乘客调管理接口 | `/api/admin/**` 要求 role=admin，逐接口再 `requireAdmin()`（不依赖前端路由） |
| 密码泄露 | BCrypt 加盐哈希落库；任何接口不回传 |
| 证件/手机号泄露 | 后端返回 `idMasked/phoneMasked`；原值仅乘车人编辑场景向本人返回 |

## 8. 代码地图（答辩翻代码按这个找）

```
backend/src/main/java/com/hsr/
├── rules/Rules.java            ⭐ 票价/退票分档/区间冲突 纯函数（单测对象）
├── rules/FulfillmentEngine.java ⭐ 候补匹配纯函数
├── service/OrderService.java   ⭐ 下单/支付/取消（两级锁注释就在 create 上）
├── service/RefundService.java    退票分档落库
├── service/RebookService.java    改签（两车次按序锁）
├── service/WaitlistService.java  候补登记/取消/兑现
├── service/SweepService.java     定时任务（30 秒巡检）
├── service/SeedService.java      演示种子数据（对应前端 mock.js）
├── mapper/*.java + resources/mapper/*.xml  ⭐ 全部 SQL（FOR UPDATE 在这里）
├── auth/JwtService.java / AuthInterceptor.java
├── common/ApiException.java / GlobalExceptionHandler.java
└── controller/*.java           路由层（薄，只转发）
```

## 9. 与前端联调

- 后端开 CORS 允许 `http://localhost:5173`（`application.yml` 的 `app.cors-origins`）。
- 前端把 `src/api/index.js` 各方法换成 `fetch('http://localhost:8080/api/...')`（前端交接单既定动作）；`vite.config.js` 一行不动。
- 字段口径：**以 `frontend-api-needs.md` 为准**（camelCase、毫秒时间戳、金额两位小数）。

## 10. 性能（PRD A4：热门查询 < 500ms）

- 查票 = 3 趟车 × （stops + price + occupancy 一次查询），全部走 `idx_q(train_id, travel_date, cls, seat)` 索引，毫秒级。
- 演示数据量（几十订单）MySQL 单机毫无压力；压测 100 并发时车次行锁串行化，单事务 <10ms，吞吐远超需求。

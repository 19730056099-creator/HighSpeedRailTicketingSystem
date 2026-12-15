# 前端接口需求（frontend-api-needs.md）

> 产出岗位：前端工程师（张亚楠）
> 依据：`design/PRD.md` v1.0、`design/ui-flow.md` §11.2、已实现的 `frontend/`
> 用途：`@后端` 据此设计系统结构、数据库与 API。**INT-01 已完成（2026-12-08）**：`frontend/src/api/index.js`
> 已逐方法替换为真实请求（http://localhost:8080，契约见 backend/API_Spec.md），页面代码不感知数据来源；
> `src/api/mock.js` 保留为演示层参考实现（仅供 check:smoke 回归）。
> 字段命名以本文 camelCase 为准（与前端现有代码一致）；REST 路径仅为建议，后端可按自己规范定，但**字段与语义请保持一致**。

---

## 1. 通用约定

### 1.1 响应与错误
- 成功：直接返回数据对象（HTTP 200）。
- 失败：HTTP 4xx/5xx + `{ code, message, data? }`。`message` 是**可直接展示给用户的中文**（句式：发生了什么 + 该怎么办）。
- 前端按 `code` 分支处理，已实现的错误码：

| code | 场景 | 前端展示方式 |
|---|---|---|
| `BAD_LOGIN` | 账号或密码错 | 登录页行内红字横幅 |
| `DUP_USER` | 注册账号已存在 | 登录页行内红字横幅 |
| `AUTH` | 未登录 / 会话过期 | Toast 提示后跳登录页，登录成功回原页面（不丢已填内容） |
| `FORBIDDEN` | 角色越权 | 403 页（前端路由守卫也拦，后端必须同样返回 403） |
| `SEAT_CONFLICT` | 提交瞬间座位区间被抢 | **红色横幅点名座位+区间+订单号** + 座位图自动刷新 + 保留席别与乘车人；`data` 必须含 `{ seat, from, to, order }`（如 `3车06B / 北京 / 南京 / #9001`） |
| `ORDER_EXPIRED` | 超时后仍请求支付 | 支付页转「已超时取消」态 + 黄色横幅 + 「重新下单」出口 |
| `ORDER_CANCELLED` / `ALREADY_PAID` | 对已取消/已支付订单再支付 | Toast 错误 + 刷新订单状态 |
| `BAD_STATUS` | 状态不允许该操作（如退已退订单） | Toast 错误 |
| `BAD_PAX` | 乘车人字段校验失败 | 弹窗内行内红字（前端先校验一遍，后端兜底） |
| `SELF_PAX` | 删除本人乘车人 | Toast「本人乘车人信息不能删除」 |
| `BAD_QUERY` / `BAD_TRAIN` / `BAD_ORDER` / `BAD_DEADLINE` | 参数/业务校验 | Toast 或行内红字 |
| `TRAIN_STOPPED` | 车次已停运 | Toast 错误 |
| `NOT_FOUND` | 订单/车次不存在 | 空状态或 Toast |
| 网络错误/5xx | 服务不可用 | 列表区错误块 +「重试」，保留筛选条件，不白屏 |

### 1.2 鉴权与角色
- 两种角色：`passenger`（乘客）、`admin`（管理员）。登录后返回会话（token 或 session cookie 由后端定）。
- 乘客接口只操作**本人**订单/候补/乘车人；管理端接口仅 admin。越权一律 403。
- 密码**加盐哈希**存储（PRD A8），任何接口不回传密码。

### 1.3 脱敏（PRD A8）
- 证件号：前 4 + 10 个 `*` + 后 4；手机号：前 3 + `****` + 后 4；管理端姓名：姓 + `*`。
- 建议后端直接返回脱敏字段（`idMasked` / `phoneMasked` / `by`）；仅乘车人**编辑**场景向本人返回证件原值。前端展示层已有脱敏函数兜底。

### 1.4 格式
- 金额：数字（元，两位小数语义），前端格式化为 `¥1,072.00`。
- 时间：毫秒时间戳（`departAt/createdAt/expireAt/deadline/at`）；日期字符串 `YYYY-MM-DD`；时刻 `HH:mm`。
- 区间：站序整数 `a`（上车站）、`b`（下车站），占用记作 `[a,b)` 左闭右开。
- 列表：支持分页或一次返回 + 前端「加载更多」（当前前端按 10 条/页展示）。

### 1.5 核心业务规则（后端必须实现，前端只展示）
1. **分段复用**：冲突判定 `newStart < oldEnd && newEnd > oldStart`；首尾相接可续卖；占用只看 待支付/已支付/已乘车，已退票/已取消/已改签释放区间（BUG-08 对齐：改签释放标「已改签」，后端 RebookService 已如此实现）。并发用事务 + 行锁（或乐观锁），锁粒度到"座位×区间"（PRD F6、A2/A3）。
2. **票价按区间累加**：每席别维护相邻区段单价表，`[a,b)` 票价 = 逐段求和；订单总额 = 区间单价 × 人数。
3. **30 分钟支付**：订单创建即有 `expireAt = createdAt + 30min`；到期自动转「已取消」并释放区间（后端定时任务）；支付接口按 `expireAt` 再校验，超时拒绝。
4. **退票分档**（按开车时间）：≥8天 0%；≥48h 5%；≥24h 10%；<24h 20%。手续费后端计算，退票时把 `refundFee` 与 `refundTierLabel`（命中档位原文）**落库**，详情展示历史值，避免随时间漂移。
5. **候补自动兑现**：退票/取消/超时释放区间时，按登记顺序匹配同车次同日期同区间同席别的排队候补，自动生成「待支付」订单（30 分钟窗口）；到截止时间未兑现自动作废。
6. **改签**：重新选座；释放原车次区间、占用新车次区间；差价多退少补；订单保持「已支付」，记录改签历史。
7. **操作日志**：下单、支付、取消、退票、改签、超时取消等写入订单 `ops`（PRD A8）。

---

## 2. 逐页面需求

### P1 登录 / 注册
- **提交**：`{ username, password }`（注册多一个确认密码，前端校验一致性；密码 ≥6 位）。
- **返回**：会话 + `{ username, name, role }`。前端按 role 分流：乘客→查票页，管理员→车次管理。
- **错误**：`BAD_LOGIN` / `DUP_USER` 行内红字；不弹 alert。
- 建议：`POST /api/auth/login`、`POST /api/auth/register`、`POST /api/auth/logout`。

### P2 查票页
- **提交**：`{ from, to, date }`（站名 + `YYYY-MM-DD`）。
- **返回**：`{ a, b, date, list: [TrainSearchItem] }`。
  - `TrainSearchItem`：`no` 车次号；`status`；`stops: [{ name, arr, dep }]` 全程经停（首站 arr 空、末站 dep 空）；`price` 各席别区段单价表；`priceByCls` 本区间各席别票价；`freeByCls` 本区间各席别余票数。
  - **余票与票价必须按所选区间 `[a,b)` 计算**，不是全程（PRD F2）。
- **错误**：查询失败 → 错误块 + 重试；出发=到达 / 方向不支持 → Toast。
- 性能：热门查询 < 500ms（A4）。
- 建议：`GET /api/trains/search?from&to&date`。

### P3 车次详情（抽屉）
- **提交**：车次号 + 当前区间 `a,b`。
- **返回**：车次完整信息（经停时刻、各席别区段票价）+ 本区间各席别单价与可售座位数（可复用 P2 返回）。
- 建议：`GET /api/trains/{no}`、`GET /api/trains/{no}/availability?date&a&b`（返回 `{ 席别: { price, free } }`）。

### P4 订单确认 / 选座页（含改签选座）
- **需要数据**：
  - 车次摘要（同 P3）。
  - 席别卡片：各席别本区间单价 + 可售座位数（同上 availability）。
  - **座位图**：`{ car, rows: { from, to, cols }, seats: [{ code, free, tip }] }`。
    - `code` 如 `05A`；`free` = 该座位在 `[a,b)` 是否可售；
    - `tip` = 悬停提示文本：该座位**每个区间的占用明细**（`北京→济南：张*（已支付）` 每行一条，含已退/已取消/已改签），首行注明"你选的区间可售/已被占用"。
  - 常用乘车人列表（见 P9）。
- **提交（下单）**：`{ trainNo, date, a, b, cls, seats: [座位号], paxIds: [乘车人ID] }`。座位数 = 乘车人数，每人一座。
- **返回**：完整订单对象（见 P6），含 `expireAt`。
- **错误**：
  - `SEAT_CONFLICT`（**并发抢座**）：`data: { seat, from, to, order }` → 红色横幅 + 座位图刷新 + 保留席别/乘车人。后端必须在事务内校验并返回是哪个座位哪段区间被谁（订单号）占走。
  - 未选座/未选人/人数≠座位数/未勾协议：前端 Toast 拦截，不发请求。
- **改签模式**：页面带原订单号，提交走改签接口（见 P7-改签）。
- 建议：`GET /api/trains/{no}/seats?date&cls&a&b`、`POST /api/orders`。

### P5 模拟支付页
- **需要数据**：订单对象，关键字段 `id / amount / createdAt / expireAt / status / trainNo / cls / seats / a / b / pax`。倒计时用 `expireAt`（前端每秒刷新，>5min 灰、≤5min 琥珀、≤1min 红）。
- **提交（支付）**：订单号；支付方式仅前端展示（模拟钱包/模拟银行卡），不接真实渠道。
- **返回**：支付后订单（`status=已支付`）。
- **错误**：`ORDER_EXPIRED`（后端按 expireAt 校验）→ 页面转超时取消态；`ORDER_CANCELLED` / `ALREADY_PAID` → Toast + 刷新。
- **放弃支付** = 取消订单接口（二次确认弹窗）。
- **超时兜底**：后端定时任务（30 秒）把过期「待支付」转「已取消」并释放区间、触发候补；前端倒计时归零即代用户调取消接口立即释放（design-spec §8.5 归零即执行），后端巡检兜底；前端每 5 秒信号刷新已挂载列表（订单/候补）与座位图。
- 建议：`POST /api/orders/{id}/pay`、`POST /api/orders/{id}/cancel`。

### P6 我的订单（列表 + 详情抽屉 + 退票弹窗）
- **列表提交**：`{ status?, from?, to? }`（状态 Tab + 乘车日期范围）。
- **列表返回**：订单数组，每条含 `id / trainNo / fromName / toName（区间站名，列表直接展示）/ cls / seats / a / b / departAt / pax:[姓名] / amount / status / createdAt`。
- **详情返回**：列表字段 + `paxDetails: [{ name, idMasked }]` + `refundFee / refundTierLabel`（已退票时）+ `rebook: { fromTrain, diff, at }`（改签过时）+ `ops: [{ at, text }]` 操作记录。
- **退票**：
  - **Q1 拍板（2026-12-08）：开车后不可退票**——已发车订单报价/退票均 409 `BAD_STATUS`（"列车已发车，不能退票。"）；界面对已发车已支付订单隐藏退票入口，显示"已发车，不可退票"。
  - 先取报价：返回 `{ order, tier: { rate, label }, fee, back, hours }`（`hours` 距开车小时数，弹窗展示"距现在 X 小时 X 分"让用户核对档位）。
  - 确认提交：订单号 → 返回 `{ order, fee, back, tier, fulfilled: [{ wl, order }] }`；`fulfilled` 非空时前端横幅追加"已触发候补兑现，生成待支付订单 X"。
- **行内操作按状态**：待支付→去支付/取消；已支付且未发车→退票/改签；已支付已发车→改签（无退票入口）；已退票→查看退款；已乘车/已取消→无操作。
- **详情读取权限**：乘客仅限本人；管理员可只读查看任意订单详情（订单管理抽屉/看板下钻），写操作仍仅限本人。
- **错误**：列表错误块+重试；空态区分"首次为空/筛选为空"（前端已实现）。
- 建议：`GET /api/orders/mine`、`GET /api/orders/{id}`、`GET /api/orders/{id}/refund-quote`、`POST /api/orders/{id}/refund`。

### P7 改签
- **第一步（选新车次）**：提交原订单号 → 返回 `{ order, alts: [{ train, price, diff }] }`；`price` 新车次同席别同区间单价，`diff = 新总额 − 原实付`（正=需补红字、负=退绿字）。
- **第二步**：进入 P4 选座页（改签模式）重新选座。
- **提交**：`{ trainNo, seats }` → 返回 `{ order, diff }`。后端事务内：校验新座位区间可售 → 释放原区间（记录标「已改签」） → 占用新区间 → 更新车次/座位/金额/开车时间 → 记录差价与改签历史 → 状态保持「已支付」。
- **错误**：`SEAT_CONFLICT` 同 P4；`BAD_STATUS`（非已支付）Toast。
- 建议：`GET /api/orders/{id}/rebook-options`、`POST /api/orders/{id}/rebook`。

### P8 候补
- **登记提交**：`{ from, to, date, cls, deadline }`（deadline 为日期，当日 23:59 截止）。
- **登记返回**：候补对象 `{ id, from, to, date, cls, deadline, created, status, pos }`；`pos` 当前排队位次（后端按登记顺序计算）。
- **列表返回**：本人候补数组；状态 排队中/已兑现/已作废；已兑现带 `orderId`（前端给「去支付」出口）。
- **取消**：候补号 → 状态转「已作废」。
- **兑现**：无前端触发接口——由退票/取消/超时释放区间时后端自动完成（见 1.5-5）。
- **错误**：出发站在到达站之后 / 截止时间已过 → Toast；列表错误块+重试。
- 建议：`GET /api/waitlist/mine`、`POST /api/waitlist`、`POST /api/waitlist/{id}/cancel`。

### P9 常用乘车人
- **列表返回**：`[{ id, name, type, idno(或 idMasked), phone(或 phoneMasked), self }]`；界面一律脱敏显示。
- **新增/编辑提交**：`{ id?, name, type, idno, phone }`；校验：身份证 18 位（末位可 X）、手机 11 位、姓名必填（前后端都校验）。
- **删除**：乘车人 ID；`self=true` 拒绝（`SELF_PAX`）。
- **错误**：弹窗内行内红字 + 输入框红边，聚焦第一个错误项。
- 建议：`GET /api/passengers`、`POST /api/passengers`、`PUT /api/passengers/{id}`、`DELETE /api/passengers/{id}`。

### A1 车次管理（管理员）
- **列表返回**：全部车次（含已停运）：`no / stops / status / price`。
- **操作**：新增车次、停运（二次确认）、恢复运营。停运后乘客查票不再返回该车次，已售票不受影响。
- 建议：`GET /api/admin/trains`、`POST /api/admin/trains/{no}/status`（body `{ status }`）。

### A2 车次详情 / 新增（管理员）
- **提交（保存）**：`{ no, stops: [{ name, arr, dep }], price: { 二等座:[每段单价], 一等座:[...], 商务座:[...] } }`。
  - 校验：≥2 站、站名非空、时刻 `HH:mm`（首站无到达、末站无出发）、票价数组长度 = 站数−1 且非负、车次号唯一。
- **返回**：保存后的车次。
- **错误**：`BAD_TRAIN` → 页面顶部红色横幅（message 直接展示）。
- 建议：`POST /api/admin/trains`、`PUT /api/admin/trains/{no}`。

### A3 订单管理（管理员，只读）
- **提交**：`{ q?, status?, date? }`（订单号/用户模糊搜、状态、下单日期）。
- **返回**：**全部用户**订单（字段同 P6 列表，另展示 `user` 或首乘车人）；详情只读，无退款/改签按钮。
- 建议：`GET /api/admin/orders`。

### A4 座位区间占用表（管理员，答辩核心证据）
- **提交**：`{ trainNo, date, cls }`。
- **返回**：`{ segs: [{ i, from, to }], rows: [{ seat, car, cells, used }] }`。
  - `cells` 与 `segs` 一一对应，三种：
    - `{ type:'none' }` 无人占用（显示 —）；
    - `{ type:'rec', rec: { s, e, by, order, status }, span, dead, fromName, toName }` 记录起始段：`by` 脱敏姓名、`order` 订单号后 4 位、`span>1` 显示「跨 N 段」、`dead`（已退/已取消/已改签）灰色删除线；
    - `{ type:'cont', from, dead }` 跨段记录的后续段：显示「↳ 同上（跨段占用）」。
  - `used` 该座位生效占用数（**口径与座位图一致：排除已退票/已取消/已改签，含已乘车**）。
  - 同一区段同时存在已释放记录与新订单时，优先返回生效记录。
- **错误**：错误块+重试。
- 建议：`GET /api/admin/seat-occupancy?trainNo&date&cls`。

### A5 运营看板（管理员）
- **返回**：`{ kpis: [{ k, v, s }]×4, heat: { trains, days×7, rows }, top: [[线路, 张数]×5], todayOrders: [订单×5] }`。
  - KPI：今日销售额 / 今日订单数 / 今日平均上座率 / 候补兑现率；
  - 热力图：车次×日期上座率百分比（已支付+已乘车口径）；
  - 今日订单可下钻到订单详情（复用 A3 详情）。
- 建议：`GET /api/admin/dashboard`。

### E1 403 / 登录过期
- 后端对越权请求返回 403（`FORBIDDEN`）；会话失效返回 401（`AUTH`）。前端路由守卫先行拦截，后端必须同样校验，不能只靠前端。

---

## 3. 前端方法与建议接口对照表

| 前端 api 方法（src/api/index.js） | 建议接口 |
|---|---|
| login / register / logout | POST /api/auth/login / register / logout |
| searchTrains | GET /api/trains/search |
| trainDetail | GET /api/trains/{no} |
| classAvailability | GET /api/trains/{no}/availability |
| seatMap | GET /api/trains/{no}/seats |
| createOrder | POST /api/orders |
| getOrder / myOrders | GET /api/orders/{id} / GET /api/orders/mine |
| payOrder / cancelOrder | POST /api/orders/{id}/pay / cancel |
| refundQuote / refundOrder | GET /api/orders/{id}/refund-quote / POST /api/orders/{id}/refund |
| rebookOptions / rebookOrder | GET /api/orders/{id}/rebook-options / POST /api/orders/{id}/rebook |
| myWaitlist / submitWaitlist / cancelWaitlist | GET /api/waitlist/mine / POST /api/waitlist / POST /api/waitlist/{id}/cancel |
| listPax / savePax / deletePax | GET /api/passengers / POST·PUT /api/passengers / DELETE /api/passengers/{id} |
| adminTrains / saveTrain / setTrainStatus | GET /api/admin/trains / POST·PUT /api/admin/trains / POST /api/admin/trains/{no}/status |
| adminOrders / seatOcc / dashboard | GET /api/admin/orders / seat-occupancy / dashboard |
| sweep | 不需要接口：后端定时任务替代（支付超时、候补截止时间） |
| demo.* | 仅开发模式演示开关，不对应后端接口 |

## 4. 交接说明

- 前端已完成并通过构建与数据层自检（`npm run check:rules` / `check:smoke`），页面按 ui-flow §9 答辩脚本可走通（演示数据）。
- **下一步：请学员手动切换 `@后端`**，读取本文件 + `design/PRD.md` + `frontend/`，先出架构与接口设计再开发。
- 后端联调时：替换 `src/api/index.js` 各方法实现为 fetch，保持返回字段与本文一致；`src/api/mock.js` 与演示开关整体退役。
- A2/A3（并发不超卖）、A4（查询性能）、A5（单元测试）由后端与测试岗落实。

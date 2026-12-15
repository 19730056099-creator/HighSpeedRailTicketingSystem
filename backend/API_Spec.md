# 高铁购票系统 · 接口文档（API_Spec.md）

> 版本：v1.3（v1.2 + BUG-22：候补号统一 HB+4 位零填充 id，种子 HB0001/HB0002，详见 §5 编号规则；补 WaitlistGuardTest 8 条单测）｜ Base URL：`http://localhost:8080`
> 字段口径与 `frontend-api-needs.md` 完全一致：**camelCase、毫秒时间戳（数字）、金额两位小数（数字元）、区间 `[a,b)` 左闭右开**。

---

## 1. 通用约定

### 1.1 响应与错误
- 成功：HTTP 200，直接返回数据对象。
- 失败：HTTP 4xx/5xx + `{ "code", "message", "data?" }`；`message` 为可直接展示的中文。

| code | HTTP | 场景 |
|---|---|---|
| `BAD_LOGIN` | 400 | 账号或密码错 / 注册字段不合法 |
| `DUP_USER` | 409 | 注册账号已存在 |
| `AUTH` | 401 | 未登录 / 会话过期 |
| `FORBIDDEN` | 403 | 角色越权 / 访问他人资源 |
| `SEAT_CONFLICT` | 409 | 提交瞬间座位区间被抢 / 并发死锁牺牲 |
| `ORDER_EXPIRED` | 409 | 超时后仍请求支付（data.fulfilled 含触发的候补兑现） |
| `ORDER_CANCELLED` | 409 | 对已取消/已退/已乘车订单再支付 |
| `ALREADY_PAID` | 409 | 重复支付 |
| `BAD_STATUS` | 409 | 状态不允许该操作（如退已退订单） |
| `BAD_PAX` | 400 | 乘车人字段校验失败（后端兜底） |
| `SELF_PAX` | 409 | 删除本人乘车人 |
| `BAD_QUERY` | 400 | 查询参数/区间/席别不合法 |
| `BAD_TRAIN` | 400 | 新增/编辑车次校验失败（message 可直接展示） |
| `BAD_ORDER` | 400 | 下单参数（座位数≠人数、座位重复等） |
| `BAD_DEADLINE` | 400 | 候补截止时间已过 |
| `TRAIN_STOPPED` | 409 | 车次已停运 |
| `NOT_FOUND` | 404 | 订单/车次/候补/乘车人不存在；接口路径不存在 |
| `METHOD_NOT_ALLOWED` | 405 | 请求方法不支持（如对 /api/orders 发 DELETE） |
| `INTERNAL` | 500 | 服务内部错误 |

### 1.2 鉴权
- 登录/注册返回 `token`；之后请求带 `Authorization: Bearer <token>`（24 小时有效）。
- 公开接口：`/api/health`、`/api/auth/**`、**GET** `/api/trains/**`（查票、车次、座位图——对齐 12306"先查后登"习惯）。
- 其余全部需登录；`/api/admin/**` 仅 `admin` 角色。乘客只能操作本人数据（订单/候补/乘车人），越权一律 403。

### 1.3 脱敏（后端直接给脱敏字段）
- 证件号 `idMasked`：`3301**********1234`；手机 `phoneMasked`：`138****8000`；占用表姓名 `by`：`张*`。
- 乘车人接口向**本人**返回 `idno/phone` 原值（编辑场景需要），界面展示一律用脱敏字段。

### 1.4 核心业务规则（后端强制，前端只展示）
1. 分段复用：冲突判定 `newA < oldB && newB > oldA`；首尾相接可续卖；生效状态仅 待支付/已支付/已乘车。
2. 票价按区间逐段累加；订单总额 = 区间单价 × 人数。
3. 30 分钟支付窗口；到期自动转已取消、释放区间、触发候补（后端定时任务，每 30 秒）。
4. 退票分档（以开车时间）：≥8 天 0% / ≥48h 5% / ≥24h 10% / <24h 20%；fee/back/档位原文落库。**开车后不可退票**（Q1 拍板 2026-12-08：已发车/已乘车订单报价与退票均 409 `BAD_STATUS`）。
5. 候补按登记顺序自动兑现，生成待支付订单（30 分钟窗口）；到截止时间作废。
6. 改签：释放原车次区间（占用表显示"已改签"灰线）、占用新车次区间、差价多退少补、状态保持已支付。与前端演示口径一致：**改签释放不触发候补**。
7. 关键操作全部写 op_log（登录/注册/下单/支付/取消/退票/改签/超时/已乘车/候补）。

---

## 2. 认证（3 个）

### POST /api/auth/login
请求 `{ "username", "password" }` → 200 `{ "username", "name", "role", "token" }`
角色：`passenger` / `admin`。错误：`BAD_LOGIN`。

### POST /api/auth/register
请求 `{ "username", "password" }`（密码 ≥6 位）→ 200 同上（role 恒为 passenger）。错误：`DUP_USER` / `BAD_LOGIN`。

### POST /api/auth/logout
→ 200 `{ "ok": true }`（JWT 无状态，前端清本地会话即可）

---

## 3. 查票 / 选座（4 个，公开）

### GET /api/trains/search?from=北京&to=上海&date=2026-12-08
→ 200：
```json
{ "a": 0, "b": 3, "date": "2026-12-08", "list": [ {
    "no": "G1", "status": "运营中",
    "stops": [ { "name": "北京", "arr": null, "dep": "08:00" }, ... ],
    "price":  { "二等座": [184.5, 259.0, 219.0], "一等座": [...], "商务座": [...] },
    "priceByCls": { "二等座": 662.5, ... },
    "freeByCls": { "二等座": 18, ... } } ] }
```
余票/票价均按 `[a,b)` 计算；已停运车次不返回；**经停站不覆盖查询区间的车次不返回**（按站名匹配该车局部站序，短途车不会打挂查票）。错误：`BAD_QUERY`（方向反了/站不存在）。

### GET /api/trains/{no}
→ 200 `{ no, status, stops, price }`（完整车次）。错误：`NOT_FOUND`。

### GET /api/trains/{no}/availability?date&a=0&b=2
→ 200 `{ "二等座": { "price": 443.5, "free": 18 }, "一等座": {...}, "商务座": {...} }`

### GET /api/trains/{no}/seats?date&cls=二等座&a=0&b=2
→ 200：
```json
{ "car": "3车", "rows": { "from": 5, "to": 10, "cols": ["A","B","C","D"] },
  "seats": [ { "code": "05A", "free": false,
               "tip": "你选的区间已被占用\n北京→济南：张*（已支付）\n..." }, ... ],
  "date": "2026-12-08" }
```
`tip` 含该座位**每个区间**的占用明细（含已退/已取消），首行注明"你选的区间可售/已被占用"。

---

## 4. 订单（9 个，需登录）

### POST /api/orders（下单 ⭐并发核心）
请求：
```json
{ "trainNo": "G1", "date": "2026-12-08", "a": 0, "b": 2,
  "cls": "二等座", "seats": ["06A"], "paxIds": ["1"] }
```
座位数必须 = 乘车人数。→ 200 完整订单对象（含 `expireAt`，30 分钟窗口）。

**SEAT_CONFLICT** 响应示例（409）：
```json
{ "code": "SEAT_CONFLICT", "message": "该座位这段区间刚被买走，请重新选座",
  "data": { "seat": "3车06B", "from": "北京", "to": "南京", "order": "#9001" } }
```
事务内校验并点名是哪个座位哪段被谁占走（前端红横幅 + 座位图自动刷新）。

订单对象（列表/详情共用，详情多 `paxDetails`）：
```json
{ "id": "HT20261208000223", "user": "passenger", "trainNo": "G1",
  "cls": "二等座", "seats": ["06A"], "a": 0, "b": 2,
  "fromName": "北京", "toName": "南京", "status": "待支付",
  "departAt": 1765161600000, "createdAt": 1765075200000, "expireAt": 1765077000000,
  "amount": 443.5, "pax": ["张晓"], "paxIds": ["1"],
  "refundFee": null, "refundTierLabel": null, "rebook": null,
  "ops": [ { "at": 1765075200000, "text": "提交订单" } ],
  "paxDetails": [ { "name": "张晓", "idMasked": "3301**********1234" } ] }
```

### GET /api/orders/mine?status=已支付&from=2026-12-01&to=2026-12-31
→ 200 本人订单数组（createdAt 倒序；`status=全部` 或空=不过滤；from/to 为乘车日期范围）。

### GET /api/orders/{id}
→ 200 订单详情（含 paxDetails + ops）。错误：`NOT_FOUND` / `FORBIDDEN`。

### POST /api/orders/{id}/pay
→ 200 支付后订单（status=已支付）。
错误：`ALREADY_PAID`、`ORDER_CANCELLED`、`ORDER_EXPIRED`（超时：订单已自动转已取消+释放区间+触发候补，`data.fulfilled` 为兑现结果数组）。

### POST /api/orders/{id}/cancel
→ 200 `{ "order", "fulfilled": [ { "wl": {...}, "order": {...} } ] }`（放弃支付=取消，只有待支付可取消）

### GET /api/orders/{id}/refund-quote
→ 200：
```json
{ "order": {...}, "tier": { "rate": 0.05, "label": "距开车 48 小时以上，手续费 5%" },
  "fee": 22.18, "back": 421.32, "hours": 75.4 }
```
`hours` 距开车小时数（弹窗"距现在 X 小时 X 分"核对档位）。错误：`BAD_STATUS`（只有已支付可退；**已发车不可退**，Q1 拍板 2026-12-08）。

### POST /api/orders/{id}/refund
→ 200 `{ "order", "fee", "back", "tier", "fulfilled": [...] }`
`fulfilled` 非空=触发了候补兑现（前端横幅"已生成待支付订单 X"）。退款档位原文与手续费**落库**。

### GET /api/orders/{id}/rebook-options
→ 200 `{ "order", "alts": [ { "train": {完整车次}, "price": 662.5, "diff": 98.0 } ] }`
`diff = 新总额 − 原实付`（正=补、负=退）；`alts` 只含**覆盖原乘车区间**的运营车次（按站名匹配）。错误：`BAD_STATUS`。

### POST /api/orders/{id}/rebook
请求 `{ "trainNo": "G9", "seats": ["04A"] }`（座位数=人数）
→ 200 `{ "order", "diff }`（状态保持已支付，订单已挂改签历史）
错误：`SEAT_CONFLICT`（新车次座位被抢）、`BAD_STATUS`、`TRAIN_STOPPED`、`BAD_ORDER`（新车次不覆盖原乘车区间 / 座位数≠人数 / 座位不合法）。

---

## 5. 候补（3 个，需登录）

### GET /api/waitlist/mine
→ 200 本人候补数组：
```json
[ { "id": "HB0001", "owner": "passenger", "from": "北京", "to": "上海",
    "date": "2026-12-10", "cls": "二等座", "deadline": 1765459140000,
    "created": 1765075200000, "status": "排队中", "orderId": null, "pos": 1 } ]
```
`pos` 为全局排队位次（非排队中为 null）；已兑现的 `orderId` 为生成订单号（"去支付"入口）。

### POST /api/waitlist
请求 `{ "from": "北京", "to": "上海", "date": "2026-12-10", "cls": "二等座", "deadline": "2026-12-10" }`
（deadline 为日期，当日 23:59 截止）→ 200 候补对象（含 pos）。
错误：`BAD_QUERY`（未填站名 →「请填写出发站和到达站。」；站名不在演示线路 →「暂时只支持"北京→济南→南京→上海"方向的候补（演示数据）」；出发≥到达 →「出发站必须在到达站之前」，OBS-06 拆分）、`BAD_DEADLINE`（截止已过/格式不正确）。
编号规则（BUG-22 修复）：候补号 = `HB + 4 位零填充 id`（如 HB0003）；种子为 HB0001/HB0002；旧库存量号是两位段（HB18/HB21/HB22 等，修复前 `%02d` 规则与种子撞 `uk_code` 必现 500），与新号形状不同、永不冲突。

### POST /api/waitlist/{id}/cancel
→ 200 更新后的候补对象（已作废）。错误：`BAD_STATUS` / `NOT_FOUND`。

**兑现无前端接口**：退票/取消/超时释放区间时后端自动完成（见 1.4-5）。

---

## 6. 常用乘车人（4 个，需登录）

### GET /api/passengers
→ 200 `[ { "id": "1", "name": "张晓", "type": "居民身份证", "idno": "330102199805121234",
  "phone": "13800138000", "self": true, "idMasked": "3301**********1234", "phoneMasked": "138****8000" } ]`

### POST /api/passengers（新增）/ PUT /api/passengers/{id}（编辑）
请求 `{ "name", "type", "idno", "phone" }`（id 由路径或 body 提供）
→ 200 保存后的乘车人。错误：`BAD_PAX`（姓名必填 / 证件 18 位末位可 X / 手机 11 位）、`NOT_FOUND`。

### DELETE /api/passengers/{id}
→ 200 `{ "ok": true }`。错误：`SELF_PAX`（本人乘车人不能删）、`NOT_FOUND`。

---

## 7. 管理端（6 个，仅 admin）

### GET /api/admin/trains
→ 200 全部车次（含已停运）：`[ { no, status, stops, price } ]`

### POST /api/admin/trains（新增）/ PUT /api/admin/trains/{no}（编辑）
请求：
```json
{ "no": "G5", "stops": [ { "name": "北京", "arr": null, "dep": "08:00" }, { "name": "济南", "arr": "09:30", "dep": "09:33" } ],
  "price": { "二等座": [184.5], "一等座": [295.0], "商务座": [553.0] } }
```
校验：车次号 ≤8 字符；≥2 站，站名限演示站表（北京/济南/南京/上海）、不重复且按线路方向排列；时刻 HH:mm（首站无到达、末站无出发）；票价数组长度=站数−1 且非负。
**POST（新增）遇已存在车次号 → `BAD_TRAIN`（“车次号已存在，请改用编辑。”），绝不静默覆盖**；PUT（编辑）只更新已存在车次（不存在 → `NOT_FOUND`），全删重插经停/票价。
→ 200 保存后的车次。错误：`BAD_TRAIN`（message 直接展示）。

### POST /api/admin/trains/{no}/status
请求 `{ "status": "已停运" }`（或 "运营中"）→ 200 更新后的车次。
停运后乘客查票不再返回该车次，已售票不受影响。

### GET /api/admin/orders?q=张&status=已支付&date=2026-12-08
→ 200 **全部用户**订单数组（字段同"我的订单"；q 匹配订单号/用户名/乘车人姓名；date 为下单日期）。详情只读，无退款/改签操作。

### GET /api/admin/seat-occupancy?trainNo=G1&date=2026-12-08&cls=二等座（答辩核心证据）
→ 200：
```json
{ "segs": [ { "i": 0, "from": "北京", "to": "济南" }, ... ],
  "rows": [ { "seat": "05A", "car": "3车", "used": 3, "cells": [
      { "type": "rec", "rec": { "s": 0, "e": 1, "by": "张*", "order": "1023", "orderId": "HT202612081023", "status": "已支付" },
        "span": 1, "dead": false, "fromName": "北京", "toName": "济南" },
      { "type": "cont", "from": "济南", "dead": false },
      { "type": "none" } ] } ] }
```
- `rec`：记录起始段（`span>1` 显示"跨 N 段"；`dead=true` 已退/已取消/已改签灰线）
- `cont`：跨段记录的后续段（显示"↳ 同上"）
- `none`：无人占用（显示 —）
- `used`：该座位生效占用数（口径与座位图一致）
- 同区段有已释放记录与新订单时，优先返回生效记录

### GET /api/admin/dashboard
→ 200：
```json
{ "kpis": [ { "k": "今日销售额", "v": "¥1862.50", "s": "较昨日 +12.4%" }, ... 4 项 ],
  "heat": { "trains": ["G1","G9","D3"], "days": ["2026-12-08", ... 7 天],
            "rows": [[86, 92, ... 7 个], ... 每车次一行] },
  "top": [ ["北京 → 上海", 428], ... 前 5 ],
  "todayOrders": [ 订单 × 5（可下钻详情） ] }
```
KPI：今日销售额 / 今日订单数 / 今日平均上座率 / 候补兑现率（真实口径：已支付+已乘车）。

---

## 8. 健康检查（1 个，公开）

### GET /api/health
→ 200 `{ "status": "ok", "db": "8.0.46", "orders": 19 }`（DB 不可达时 `status: "degraded"`，HTTP 仍 200）

---

## 9. 定时任务（无接口）

`SweepService` 每 30 秒：①过期待支付→已取消+释放区间+触发候补 ②候补过期→已作废 ③已支付且开车超 1 小时→已乘车。每单独立事务，失败不影响其他订单。前端无需轮询。

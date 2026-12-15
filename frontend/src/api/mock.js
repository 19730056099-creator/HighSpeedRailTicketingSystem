/* =====================================================================
   演示数据层（第一版：无后端，数据存 localStorage，刷新不丢）
   - 所有业务规则与 design/PRD.md 一致：分段复用、区间票价、退票分档、
     30 分钟支付超时、候补按顺序自动兑现。
   - 每次调用都从 localStorage 重读，保证两个窗口抢同一座位时能看到
     对方的最新占用（并发冲突演示的数据基础；真实并发安全由后端事务保证）。
   - 后端就绪后：api/index.js 换成真实 fetch，本文件整体退役。
   ===================================================================== */
import { STATIONS, CLASSES, pad, fmtDate, fmtDT, maskName, departTs } from '../utils.js'
import { SEAT_ROWS, round2, intervalConflict, isActiveRec, seatFree, priceOf, refundTier, seatList, seatCar, fullSeat } from '../rules.js'

const KEY = 'hsr-demo-db-v1'

export class ApiError extends Error {
  constructor(code, message, data) { super(message); this.code = code; this.data = data }
}

/* ---------------- 密码：加盐哈希（演示用 SHA-256，真实系统由后端强制） ---------------- */
async function hashText(text) {
  if (globalThis.crypto && crypto.subtle) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
    return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('')
  }
  let h = 5381 // 非安全上下文兜底（演示用）
  for (let i = 0; i < text.length; i++) h = ((h * 33) ^ text.charCodeAt(i)) >>> 0
  return 'djb2-' + h.toString(16)
}

/* ---------------- 种子数据（移植自 design/ui-prototype.html，日期按首次打开时刻生成） ---------------- */
function T(no, t, p, status) {
  return {
    no, status: status || '运营中',
    stops: STATIONS.map((name, i) => ({ name, arr: t[i][0], dep: t[i][1] })),
    price: { '二等座': p[0], '一等座': p[1], '商务座': p[2] }
  }
}
const TRAIN_SEED = [
  T('G1', [[null, '08:00'], ['09:32', '09:35'], ['11:58', '12:02'], ['13:28', null]],
    [[184.5, 259.0, 219.0], [295.0, 414.0, 350.0], [553.0, 776.5, 656.5]]),
  T('G9', [[null, '09:15'], ['10:48', '10:52'], ['13:20', '13:25'], ['14:40', null]],
    [[188.0, 262.0, 225.0], [300.0, 420.0, 352.0], [560.0, 780.0, 660.0]]),
  T('D3', [[null, '10:05'], ['11:52', '11:58'], ['14:20', '14:26'], ['16:20', null]],
    [[152.0, 214.0, 180.0], [240.0, 338.0, 285.0], [440.0, 620.0, 520.0]]),
  T('G2', [[null, '14:00'], ['15:33', '15:36'], ['18:02', '18:06'], ['19:30', null]],
    [[184.5, 259.0, 219.0], [295.0, 414.0, 350.0], [553.0, 776.5, 656.5]], '已停运')
]

function freshSeed() {
  const now = Date.now()
  const today = fmtDate(now)
  const hoursLater = h => now + h * 3600000
  const db = {
    v: 1,
    trains: JSON.parse(JSON.stringify(TRAIN_SEED)),
    occ: {},
    orders: [],
    wl: [],
    paxs: [
      { id: 'p1', owner: 'passenger', name: '张晓', idno: '330102199805121234', phone: '13800138000', type: '居民身份证', self: true },
      { id: 'p2', owner: 'passenger', name: '李梅', idno: '320102199911083456', phone: '13912345678', type: '居民身份证', self: false },
      { id: 'p3', owner: 'passenger', name: '王强', idno: '110105200103074321', phone: '13600001111', type: '居民身份证', self: false }
    ],
    users: [
      { username: 'passenger', name: '张晓', role: 'passenger', salt: 'demo-salt-p', hash: null },
      { username: 'admin', name: '王管理', role: 'admin', salt: 'demo-salt-a', hash: null }
    ],
    seq: { order: 11, wl: 23 },
    demo: { conflictArmed: false }
  }
  const trainByNo = no => db.trains.find(t => t.no === no)

  /* 其他乘客的订单（管理端可见；乘客端不可见）——占用表"分段复用"证据来自这里 */
  const others = [
    { no: '1023', train: 'G1', cls: '二等座', seat: '05A', a: 0, b: 1, st: '已支付', name: '张三' },
    { no: '1024', train: 'G1', cls: '二等座', seat: '05A', a: 1, b: 2, st: '已支付', name: '李四' },
    { no: '1025', train: 'G1', cls: '二等座', seat: '05A', a: 2, b: 3, st: '已支付', name: '王五' },
    { no: '1026', train: 'G1', cls: '二等座', seat: '05B', a: 1, b: 3, st: '已支付', name: '赵六' },
    { no: '1027', train: 'G1', cls: '二等座', seat: '05C', a: 0, b: 1, st: '已退票', name: '刘七' },
    { no: '1028', train: 'G1', cls: '二等座', seat: '06A', a: 2, b: 3, st: '已支付', name: '陈八' },
    { no: '1029', train: 'G1', cls: '二等座', seat: '07B', a: 0, b: 2, st: '已支付', name: '周九' },
    { no: '1030', train: 'G1', cls: '一等座', seat: '02A', a: 1, b: 3, st: '已支付', name: '吴十' },
    { no: '1031', train: 'G1', cls: '商务座', seat: '01B', a: 0, b: 2, st: '已支付', name: '郑一' },
    { no: '1032', train: 'G9', cls: '二等座', seat: '05A', a: 0, b: 2, st: '已支付', name: '孙二' },
    { no: '1033', train: 'D3', cls: '二等座', seat: '06C', a: 1, b: 3, st: '已支付', name: '马三' }
  ]
  others.forEach(r => {
    const tr = trainByNo(r.train)
    const departAt = departTs(today, tr, r.a)
    const createdAt = now - 86400000
    const amount = priceOf(tr, r.cls, r.a, r.b)
    const tier = refundTier(departAt, createdAt + 40 * 60000)
    const o = {
      id: 'HT' + today.replace(/-/g, '') + r.no, user: 'other', trainNo: tr.no, cls: r.cls,
      seats: [r.seat], a: r.a, b: r.b, status: r.st, departAt, createdAt, expireAt: createdAt + 30 * 60000,
      amount, pax: [r.name], paxIds: [], refundFee: null, refundTierLabel: null, rebook: null,
      ops: [{ at: createdAt, text: '提交订单' }, { at: createdAt + 3 * 60000, text: '模拟支付成功' }]
    }
    if (r.st === '已退票') {
      o.refundFee = round2(amount * tier.rate)
      o.refundTierLabel = tier.label
      o.ops.push({ at: createdAt + 40 * 60000, text: '退票成功，区间已释放' })
    }
    db.orders.push(o)
  })

  /* 演示乘客本人的订单（移植原型 orderSeed） */
  const mine = [
    { train: 'G1', cls: '二等座', seat: '05D', a: 0, b: 2, st: '待支付', h: 52, createdMin: -5 },
    { train: 'G1', cls: '二等座', seat: '05A', a: 0, b: 1, st: '已支付', h: 264 },
    { train: 'G9', cls: '一等座', seat: '03B', a: 0, b: 3, st: '已支付', h: 100 },
    { train: 'D3', cls: '二等座', seat: '07C', a: 0, b: 2, st: '已支付', h: 40 },
    { train: 'G1', cls: '商务座', seat: '01A', a: 2, b: 3, st: '已支付', h: 12 },
    { train: 'G1', cls: '二等座', seat: '08B', a: 0, b: 3, st: '已乘车', h: -72 },
    { train: 'G9', cls: '二等座', seat: '09A', a: 0, b: 1, st: '已退票', h: 30 },
    { train: 'G1', cls: '二等座', seat: '10C', a: 1, b: 3, st: '已取消', h: 60 }
  ]
  mine.forEach((r, i) => {
    const tr = trainByNo(r.train)
    const departAt = hoursLater(r.h)
    const createdAt = now + (r.createdMin != null ? r.createdMin : -2880) * 60000
    const amount = priceOf(tr, r.cls, r.a, r.b)
    const paxName = i % 2 === 0 ? '张晓' : '李梅'
    const tier = refundTier(departAt, createdAt + 40 * 60000)
    const o = {
      id: 'HT' + today.replace(/-/g, '') + pad(i + 1) + '23', user: 'passenger', trainNo: tr.no, cls: r.cls,
      seats: [r.seat], a: r.a, b: r.b, status: r.st, departAt, createdAt, expireAt: createdAt + 30 * 60000,
      amount, pax: [paxName], paxIds: [i % 2 === 0 ? 'p1' : 'p2'], refundFee: null, refundTierLabel: null, rebook: null,
      ops: [{ at: createdAt, text: '提交订单' }]
    }
    if (r.st !== '待支付') o.ops.push({ at: createdAt + 3 * 60000, text: '模拟支付成功' })
    if (r.st === '已退票') {
      o.refundFee = round2(amount * tier.rate)
      o.refundTierLabel = tier.label
      o.ops.push({ at: createdAt + 40 * 60000, text: '退票成功，区间已释放' })
    }
    if (r.st === '已取消') o.ops.push({ at: o.expireAt, text: '订单超时未支付，自动取消' })
    if (r.st === '已乘车') o.ops.push({ at: departAt + 3600000, text: '已乘车' })
    db.orders.push(o)
  })

  /* 区间占用记录由订单统一派生（占用表与座位图同源，不再有两套数据） */
  db.orders.forEach(o => {
    const date = fmtDate(o.departAt)
    const key = o.trainNo + '|' + o.cls + '|' + date
    const bucket = (db.occ[key] = db.occ[key] || {})
    o.seats.forEach(s => {
      (bucket[s] = bucket[s] || []).push({
        s: o.a, e: o.b, by: maskName(o.pax[0]), order: o.id.slice(-4), orderId: o.id, status: o.status
      })
    })
  })

  /* 候补种子 */
  db.wl = [
    { id: 'HB21', owner: 'passenger', from: '北京', to: '上海', date: fmtDate(hoursLater(48)), cls: '二等座',
      deadline: hoursLater(24), created: hoursLater(-2), status: '排队中', orderId: null },
    { id: 'HB22', owner: 'passenger', from: '济南', to: '南京', date: fmtDate(hoursLater(72)), cls: '一等座',
      deadline: hoursLater(36), created: hoursLater(-8), status: '已作废', orderId: null }
  ]
  return db
}

/* ---------------- 存取 ---------------- */
async function ensureDb() {
  let db = null
  try { db = JSON.parse(localStorage.getItem(KEY)) } catch (e) { /* 损坏则重建 */ }
  if (!db || db.v !== 1) {
    db = freshSeed()
    for (const u of db.users) u.hash = await hashText(u.salt + '123456')
    save(db)
  }
  return db
}
function save(db) { localStorage.setItem(KEY, JSON.stringify(db)) }
export async function resetAll() { localStorage.removeItem(KEY) }

const occKey = (no, cls, date) => no + '|' + cls + '|' + date
/* 订单对外返回时附带区间站名，列表页不用再逐条查车次 */
function withNames(db, o) {
  const t = trainByNo(db, o.trainNo)
  const j = JSON.parse(JSON.stringify(o))
  if (t) { j.fromName = t.stops[o.a].name; j.toName = t.stops[o.b].name }
  return j
}
const recsOf = (db, no, cls, date, seat) => ((db.occ[occKey(no, cls, date)] || {})[seat] || [])
const trainByNo = (db, no) => db.trains.find(t => t.no === no)
const orderById = (db, id) => db.orders.find(o => o.id === id)
const needTrain = (db, no) => {
  const t = trainByNo(db, no)
  if (!t) throw new ApiError('NOT_FOUND', '车次不存在：' + no)
  return t
}
const needOrder = (db, id) => {
  const o = orderById(db, id)
  if (!o) throw new ApiError('NOT_FOUND', '订单不存在：' + id)
  return o
}

/* ---------------- 认证 ---------------- */
export async function login(username, pwd) {
  const db = await ensureDb()
  const u = db.users.find(x => x.username === username)
  if (!u || u.hash !== await hashText(u.salt + pwd)) throw new ApiError('BAD_LOGIN', '账号或密码不正确。')
  return { username: u.username, name: u.name, role: u.role }
}
export async function register(username, pwd) {
  const db = await ensureDb()
  if (db.users.some(x => x.username === username)) throw new ApiError('DUP_USER', '该账号已被注册，请换一个。')
  const salt = 'salt-' + Math.random().toString(36).slice(2, 10)
  db.users.push({ username, name: username, role: 'passenger', salt, hash: await hashText(salt + pwd) })
  save(db)
  return { username, name: username, role: 'passenger' }
}

/* ---------------- 查票 / 车次 ---------------- */
export async function searchTrains({ from, to, date }) {
  const db = await ensureDb()
  const a = STATIONS.indexOf(from), b = STATIONS.indexOf(to)
  if (a < 0 || b < 0 || a >= b) throw new ApiError('BAD_QUERY', '暂时只支持"北京→济南→南京→上海"方向的查询（演示数据）')
  const list = []
  for (const t of db.trains.filter(x => x.status === '运营中')) {
    /* BUG-02：只返回经停覆盖查询区间的车次（按车次自身站序匹配站名，
       管理员新增的短途/自定义经停车次不会越界，也不冒充全程车） */
    const ia = t.stops.findIndex(s => s.name === from)
    const ib = t.stops.findIndex(s => s.name === to)
    if (ia < 0 || ib <= ia) continue
    list.push({
      no: t.no, status: t.status, stops: t.stops, price: t.price, a: ia, b: ib,
      priceByCls: Object.fromEntries(CLASSES.map(c => [c, priceOf(t, c, ia, ib)])),
      freeByCls: Object.fromEntries(CLASSES.map(c => [c, seatList(c).filter(s => seatFree(recsOf(db, t.no, c, date, s), ia, ib)).length]))
    })
  }
  return { a, b, date, list }
}
export async function trainDetail(no) {
  const db = await ensureDb()
  return JSON.parse(JSON.stringify(needTrain(db, no)))
}
export async function classAvailability({ trainNo, date, a, b }) {
  const db = await ensureDb()
  needTrain(db, trainNo)
  return Object.fromEntries(CLASSES.map(c => [c, {
    price: priceOf(trainByNo(db, trainNo), c, a, b),
    free: seatList(c).filter(s => seatFree(recsOf(db, trainNo, c, date, s), a, b)).length
  }]))
}
export async function seatMap({ trainNo, cls, a, b, date }) {
  const db = await ensureDb()
  const t = needTrain(db, trainNo)
  const seats = seatList(cls).map(code => {
    const recs = recsOf(db, trainNo, cls, date, code)
    const free = seatFree(recs, a, b)
    let tip
    if (!recs.length) tip = `座位 ${code}：全程可售`
    else {
      const lines = recs.map(r => `${t.stops[r.s].name}→${t.stops[r.e].name}：${r.by}（${r.status}）`)
      tip = (free ? '你选的区间可售\n' : '你选的区间已被占用\n') + lines.join('\n')
    }
    return { code, free, tip }
  })
  return { car: seatCar(cls), rows: SEAT_ROWS[cls], seats, date }
}

/* ---------------- 下单 / 支付 / 取消 ---------------- */
function pushOcc(db, o, status) {
  const key = occKey(o.trainNo, o.cls, fmtDate(o.departAt))
  const bucket = (db.occ[key] = db.occ[key] || {})
  o.seats.forEach(s => {
    (bucket[s] = bucket[s] || []).push({
      s: o.a, e: o.b, by: maskName(o.pax[0]), order: o.id.slice(-4), orderId: o.id, status
    })
  })
}
function markOcc(db, o, fromStatus, toStatus) {
  const key = occKey(o.trainNo, o.cls, fmtDate(o.departAt))
  const bucket = db.occ[key] || {}
  o.seats.forEach(s => (bucket[s] || []).forEach(r => {
    if (r.orderId === o.id && (!fromStatus || r.status === fromStatus)) r.status = toStatus
  }))
}
function newOrderId(db) {
  return 'HT' + fmtDate(Date.now()).replace(/-/g, '') + pad(db.seq.order++) + '23'
}

export async function createOrder({ username, trainNo, date, a, b, cls, seats, paxIds }) {
  const db = await ensureDb()
  const t = needTrain(db, trainNo)
  if (t.status !== '运营中') throw new ApiError('TRAIN_STOPPED', '该车次已停运，无法购票。')
  const paxs = db.paxs.filter(p => p.owner === username && paxIds.includes(p.id))
  if (!seats.length || !paxs.length || seats.length !== paxs.length)
    throw new ApiError('BAD_ORDER', '请为每位乘车人各选一个座位。')
  if (new Set(seats).size !== seats.length) throw new ApiError('BAD_ORDER', '座位重复，请重新选择。')

  /* 演示开关：模拟提交瞬间被他人抢走（仅开发模式可触发） */
  if (db.demo.conflictArmed) {
    db.demo.conflictArmed = false
    const taken = seats[0]
    const key = occKey(trainNo, cls, date)
    const bucket = (db.occ[key] = db.occ[key] || {})
    ;(bucket[taken] = bucket[taken] || []).push({ s: a, e: b, by: '他*', order: '9001', orderId: 'HT' + date.replace(/-/g, '') + '9001', status: '已支付' })
    save(db)
    throw new ApiError('SEAT_CONFLICT', '抢座失败：该区间已被占用，请重新选座', {
      seat: fullSeat(cls, taken), from: t.stops[a].name, to: t.stops[b].name, order: '#9001'
    })
  }

  /* 提交瞬间逐座校验区间冲突（真实系统由后端事务 + 行锁保证） */
  for (const s of seats) {
    const recs = recsOf(db, trainNo, cls, date, s)
    if (!seatFree(recs, a, b)) {
      const hit = recs.filter(isActiveRec).find(r => intervalConflict(r.s, r.e, a, b))
      throw new ApiError('SEAT_CONFLICT', '该座位这段区间刚被买走，请重新选座', {
        seat: fullSeat(cls, s), from: t.stops[a].name, to: t.stops[b].name, order: '#' + hit.order
      })
    }
  }
  const now = Date.now()
  const o = {
    id: newOrderId(db), user: username, trainNo, cls, seats: [...seats], a, b,
    status: '待支付', departAt: departTs(date, t, a), createdAt: now, expireAt: now + 30 * 60000,
    amount: round2(priceOf(t, cls, a, b) * paxs.length),
    pax: paxs.map(p => p.name), paxIds: paxs.map(p => p.id),
    refundFee: null, refundTierLabel: null, rebook: null,
    ops: [{ at: now, text: '提交订单' }]
  }
  db.orders.unshift(o)
  pushOcc(db, o, '待支付')
  save(db)
  return JSON.parse(JSON.stringify(o))
}

export async function getOrder(id) {
  const db = await ensureDb()
  const o = needOrder(db, id)
  const paxDetails = o.pax.map((name, i) => {
    const p = db.paxs.find(x => x.id === o.paxIds[i]) || db.paxs.find(x => x.name === name)
    return { name, idMasked: p ? p.idno.slice(0, 4) + '**********' + p.idno.slice(-4) : '' }
  })
  return { ...withNames(db, o), paxDetails }
}

export async function myOrders({ username, status, from, to }) {
  const db = await ensureDb()
  return db.orders
    .filter(o => o.user === username)
    .filter(o => !status || status === '全部' || o.status === status)
    .filter(o => {
      const d = fmtDate(o.departAt)
      return (!from || d >= from) && (!to || d <= to)
    })
    .sort((x, y) => y.createdAt - x.createdAt)
    .map(o => withNames(db, o))
}

/* 超时/取消：订单转已取消 + 释放区间 + 触发候补兑现 */
function doExpire(db, o, reason) {
  o.status = '已取消'
  markOcc(db, o, '待支付', '已取消')
  o.ops.push({ at: Date.now(), text: reason || '订单超时未支付，自动取消' })
}
function releaseAndFulfill(db, o) {
  return tryFulfill(db, o.trainNo, o.cls, fmtDate(o.departAt), o.a, o.b)
}

export async function payOrder(id) {
  const db = await ensureDb()
  const o = needOrder(db, id)
  if (o.status === '已支付') throw new ApiError('ALREADY_PAID', '该订单已支付，请勿重复支付。')
  if (o.status !== '待支付') throw new ApiError('ORDER_CANCELLED', '该订单已取消，不能再支付。')
  if (Date.now() >= o.expireAt) {
    doExpire(db, o)
    const fulfilled = releaseAndFulfill(db, o)
    save(db)
    throw new ApiError('ORDER_EXPIRED', '订单已超时，无法支付', { fulfilled })
  }
  o.status = '已支付'
  markOcc(db, o, '待支付', '已支付')
  o.ops.push({ at: Date.now(), text: '模拟支付成功' })
  save(db)
  return JSON.parse(JSON.stringify(o))
}

export async function cancelOrder(id) {
  const db = await ensureDb()
  const o = needOrder(db, id)
  if (o.status !== '待支付') throw new ApiError('BAD_STATUS', '只有待支付订单可以取消。')
  doExpire(db, o, '用户取消订单，区间已释放')
  const fulfilled = releaseAndFulfill(db, o)
  save(db)
  return { order: JSON.parse(JSON.stringify(o)), fulfilled }
}

/* ---------------- 退票 ---------------- */
export async function refundQuote(id) {
  const db = await ensureDb()
  const o = needOrder(db, id)
  if (o.status !== '已支付') throw new ApiError('BAD_STATUS', '只有已支付订单可以退票。')
  /* Q1 拍板（2026-12-08）：开车后不可退票，与后端 RefundService 同口径 */
  if (o.departAt <= Date.now()) throw new ApiError('BAD_STATUS', '列车已发车，不能退票。')
  const tier = refundTier(o.departAt)
  const fee = round2(o.amount * tier.rate)
  return { order: JSON.parse(JSON.stringify(o)), tier, fee, back: round2(o.amount - fee), hours: Math.max(0, (o.departAt - Date.now()) / 3600000) }
}
export async function refundOrder(id) {
  const db = await ensureDb()
  const q = await refundQuote(id)
  const o = needOrder(db, id)
  o.status = '已退票'
  o.refundFee = q.fee
  o.refundTierLabel = q.tier.label
  markOcc(db, o, null, '已退票')
  o.ops.push({ at: Date.now(), text: '退票成功，区间已释放' })
  const fulfilled = releaseAndFulfill(db, o)
  save(db)
  return { order: JSON.parse(JSON.stringify(o)), fee: q.fee, back: q.back, tier: q.tier, fulfilled }
}

/* ---------------- 改签（正式版：重新选座，释放原区间、占用新区间，差价多退少补） ---------------- */
export async function rebookOptions(id) {
  const db = await ensureDb()
  const o = needOrder(db, id)
  if (o.status !== '已支付') throw new ApiError('BAD_STATUS', '只有已支付订单可以改签。')
  const count = o.pax.length
  const ot = trainByNo(db, o.trainNo)
  /* BUG-10：与查票页 BUG-02 同一手法——候选车次必须自身经停覆盖原区间，
     且原上/下车站序处的站名一致；短途/自定义经停车次不越界、不冒充原区间 */
  const alts = db.trains.filter(t => t.status === '运营中' && t.no !== o.trainNo &&
    t.stops.length > o.b && t.stops[o.a].name === ot.stops[o.a].name && t.stops[o.b].name === ot.stops[o.b].name).map(t => {
    const price = priceOf(t, o.cls, o.a, o.b)
    return { train: JSON.parse(JSON.stringify(t)), price, diff: round2(price * count - o.amount) }
  })
  return { order: withNames(db, o), alts }
}
export async function rebookOrder(id, { trainNo, seats }) {
  const db = await ensureDb()
  const o = needOrder(db, id)
  if (o.status !== '已支付') throw new ApiError('BAD_STATUS', '只有已支付订单可以改签。')
  const nt = needTrain(db, trainNo)
  if (nt.status !== '运营中') throw new ApiError('TRAIN_STOPPED', '新车次已停运，无法改签。')
  /* BUG-10 兜底：新车次必须覆盖原区间且站名一致，防止绕过候选列表直接提交短途车次 */
  const ot = trainByNo(db, o.trainNo)
  if (nt.stops.length <= o.b || (ot && (nt.stops[o.a].name !== ot.stops[o.a].name || nt.stops[o.b].name !== ot.stops[o.b].name)))
    throw new ApiError('BAD_TRAIN', '新车次不经过原乘车区间，请返回改签列表重新选择。')
  if (!seats.length || seats.length !== o.pax.length || new Set(seats).size !== seats.length)
    throw new ApiError('BAD_ORDER', '请为每位乘车人各选一个座位。')
  const date = fmtDate(o.departAt)
  for (const s of seats) {
    const recs = recsOf(db, trainNo, o.cls, date, s)
    if (!seatFree(recs, o.a, o.b)) {
      const hit = recs.filter(isActiveRec).find(r => intervalConflict(r.s, r.e, o.a, o.b))
      throw new ApiError('SEAT_CONFLICT', '该座位这段区间刚被买走，请重新选座', {
        seat: fullSeat(o.cls, s), from: nt.stops[o.a].name, to: nt.stops[o.b].name, order: '#' + hit.order
      })
    }
  }
  const oldTrain = o.trainNo
  const newAmount = round2(priceOf(nt, o.cls, o.a, o.b) * o.pax.length)
  const diff = round2(newAmount - o.amount)
  markOcc(db, o, null, '已改签') // 释放原车次区间（占用表灰线标「已改签」，BUG-08：对齐后端 RebookService 与答辩台词）
  o.trainNo = nt.no
  o.seats = [...seats]
  o.amount = newAmount
  o.departAt = departTs(date, nt, o.a)
  o.rebook = { fromTrain: oldTrain, diff, at: Date.now() }
  pushOcc(db, o, '已支付')
  o.ops.push({ at: Date.now(), text: `改签成功：${oldTrain} → ${nt.no}，${diff > 0 ? '补差价 ¥' + diff.toFixed(2) : diff < 0 ? '退还差价 ¥' + (-diff).toFixed(2) : '无差价'}（模拟支付）` })
  save(db)
  return { order: JSON.parse(JSON.stringify(o)), diff }
}

/* ---------------- 候补 ---------------- */
function wlWithPos(db, list) {
  const queued = db.wl.filter(w => w.status === '排队中').sort((a, b) => a.created - b.created)
  return list.map(w => ({ ...JSON.parse(JSON.stringify(w)), pos: w.status === '排队中' ? queued.findIndex(x => x.id === w.id) + 1 : null }))
}
export async function myWaitlist(username) {
  const db = await ensureDb()
  return wlWithPos(db, db.wl.filter(w => w.owner === username).sort((a, b) => b.created - a.created))
}
export async function submitWaitlist({ username, from, to, date, cls, deadline }) {
  const db = await ensureDb()
  const a = STATIONS.indexOf(from), b = STATIONS.indexOf(to)
  if (a < 0 || b < 0 || a >= b) throw new ApiError('BAD_QUERY', '出发站必须在到达站之前')
  const dl = new Date(deadline + 'T23:59:00').getTime()
  if (dl <= Date.now()) throw new ApiError('BAD_DEADLINE', '候补截止时间已过，请重新选择。')
  const w = {
    id: 'HB' + pad(db.seq.wl++), owner: username, from, to, date, cls,
    deadline: dl, created: Date.now(), status: '排队中', orderId: null
  }
  db.wl.unshift(w)
  save(db)
  return wlWithPos(db, [w])[0]
}
export async function cancelWaitlist(id) {
  const db = await ensureDb()
  const w = db.wl.find(x => x.id === id)
  if (!w || w.status !== '排队中') throw new ApiError('BAD_STATUS', '该候补不在排队中，无法取消。')
  w.status = '已作废'
  save(db)
  return JSON.parse(JSON.stringify(w))
}
/* 区间释放后按登记顺序自动兑现（PRD F7） */
function tryFulfill(db, trainNo, cls, date, a, b) {
  const t = trainByNo(db, trainNo)
  if (!t) return []
  const from = t.stops[a].name, to = t.stops[b].name
  const queued = db.wl
    .filter(w => w.status === '排队中' && w.cls === cls && w.from === from && w.to === to && w.date === date && w.deadline > Date.now())
    .sort((x, y) => x.created - y.created)
  if (!queued.length) return []
  const w = queued[0]
  const seat = seatList(cls).find(s => seatFree(recsOf(db, trainNo, cls, date, s), a, b))
  if (!seat) return []
  const owner = db.users.find(u => u.username === w.owner)
  const selfPax = db.paxs.find(p => p.owner === w.owner && p.self)
  const now = Date.now()
  const o = {
    id: newOrderId(db), user: w.owner, trainNo, cls, seats: [seat], a, b,
    status: '待支付', departAt: departTs(date, t, a), createdAt: now, expireAt: now + 30 * 60000,
    amount: priceOf(t, cls, a, b), pax: [selfPax ? selfPax.name : (owner ? owner.name : w.owner)],
    paxIds: selfPax ? [selfPax.id] : [], refundFee: null, refundTierLabel: null, rebook: null,
    ops: [{ at: now, text: '候补兑现，系统自动生成订单' }]
  }
  db.orders.unshift(o)
  pushOcc(db, o, '待支付')
  w.status = '已兑现'
  w.orderId = o.id
  return [{ wl: JSON.parse(JSON.stringify(w)), order: JSON.parse(JSON.stringify(o)) }]
}

/* ---------------- 常用乘车人 ---------------- */
export async function listPax(username) {
  const db = await ensureDb()
  return db.paxs.filter(p => p.owner === username).map(p => JSON.parse(JSON.stringify(p)))
}
export async function savePax({ username, id, name, idno, phone, type }) {
  const db = await ensureDb()
  if (!name || !name.trim()) throw new ApiError('BAD_PAX', '请填写姓名。')
  if (type === '居民身份证' && !/^\d{17}[\dXx]$/.test(idno)) throw new ApiError('BAD_PAX', '居民身份证号应为 18 位（最后一位可为 X）。')
  if (!/^1\d{10}$/.test(phone)) throw new ApiError('BAD_PAX', '手机号应为 11 位数字。')
  let p
  if (id) {
    p = db.paxs.find(x => x.id === id && x.owner === username)
    if (!p) throw new ApiError('NOT_FOUND', '乘车人不存在。')
    Object.assign(p, { name: name.trim(), idno, phone, type })
  } else {
    p = { id: 'p' + Date.now(), owner: username, name: name.trim(), idno, phone, type, self: false }
    db.paxs.push(p)
  }
  save(db)
  return JSON.parse(JSON.stringify(p))
}
export async function deletePax(id) {
  const db = await ensureDb()
  const p = db.paxs.find(x => x.id === id)
  if (!p) throw new ApiError('NOT_FOUND', '乘车人不存在。')
  if (p.self) throw new ApiError('SELF_PAX', '本人乘车人信息不能删除。')
  db.paxs = db.paxs.filter(x => x.id !== id)
  save(db)
}

/* ---------------- 管理端 ---------------- */
export async function adminTrains() {
  const db = await ensureDb()
  return JSON.parse(JSON.stringify(db.trains))
}
export async function saveTrain({ no, stops, price }) {
  const db = await ensureDb()
  if (!no || !no.trim()) throw new ApiError('BAD_TRAIN', '请填写车次号。')
  no = no.trim().toUpperCase()
  if (stops.length < 2) throw new ApiError('BAD_TRAIN', '至少需要 2 个经停站。')
  for (const s of stops) if (!s.name || !s.name.trim()) throw new ApiError('BAD_TRAIN', '站名不能为空。')
  const hm = /^([01]\d|2[0-3]):[0-5]\d$/
  for (let i = 0; i < stops.length; i++) {
    if (i > 0 && !hm.test(stops[i].arr || '')) throw new ApiError('BAD_TRAIN', `第 ${i} 站到达时刻格式应为 HH:mm。`)
    if (i < stops.length - 1 && !hm.test(stops[i].dep || '')) throw new ApiError('BAD_TRAIN', `第 ${i} 站出发时刻格式应为 HH:mm。`)
  }
  for (const c of CLASSES) {
    const arr = price[c]
    if (!Array.isArray(arr) || arr.length !== stops.length - 1 || arr.some(x => !(x >= 0)))
      throw new ApiError('BAD_TRAIN', `${c} 票价应为 ${stops.length - 1} 段非负数字。`)
  }
  const exist = trainByNo(db, no)
  if (exist) { exist.stops = stops; exist.price = price }
  else db.trains.push({ no, status: '运营中', stops, price })
  save(db)
  return JSON.parse(JSON.stringify(trainByNo(db, no)))
}
export async function setTrainStatus(no, status) {
  const db = await ensureDb()
  const t = needTrain(db, no)
  t.status = status
  save(db)
  return JSON.parse(JSON.stringify(t))
}
export async function adminOrders({ q, status, date }) {
  const db = await ensureDb()
  return db.orders
    .filter(o => !q || o.id.includes(q) || o.pax.some(n => n.includes(q)) || o.user.includes(q))
    .filter(o => !status || status === '全部' || o.status === status)
    .filter(o => !date || fmtDate(o.createdAt) === date)
    .sort((x, y) => y.createdAt - x.createdAt)
    .map(o => withNames(db, o))
}
export async function seatOcc({ trainNo, date, cls }) {
  if (!trainNo) throw new ApiError('BAD_QUERY', '请先选择车次再查询。')
  const db = await ensureDb()
  const t = needTrain(db, trainNo)
  const segs = t.stops.slice(0, -1).map((s, i) => ({ i, from: s.name, to: t.stops[i + 1].name }))
  const rows = seatList(cls).map(seat => {
    const rs = recsOf(db, trainNo, cls, date, seat)
    const cells = segs.map(sg => {
      const covering = rs.filter(x => x.s <= sg.i && x.e >= sg.i + 1)
      if (!covering.length) return { type: 'none' }
      const r = covering.find(isActiveRec) || covering[0] // 同一区段既有已退记录又有新订单时，优先展示生效中的那条
      if (r.s !== sg.i) return { type: 'cont', from: t.stops[r.s].name, dead: !isActiveRec(r) }
      return { type: 'rec', rec: JSON.parse(JSON.stringify(r)), span: r.e - r.s, dead: !isActiveRec(r), fromName: t.stops[r.s].name, toName: t.stops[r.e].name }
    })
    return { seat, car: seatCar(cls), cells, used: rs.filter(isActiveRec).length }
  })
  return { segs, rows }
}
const HEAT = [
  [86, 92, 78, 95, 99, 64, 71],
  [74, 88, 91, 82, 96, 58, 66],
  [52, 67, 73, 69, 81, 44, 51]
]
export async function dashboard() {
  const db = await ensureDb()
  const paid = db.orders.filter(o => o.status === '已支付' || o.status === '已乘车')
  const total = paid.reduce((s, o) => s + o.amount, 0) + 18620.5
  const days = []
  for (let i = 0; i < 7; i++) days.push(fmtDate(Date.now() + i * 86400000))
  return {
    kpis: [
      { k: '今日销售额', v: '¥' + total.toFixed(2), s: '较昨日 +12.4%' },
      { k: '今日订单数', v: db.orders.length + 36 + ' 笔', s: '已支付 ' + (db.orders.filter(o => o.status === '已支付').length + 28) + ' 笔' },
      { k: '今日平均上座率', v: '81.6%', s: 'G1 最高 92%' },
      { k: '候补兑现率', v: '68.2%', s: '超时作废 6 单' }
    ],
    heat: { trains: ['G1', 'G9', 'D3'], days, rows: HEAT },
    top: [['北京 → 上海', 428], ['上海 → 北京', 356], ['北京 → 南京', 241], ['济南 → 南京', 178], ['南京 → 上海', 132]],
    todayOrders: db.orders.slice(0, 5).map(o => withNames(db, o))
  }
}

/* ---------------- 全局巡检：支付超时 + 候补截止时间 ---------------- */
export async function sweep() {
  const db = await ensureDb()
  const now = Date.now()
  const expired = db.orders.filter(o => o.status === '待支付' && o.expireAt <= now)
  const fulfilled = []
  expired.forEach(o => { doExpire(db, o); fulfilled.push(...releaseAndFulfill(db, o)) })
  const voided = db.wl.filter(w => w.status === '排队中' && w.deadline <= now)
  voided.forEach(w => { w.status = '已作废' })
  if (expired.length || voided.length) save(db)
  return { expired: expired.map(o => JSON.parse(JSON.stringify(o))), voided, fulfilled }
}

/* ---------------- 演示开关（仅开发模式由 api 层暴露） ---------------- */
export async function armConflict() {
  const db = await ensureDb()
  db.demo.conflictArmed = true
  save(db)
}
export async function demoTimeout(orderId) {
  const db = await ensureDb()
  const o = orderId ? orderById(db, orderId) : db.orders.find(x => x.status === '待支付')
  if (!o || o.status !== '待支付') throw new ApiError('DEMO', '当前没有待支付订单，请先提交订单进入支付页。')
  o.expireAt = Date.now() - 1000
  save(db)
  await sweep()
  return o.id
}
export async function demoFulfill() {
  const db = await ensureDb()
  const w = db.wl.filter(x => x.status === '排队中').sort((a, b) => a.created - b.created)[0]
  if (!w) throw new ApiError('DEMO', '当前没有排队中的候补，请先登记候补。')
  const a = STATIONS.indexOf(w.from), b = STATIONS.indexOf(w.to)
  /* 找一条真实存在的同区间已支付订单来退；没有就造一条"其他乘客"的订单再退，走真实退票→兑现链路 */
  let target = db.orders.find(o => o.status === '已支付' && o.cls === w.cls && fmtDate(o.departAt) === w.date &&
    trainByNo(db, o.trainNo) && trainByNo(db, o.trainNo).stops[o.a].name === w.from && trainByNo(db, o.trainNo).stops[o.b].name === w.to)
  if (!target) {
    for (const t of db.trains.filter(x => x.status === '运营中')) {
      const seat = seatList(w.cls).find(s => seatFree(recsOf(db, t.no, w.cls, w.date, s), a, b))
      if (!seat) continue
      const now = Date.now()
      target = {
        id: newOrderId(db), user: 'other', trainNo: t.no, cls: w.cls, seats: [seat], a, b,
        status: '已支付', departAt: departTs(w.date, t, a), createdAt: now - 3600000, expireAt: now + 1800000,
        amount: priceOf(t, w.cls, a, b), pax: ['其他乘客'], paxIds: [], refundFee: null, refundTierLabel: null, rebook: null,
        ops: [{ at: now - 3600000, text: '提交订单' }, { at: now - 3500000, text: '模拟支付成功' }]
      }
      db.orders.unshift(target)
      pushOcc(db, target, '已支付')
      save(db)
      break
    }
  }
  if (!target) throw new ApiError('DEMO', '该区间没有可释放的座位，请先重置演示数据。')
  const result = await refundOrder(target.id)
  if (!result.fulfilled.length) throw new ApiError('DEMO', '退票成功，但没有匹配到可兑现的候补（席位不足或截止时间已过）。')
  return result
}

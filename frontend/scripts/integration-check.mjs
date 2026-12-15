/* INT-01 联调自检：node scripts/integration-check.mjs
   直接 import 真实请求层 src/api/index.js（页面同款适配逻辑），对运行中的后端
   （http://localhost:8080，见 backend/RUNBOOK.md）跑全链路。
   跑完输出 CLEANUP 清单，用 SQL 清理临时订单/车次/候补，保证演示库回到原样。 */
import assert from 'node:assert/strict'

/* Node 里没有 Vite 的 import.meta.env，用 process.env.VITE_API_BASE 指向本机真实后端；
   若后端不可用，api 层会自动降级到 mock —— 本脚本末尾断言必须走真实链路（store.mockMode=false）。 */
process.env.VITE_API_BASE = process.env.VITE_API_BASE || 'http://localhost:8080/api'
const mem = new Map()
globalThis.localStorage = {
  getItem: k => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => mem.set(k, String(v)),
  removeItem: k => mem.delete(k)
}
const { api } = await import('../src/api/index.js')
const { store } = await import('../src/store.js')
const { fmtDate } = await import('../src/utils.js')

const plus = d => fmtDate(Date.now() + d * 86400000)
const today = fmtDate(Date.now())
const created = { orders: [], trains: [], waitlist: [] }
const code = async (fn, expect, msgRe) => {
  try { await fn(); assert.fail('应当抛出 ' + expect) }
  catch (e) {
    assert.equal(e.code, expect, `错误码应为 ${expect}，实际 ${e.code}: ${e.message}`)
    if (msgRe) assert.ok(msgRe.test(e.message), `错误文案应匹配 ${msgRe}，实际：${e.message}`)
  }
}
const ok = (name, extra = '') => console.log(`✓ ${name}${extra ? ' | ' + extra : ''}`)
const freeSeat = async (trainNo, date, cls, a, b) => {
  const sm = await api.seatMap({ trainNo, date, cls, a, b })
  const s = sm.seats.find(x => x.free)
  assert.ok(s, `${trainNo} ${date} ${cls} [${a},${b}) 应有空座`)
  return s.code
}

/* 1. 认证 */
const s = await api.login('passenger', '123456')
assert.ok(s.token && s.role === 'passenger' && s.name)
await code(() => api.login('passenger', 'wrong'), 'BAD_LOGIN')
ok('登录/错误密码')

/* 2. 查票：per-item a/b 适配（BUG-02 口径） */
const r = await api.searchTrains({ from: '北京', to: '上海', date: plus(2) })
assert.ok(r.list.length >= 3 && !r.list.some(t => t.no === 'G2'))
for (const t of r.list) {
  assert.ok(Number.isInteger(t.a) && Number.isInteger(t.b) && t.stops[t.b], '每条车次自带合法站序')
  assert.ok(Number.isFinite(t.priceByCls['二等座']), '票价非 NaN')
}
ok('查票 + per-item a/b 适配', r.list.map(t => `${t.no}[${t.a},${t.b})`).join(' '))

/* 3. 座位图 / 席别余票（种子占用按部署日写入，跨天后不一定是今天；动态定位种子日期） */
let seedDate = null
for (const d of [0, -1, -2, -3]) {
  const dStr = fmtDate(Date.now() + d * 86400000)
  const probe = await api.seatMap({ trainNo: 'G1', date: dStr, cls: '二等座', a: 0, b: 2 })
  if (!probe.seats.find(x => x.code === '05A').free) { seedDate = dStr; break }
}
assert.ok(seedDate, '应能找到种子占用日期（若库被重置过，跑 backend/RUNBOOK §5 后重试）')
const sm = await api.seatMap({ trainNo: 'G1', date: seedDate, cls: '二等座', a: 0, b: 2 })
assert.equal(sm.seats.find(x => x.code === '05A').free, false, '05A 跨段被占')
assert.equal(sm.seats.find(x => x.code === '05C').free, true, '05C 已退票释放')
assert.ok(sm.seats[0].tip.includes('北京→济南'), '悬停提示含区间明细')
const av = await api.classAvailability({ trainNo: 'G1', date: plus(2), a: 0, b: 2 })
assert.ok(av['二等座'].price === 443.5 && av['商务座'].free >= 0)
ok('座位图/席别余票（A6 口径）', '种子占用日期=' + seedDate)

/* 4. 下单 → 支付 → 退票（未来日期）→ 释放 */
const pax = await api.listPax()
const paxId = pax.find(p => p.self).id
const seat1 = await freeSeat('G1', plus(2), '二等座', 0, 1)
const o1 = await api.createOrder({ trainNo: 'G1', date: plus(2), a: 0, b: 1, cls: '二等座', seats: [seat1], paxIds: [paxId] })
created.orders.push(o1.id)
assert.equal(o1.status, '待支付')
assert.ok(o1.expireAt - o1.createdAt === 30 * 60000, '30 分钟支付窗口')
const det = await api.getOrder(o1.id)
assert.ok(det.paxDetails[0].idMasked.includes('**********'), '证件脱敏')
assert.ok(det.ops.length >= 1)
await api.payOrder(o1.id)
const q = await api.refundQuote(o1.id)
assert.ok(q.hours > 0 && q.fee >= 0 && q.back === Math.round((o1.amount - q.fee) * 100) / 100)
const rf = await api.refundOrder(o1.id)
assert.equal(rf.order.status, '已退票')
assert.equal((await api.seatMap({ trainNo: 'G1', date: plus(2), cls: '二等座', a: 0, b: 1 })).seats.find(x => x.code === seat1).free, true, '退票释放')
ok('下单/支付/退票分档/释放', `fee=${q.fee} tier=${q.tier.label}`)

/* 5. Q1：已发车订单拒退 */
const seatY = await freeSeat('G1', fmtDate(Date.now() - 86400000), '二等座', 0, 1)
const oY = await api.createOrder({ trainNo: 'G1', date: fmtDate(Date.now() - 86400000), a: 0, b: 1, cls: '二等座', seats: [seatY], paxIds: [paxId] })
created.orders.push(oY.id)
await api.payOrder(oY.id)
await code(() => api.refundQuote(oY.id), 'BAD_STATUS', /已发车/)
await code(() => api.refundOrder(oY.id), 'BAD_STATUS', /已发车/)
ok('Q1 开车后不可退票（报价/退票均 409）')

/* 6. 改签：候选覆盖过滤 + 释放标「已改签」+ 差价 */
const seat2 = await freeSeat('G9', plus(2), '二等座', 0, 3)
const o2 = await api.createOrder({ trainNo: 'G9', date: plus(2), a: 0, b: 3, cls: '二等座', seats: [seat2], paxIds: [paxId] })
created.orders.push(o2.id)
await api.payOrder(o2.id)
const opts = await api.rebookOptions(o2.id)
assert.ok(opts.alts.length >= 1 && opts.alts.every(a => a.train.stops.length > o2.b && Number.isFinite(a.price)))
const seat3 = await freeSeat('G1', plus(2), '二等座', 0, 3)
const rb = await api.rebookOrder(o2.id, { trainNo: 'G1', seats: [seat3] })
assert.equal(rb.order.trainNo, 'G1')
assert.equal(rb.diff, Math.round((rb.order.amount - o2.amount) * 100) / 100)
ok('改签（重新选座/差价）', `diff=${rb.diff}`)

/* 7. 并发护栏：同座同区间第二单 SEAT_CONFLICT 点名 */
const seatC = await freeSeat('G1', plus(3), '二等座', 0, 1)
const c1 = await api.createOrder({ trainNo: 'G1', date: plus(3), a: 0, b: 1, cls: '二等座', seats: [seatC], paxIds: [paxId] })
created.orders.push(c1.id)
try {
  await api.createOrder({ trainNo: 'G1', date: plus(3), a: 0, b: 1, cls: '二等座', seats: [seatC], paxIds: [paxId] })
  assert.fail('第二单应当冲突')
} catch (e) {
  assert.equal(e.code, 'SEAT_CONFLICT')
  assert.ok(e.data.seat && e.data.from && e.data.to && e.data.order, '冲突点名座位/区间/订单')
}
await api.cancelOrder(c1.id)
ok('并发冲突点名 + 取消释放')

/* 8. 候补：登记/位次/取消 */
const w = await api.submitWaitlist({ from: '北京', to: '济南', date: plus(3), cls: '二等座', deadline: plus(3) })
created.waitlist.push(w.id)
assert.equal(w.status, '排队中')
assert.ok(w.pos >= 1)
assert.ok((await api.myWaitlist()).some(x => x.id === w.id))
const wc = await api.cancelWaitlist(w.id)
assert.equal(wc.status, '已作废')
ok('候补登记/取消', `pos=${w.pos}`)

/* 9. 乘车人 CRUD + 本人保护 */
const np = await api.savePax({ name: '联调测试', type: '居民身份证', idno: '110105200103074321', phone: '13600001111' })
await api.savePax({ id: np.id, name: '联调测试改', type: '居民身份证', idno: '110105200103074321', phone: '13600001111' })
await api.deletePax(np.id)
await code(() => api.deletePax(paxId), 'SELF_PAX')
await code(() => api.savePax({ name: '坏证件', type: '居民身份证', idno: '123', phone: '13600001111' }), 'BAD_PAX')
ok('乘车人 CRUD/本人保护/校验')

/* 10. 管理端 */
await api.login('admin', '123456')
const trains = await api.adminTrains()
assert.ok(trains.some(t => t.no === 'G2' && t.status === '已停运'))
await code(() => api.saveTrain({ isNew: true, no: 'G1', stops: [{ name: '北京', arr: null, dep: '08:00' }, { name: '上海', arr: '13:28', dep: null }], price: { '二等座': [662.5], '一等座': [1059], '商务座': [1986] } }), 'BAD_TRAIN')
assert.equal((await api.trainDetail('G1')).stops.length, 4, 'G1 未被覆盖')
const tmp = await api.saveTrain({ isNew: true, no: 'ZP09', stops: [{ name: '北京', arr: null, dep: '07:30' }, { name: '济南', arr: '09:10', dep: null }], price: { '二等座': [100], '一等座': [160], '商务座': [200] } })
created.trains.push('ZP09')
const long = await api.searchTrains({ from: '北京', to: '上海', date: plus(2) })
assert.ok(!long.list.some(t => t.no === 'ZP09'), '短途车不混入长途查询（BUG-10/11 口径）')
const short = await api.searchTrains({ from: '北京', to: '济南', date: plus(2) })
const zp = short.list.find(t => t.no === 'ZP09')
assert.ok(zp && zp.a === 0 && zp.b === 1 && zp.priceByCls['二等座'] === 100)
/* 改签候选是乘客本人接口，切回乘客验证后再回管理员 */
await api.login('passenger', '123456')
const opts2 = await api.rebookOptions(o2.id)
assert.ok(!opts2.alts.some(a => a.train.no === 'ZP09'), '短途车不进改签候选')
await api.login('admin', '123456')
await api.setTrainStatus('ZP09', '已停运')
ok('管理端车次：重名拒绝/短途车不越界')

const occ = await api.seatOcc({ trainNo: 'G9', date: plus(2), cls: '二等座' })
const oldRow = occ.rows.find(x => x.seat === seat2)
assert.equal(oldRow.used, 0, '改签后原区间释放')
assert.equal(oldRow.cells[0].rec.status, '已改签', '灰线标「已改签」（BUG-08）')
const occG1 = await api.seatOcc({ trainNo: 'G1', date: seedDate, cls: '二等座' })
assert.equal(occG1.segs.length, 3)
const row05A = occG1.rows.find(x => x.seat === '05A')
assert.equal(row05A.cells[0].rec.by, '张*')
ok('占用表（分段复用证据 + 已改签灰线）')

const ao = await api.adminOrders({ q: 'passenger', status: '全部', date: '' })
assert.ok(ao.length >= 1)
const adminRead = await api.getOrder(o1.id)
assert.equal(adminRead.id, o1.id, '管理员只读详情（INT-01 补齐）')
const dash = await api.dashboard()
assert.equal(dash.kpis.length, 4)
assert.ok(dash.heat.rows.length >= 1)
assert.ok(Array.isArray(dash.todayOrders))
ok('管理端订单/管理员读详情/看板')

/* 11. 权限边界 */
await api.login('passenger', '123456')
await code(() => api.adminTrains(), 'FORBIDDEN')
await api.login('admin', '123456')
const others = await api.adminOrders({ q: 'other', status: '全部', date: '' })
await api.login('passenger', '123456')
if (others.length) await code(() => api.getOrder(others[0].id), 'FORBIDDEN')
ok('越权 403（乘客→管理端 / 乘客→他人订单）')

assert.equal(store.mockMode, false, '真实后端可用时不应降级到 mock（请先启动后端并确认 /api/health）')
console.log('\n✓ 联调自检全部通过（真实后端 + 页面同款请求层，未触发 mock 降级）')
console.log('CLEANUP=' + JSON.stringify(created))

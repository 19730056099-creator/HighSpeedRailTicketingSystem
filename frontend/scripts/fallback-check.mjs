/* 作业 1 第 2 题自检：后端不可用时，页面请求层自动降级到本地 mock 数据。
   运行：node scripts/fallback-check.mjs
   原理：删除 VITE_API_BASE（默认 BASE=/api，Node fetch 无法解析相对地址 / 连接被拒），
   api/index.js 捕获 NETWORK 后应进入 mock 模式并跑通登录→查票→下单→支付→退票→候补→管理端。 */
import assert from 'node:assert/strict'

delete process.env.VITE_API_BASE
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
const ok = name => console.log('✓ ' + name)
const code = async (fn, expect) => {
  try { await fn(); assert.fail('应抛出 ' + expect) }
  catch (e) { assert.equal(e.code, expect, `错误码应为 ${expect}，实际 ${e.code}: ${e.message}`) }
}

/* 1. 登录：真实接口不可用 → 自动降级 mock */
const s = await api.login('passenger', '123456')
assert.equal(s.role, 'passenger')
assert.ok(store.mockMode, 'store.mockMode 应为 true')
assert.ok(store.mockReason, '应记录降级原因')
assert.ok(s.token, 'mock 会话也应带 token 字段')
ok('后端不可用 → 自动降级 mock 登录（mockMode=true）')

/* 2. 查票/座位图 */
const r = await api.searchTrains({ from: '北京', to: '上海', date: plus(2) })
assert.equal(r.list.length, 3, 'mock 查票应返回 3 趟运营车次（G1/G9/D3）')
const t = r.list.find(x => x.no === 'G1')
assert.ok(Number.isInteger(t.a) && Number.isInteger(t.b) && t.stops[t.b], 'per-item a/b 可用')
const sm = await api.seatMap({ trainNo: 'G1', date: plus(2), cls: '二等座', a: 0, b: 1 })
const seat = sm.seats.find(x => x.free)
assert.ok(seat, '应有空座')
const av = await api.classAvailability({ trainNo: 'G1', date: plus(2), a: 0, b: 1 })
assert.ok(av['二等座'].price > 0)
ok('查票 / 座位图 / 席别余票（mock 数据）')

/* 3. 乘车人 + 下单 → 支付 → 退票 */
const pax = await api.listPax()
assert.equal(pax.length, 3, 'mock 应注入用户名并返回 3 个常用乘车人')
const o = await api.createOrder({ trainNo: 'G1', date: plus(2), a: 0, b: 1, cls: '二等座', seats: [seat.code], paxIds: [pax[0].id] })
assert.equal(o.status, '待支付')
assert.ok((await api.getOrder(o.id)).paxDetails.length === 1)
assert.equal((await api.payOrder(o.id)).status, '已支付')
const q = await api.refundQuote(o.id)
assert.ok(q.fee >= 0 && q.back === Math.round((o.amount - q.fee) * 100) / 100)
const rf = await api.refundOrder(o.id)
assert.equal(rf.order.status, '已退票')
const mine = await api.myOrders({ status: '全部' })
assert.ok(mine.some(x => x.id === o.id), 'myOrders 应按当前 mock 用户过滤')
ok('下单 / 支付 / 退票 / 我的订单（mock 数据）')

/* 4. 候补 */
const wl0 = await api.myWaitlist()
assert.ok(Array.isArray(wl0) && wl0.length >= 2)
const w = await api.submitWaitlist({ from: '北京', to: '济南', date: plus(3), cls: '二等座', deadline: plus(3) })
assert.equal(w.status, '排队中')
assert.equal((await api.cancelWaitlist(w.id)).status, '已作废')
ok('候补列表 / 登记 / 取消（mock 数据）')

/* 5. 管理端 */
await api.login('admin', '123456')
const trains = await api.adminTrains()
assert.ok(trains.some(x => x.no === 'G2' && x.status === '已停运'))
const dash = await api.dashboard()
assert.equal(dash.kpis.length, 4)
const ao = await api.adminOrders({ status: '全部' })
assert.ok(Array.isArray(ao))
const occ = await api.seatOcc({ trainNo: 'G1', date: plus(2), cls: '二等座' })
assert.equal(occ.segs.length, 3)
ok('管理端车次 / 看板 / 订单 / 占用表（mock 数据）')

/* 6. 业务错误仍原样返回（不应被降级吞掉） */
await code(() => api.login('passenger', 'wrong-password'), 'BAD_LOGIN')
ok('mock 模式业务错误码仍原样透传')

/* 7. BUG-23 回归：mock 会话刷新后（内存 mockMode 丢失）不把 mock-local 假凭证发给真实后端 */
assert.equal(store.session?.token, 'mock-local')
let realFetchCalls = 0
const realFetch = globalThis.fetch
globalThis.fetch = async () => {
  realFetchCalls++
  return new Response(JSON.stringify({ code: 'AUTH', message: 'invalid token' }), { status: 401 })
}
store.mockMode = false // 模拟刷新后内存状态清零，只剩 localStorage 里的 mock 会话
const afterRefresh = await api.myOrders({ status: '全部' })
assert.equal(realFetchCalls, 0, 'mock 会话刷新后不应请求真实后端（否则 401 清会话登出）')
assert.ok(Array.isArray(afterRefresh))
assert.equal(store.mockMode, true, '应自动恢复 mock 模式')
assert.ok(store.session?.token === 'mock-local', 'mock 会话不应被 401 清掉')
globalThis.fetch = realFetch
ok('BUG-23 回归：刷新后 mock 会话直接走 mock，无 401、会话不丢')

console.log('\n✓ 后端不可用自动降级 Mock 自检全部通过（mockMode=' + store.mockMode + '，原因：' + store.mockReason + '）')

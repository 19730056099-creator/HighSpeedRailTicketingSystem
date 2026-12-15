/* 数据层全流程冒烟测试：node scripts/smoke.mjs（npm run check:smoke）
   用 localStorage 垫片在 Node 里跑真实业务链路：
   登录 → 查票 → 选座冲突 → 下单 → 支付 → 退票释放 → 候补自动兑现 →
   超时自动取消 → 改签（释放原区间/占用新区间/差价） → 管理端维护 */
import assert from 'node:assert/strict'

const mem = new Map()
globalThis.localStorage = {
  getItem: k => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => mem.set(k, String(v)),
  removeItem: k => mem.delete(k)
}

const mock = await import('../src/api/mock.js')
const { refundTier, priceOf, round2 } = await import('../src/rules.js')
const { fmtDate, durText } = await import('../src/utils.js')
const today = fmtDate(Date.now())
const tomorrow = fmtDate(Date.now() + 86400000)
const code = async (fn, expect) => {
  try { await fn(); assert.fail('应当抛出 ' + expect) }
  catch (e) { assert.equal(e.code, expect) }
}

/* 1. 认证 */
const s = await mock.login('passenger', '123456')
assert.equal(s.role, 'passenger')
assert.equal((await mock.login('admin', '123456')).role, 'admin')
await code(() => mock.login('passenger', 'wrong'), 'BAD_LOGIN')
await mock.register('tester', 'abc123')
await code(() => mock.register('tester', 'abc123'), 'DUP_USER')

/* 2. 查票：余票与票价按区间计算 */
const r = await mock.searchTrains({ from: '北京', to: '上海', date: today })
assert.equal(r.list.length, 3, 'G2 已停运不出现')
const g1 = r.list.find(t => t.no === 'G1')
assert.equal(g1.priceByCls['二等座'], 662.5)
assert.equal(g1.freeByCls['二等座'], 20, '全程 [0,3)：05A/05B/06A/07B 被占，剩 20')

/* 3. 座位图：分段复用判定（答辩脚本第 7 步） */
const sm = await mock.seatMap({ trainNo: 'G1', cls: '二等座', a: 0, b: 2, date: today })
const free = c => sm.seats.find(x => x.code === c).free
assert.equal(free('05A'), false, '05A 跨段需求与 [0,1)/[1,2) 冲突')
assert.equal(free('05B'), false, '05B [1,3) 与 [0,2) 重叠')
assert.equal(free('07B'), false, '07B [0,2) 重叠')
assert.equal(free('05C'), true, '05C 的 [0,1) 已退票，区间释放可买')

/* 4. 下单 + 抢座冲突 */
const o1 = await mock.createOrder({ username: 'passenger', trainNo: 'G1', date: today, a: 0, b: 2, cls: '二等座', seats: ['05C'], paxIds: ['p1'] })
assert.equal(o1.status, '待支付')
assert.equal(o1.amount, 443.5, '北京→南京 184.5+259')
assert.ok(o1.expireAt - o1.createdAt === 30 * 60000, '30 分钟支付窗口')
await code(() => mock.createOrder({ username: 'passenger', trainNo: 'G1', date: today, a: 0, b: 2, cls: '二等座', seats: ['05A'], paxIds: ['p1'] }), 'SEAT_CONFLICT')

/* 5. 支付 → 占用生效 */
const paid = await mock.payOrder(o1.id)
assert.equal(paid.status, '已支付')
assert.equal((await mock.seatMap({ trainNo: 'G1', cls: '二等座', a: 0, b: 2, date: today })).seats.find(x => x.code === '05C').free, false)
await code(() => mock.payOrder(o1.id), 'ALREADY_PAID')

/* 6. 退票：分档手续费 + 区间释放（Q1：开车后不可退票，用后天车次保证未发车） */
const plus2 = fmtDate(Date.now() + 2 * 86400000)
const o1r = await mock.createOrder({ username: 'passenger', trainNo: 'G1', date: plus2, a: 0, b: 2, cls: '二等座', seats: ['05C'], paxIds: ['p1'] })
await mock.payOrder(o1r.id)
const q = await mock.refundQuote(o1r.id)
const tier = refundTier(o1r.departAt)
assert.equal(q.fee, round2(o1r.amount * tier.rate))
const rf = await mock.refundOrder(o1r.id)
assert.equal(rf.order.status, '已退票')
assert.equal(rf.order.refundTierLabel, tier.label)
assert.equal((await mock.seatMap({ trainNo: 'G1', cls: '二等座', a: 0, b: 2, date: plus2 })).seats.find(x => x.code === '05C').free, true, '退票后区间释放')
/* Q1 回归：已发车订单拒退（与后端 RefundService 同口径） */
const yesterday = fmtDate(Date.now() - 86400000)
const oD = await mock.createOrder({ username: 'passenger', trainNo: 'G1', date: yesterday, a: 0, b: 1, cls: '二等座', seats: ['06B'], paxIds: ['p1'] })
await mock.payOrder(oD.id)
await code(() => mock.refundQuote(oD.id), 'BAD_STATUS')
await code(() => mock.refundOrder(oD.id), 'BAD_STATUS')

/* 7. 候补：退票释放 → 按登记顺序自动兑现（PRD F7）
   时间无关写法（业务验收报告 v2 §7.3 #7）：候补与退票都用"明天"的车。
   旧版退种子单 1023（今天 08:00 开车），08:00 后跑会被 Q1"开车后不可退票"正确拒绝，
   导致脚本必挂——那是脚本时间依赖，不是产品缺陷。改为新建明天订单→支付→退票触发兑现，
   用例语义（释放区间→按登记顺序自动兑现→生成待支付订单）不变，任何时刻跑都成立。 */
const w = await mock.submitWaitlist({ username: 'passenger', from: '北京', to: '济南', date: tomorrow, cls: '二等座', deadline: plus2 })
assert.equal(w.pos, 2, '种子 HB21 在前，新登记排第 2')
const oW = await mock.createOrder({ username: 'passenger', trainNo: 'G1', date: tomorrow, a: 0, b: 1, cls: '二等座', seats: ['06B'], paxIds: ['p1'] })
await mock.payOrder(oW.id)
const rf2 = await mock.refundOrder(oW.id)
assert.equal(rf2.fulfilled.length, 1, '明天订单退票释放区间，自动兑现候补')
assert.equal(rf2.fulfilled[0].wl.id, w.id)
assert.equal(rf2.fulfilled[0].order.status, '待支付')
const wlNow = (await mock.myWaitlist('passenger')).find(x => x.id === w.id)
assert.equal(wlNow.status, '已兑现')

/* 8. 支付超时：巡检自动取消 + 释放区间 */
const o2 = await mock.createOrder({ username: 'passenger', trainNo: 'G1', date: today, a: 0, b: 1, cls: '二等座', seats: ['06B'], paxIds: ['p1'] })
await mock.demoTimeout(o2.id)
assert.equal((await mock.getOrder(o2.id)).status, '已取消')
await code(() => mock.payOrder(o2.id), 'ORDER_CANCELLED')
assert.equal((await mock.seatMap({ trainNo: 'G1', cls: '二等座', a: 0, b: 1, date: today })).seats.find(x => x.code === '06B').free, true)

/* 9. 改签：重新选座，释放原区间、占用新区间、差价多退少补 */
const mine = await mock.myOrders({ username: 'passenger' })
const g9o = mine.find(o => o.trainNo === 'G9' && o.cls === '一等座' && o.status === '已支付')
const opts = await mock.rebookOptions(g9o.id)
assert.ok(opts.alts.every(a => a.train.no !== 'G9'))
const rb = await mock.rebookOrder(g9o.id, { trainNo: 'D3', seats: ['02A'] })
assert.equal(rb.order.trainNo, 'D3')
assert.equal(rb.order.amount, 863, 'D3 一等座全程 240+338+285')
assert.equal(rb.diff, round2(rb.order.amount - g9o.amount))
const g9date = fmtDate(g9o.departAt)
const oldOcc = await mock.seatOcc({ trainNo: 'G9', cls: '一等座', date: g9date })
const oldRow = oldOcc.rows.find(x => x.seat === '03B')
assert.equal(oldRow.used, 0, '原车次区间已释放')
assert.equal(oldRow.cells[0].dead, true, '占用表灰色删除线')
assert.equal(oldRow.cells[0].rec.status, '已改签', 'BUG-08：改签释放标「已改签」，与后端 RebookService 对齐')
assert.equal((await mock.seatMap({ trainNo: 'G9', cls: '一等座', a: 0, b: 3, date: g9date })).seats.find(x => x.code === '03B').free, true, '改签后原座位区间可再售')
const newOcc = await mock.seatOcc({ trainNo: 'D3', cls: '一等座', date: g9date })
assert.equal(newOcc.rows.find(x => x.seat === '02A').used, 1, '新车次按新座位占用')

/* 10. 管理端：新增车次 / 停运 / 占用表 / 看板 */
await mock.saveTrain({ no: 'G7', stops: [{ name: '北京', arr: '', dep: '07:00' }, { name: '济南', arr: '08:30', dep: '08:33' }, { name: '上海', arr: '12:00', dep: '' }], price: { '二等座': [180, 500], '一等座': [280, 800], '商务座': [350, 900] } })
assert.ok((await mock.adminTrains()).some(t => t.no === 'G7'))
await code(() => mock.saveTrain({ no: 'G8', stops: [{ name: '北京', arr: '', dep: '' }], price: {} }), 'BAD_TRAIN')
await mock.setTrainStatus('G7', '已停运')
assert.ok(!(await mock.searchTrains({ from: '北京', to: '上海', date: today })).list.some(t => t.no === 'G7'))
const occ = await mock.seatOcc({ trainNo: 'G1', cls: '二等座', date: today })
const row05A = occ.rows.find(x => x.seat === '05A')
assert.equal(row05A.cells[0].rec.by, '张*')
assert.equal(row05A.cells[1].rec.by, '李*')
assert.equal(row05A.cells[2].rec.by, '王*')
const row05B = occ.rows.find(x => x.seat === '05B')
assert.equal(row05B.cells[0].type, 'none')
assert.equal(row05B.cells[1].span, 2, '跨 2 段标记')
assert.equal(row05B.cells[2].type, 'cont', '↳ 同上')
const dash = await mock.dashboard()
assert.equal(dash.kpis.length, 4)
assert.equal(dash.heat.rows.length, 3)

/* 11. 乘车人校验 */
await code(() => mock.savePax({ username: 'passenger', name: '测试', idno: '123', phone: '13800138000', type: '居民身份证' }), 'BAD_PAX')
await code(() => mock.deletePax('p1'), 'SELF_PAX')
const np = await mock.savePax({ username: 'passenger', name: '测试员', idno: '110105200103074321', phone: '13600001111', type: '居民身份证' })
await mock.deletePax(np.id)

/* 12. BUG-02 回归：新增 2 站短途车次后，长途查询不崩不混入，短途查询按自身站序计算 */
await mock.saveTrain({ no: 'G97', stops: [{ name: '北京', arr: '', dep: '07:30' }, { name: '济南', arr: '09:10', dep: '' }], price: { '二等座': [100], '一等座': [160], '商务座': [200] } })
const long = await mock.searchTrains({ from: '北京', to: '上海', date: today })
assert.ok(!long.list.some(t => t.no === 'G97'), '不到上海的车次不得出现在 北京→上海 结果里')
assert.ok(long.list.every(t => Number.isInteger(t.a) && Number.isInteger(t.b) && t.stops[t.b]), '每条结果自带合法站序，模板不会越界')
assert.ok(long.list.every(t => Number.isFinite(t.priceByCls['二等座'])), '票价不得为 NaN')
const short = await mock.searchTrains({ from: '北京', to: '济南', date: today })
const g97 = short.list.find(t => t.no === 'G97')
assert.ok(g97, '短途查询应包含 G97')
assert.equal(g97.a, 0)
assert.equal(g97.b, 1)
assert.equal(g97.priceByCls['二等座'], 100)
await mock.setTrainStatus('G97', '已停运')
assert.ok(!(await mock.searchTrains({ from: '北京', to: '济南', date: today })).list.some(t => t.no === 'G97'))

/* 13. BUG-01 回归：占用表接口参数名为 trainNo；缺参时报人话而不是 undefined */
await code(() => mock.seatOcc({ train: 'G1', date: today, cls: '二等座' }), 'BAD_QUERY')
assert.ok((await mock.seatOcc({ trainNo: 'G1', date: today, cls: '二等座' })).rows.length > 0)

/* 14. BUG-03 回归：历时按被选区间计算，全程口径保留 */
const g1full = await mock.trainDetail('G1')
assert.equal(durText(g1full), '5小时28分', '全程历时不变')
assert.equal(durText(g1full, 0, 1), '1小时32分', '北京→济南 区间历时')
assert.equal(durText(g1full, 1, 3), '3小时53分', '济南→上海 区间历时')

/* 15. BUG-10 回归：新增短途车次后，改签候选不越界不白屏；绕过候选直接提交短途车次被拒 */
await mock.saveTrain({ no: 'G95', stops: [{ name: '北京', arr: '', dep: '07:30' }, { name: '济南', arr: '09:10', dep: '' }], price: { '二等座': [100], '一等座': [160], '商务座': [200] } })
const opts2 = await mock.rebookOptions(rb.order.id)
assert.ok(!opts2.alts.some(a => a.train.no === 'G95'), '短途车次不得进入改签候选')
assert.ok(opts2.alts.length >= 1, 'G1/G9 等覆盖原区间的车次仍可改签')
assert.ok(opts2.alts.every(a => a.train.stops.length > rb.order.b && Number.isFinite(a.price)), '候选车次覆盖原区间且票价非 NaN')
await code(() => mock.rebookOrder(rb.order.id, { trainNo: 'G95', seats: ['01A'] }), 'BAD_TRAIN')
assert.equal((await mock.getOrder(rb.order.id)).trainNo, 'D3', '被拒后原订单不变')

/* 16. BUG-06 回归：巡检把过期候补置为已作废，并在返回值里给出 voided 清单（视图层据此重取列表） */
const dbRaw = JSON.parse(localStorage.getItem('hsr-demo-db-v1'))
const wq = dbRaw.wl.find(w => w.status === '排队中')
assert.ok(wq, '存在排队中的候补')
wq.deadline = Date.now() - 1000
localStorage.setItem('hsr-demo-db-v1', JSON.stringify(dbRaw))
const sw = await mock.sweep()
assert.ok(sw.voided.some(w => w.id === wq.id), 'sweep 返回被作废的候补')
assert.equal((await mock.myWaitlist('passenger')).find(w => w.id === wq.id).status, '已作废')

console.log('✓ 冒烟测试全部通过：认证/查票/分段复用/冲突/支付/退票释放/候补兑现/超时取消/改签/管理端/乘车人 + BUG-01/02/03/06/08/10 与 Q1（开车后不可退票）回归')

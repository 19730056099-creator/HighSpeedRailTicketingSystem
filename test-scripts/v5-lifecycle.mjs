#!/usr/bin/env node
/* =====================================================================
   v5 生命周期专项取证（测试岗产出，真后端 + 干净日期 2026-12-12）
   L1 退票释放 + 同区间再卖（他人买走）
   L2 改签：差价 / 原区间灰线「已改签」/ by 姓名快照（BUG-15）/ 座位释放（BUG-08）
   L3 候补全闭环：登记 → 他人退票 → ≤45s 自动兑现 → 兑现单支付成功（F7）
   L6 新订单 departAt = 时刻表时间（BUG-17 修复验证）
   L7 旧改签灰线 by 是否回填（BUG-15 旧数据残留检查，只读）
   用法：node test-scripts/v5-lifecycle.mjs   （只调接口，不改业务代码）
   ===================================================================== */
const BASE = process.env.BASE || 'http://localhost:8080'
const D = process.env.LC_DATE || '2026-12-12'
const stamp = Math.floor(Date.now() / 1000)
const R = []
const say = (id, v, d) => { R.push({ id, v, d }); console.log(`\n### ${id} → ${v}\n    ${d}`) }
const j = async (path, opt = {}, token) => {
  const res = await fetch(BASE + path, {
    method: opt.method || 'GET',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
    body: opt.body ? JSON.stringify(opt.body) : undefined,
  }).catch(e => ({ status: 0, json: async () => ({ _err: e.message }) }))
  let body = null; try { body = await res.json() } catch (e) { body = null }
  return { status: res.status, body }
}
const enc = encodeURIComponent
const sleep = ms => new Promise(r => setTimeout(r, ms))
const TK = (await j('/api/auth/login', { method: 'POST', body: { username: 'passenger', password: '123456' } })).body.token
const OT = (await j('/api/auth/login', { method: 'POST', body: { username: 'other', password: '123456' } })).body.token
const AD = (await j('/api/auth/login', { method: 'POST', body: { username: 'admin', password: '123456' } })).body.token
const paxOf = async (tk) => {
  const list = (await j('/api/passengers', {}, tk)).body || []
  if (list.length) return list[0].id
  const c = await j('/api/passengers', { method: 'POST', body: { name: '测试乙', type: '居民身份证', idno: '330102199001011234', phone: '13900001111' } }, tk)
  return c.body && c.body.id
}
const paxP = await paxOf(TK), paxO = await paxOf(OT)
const freeSeats = async (train, a, b) => {
  const r = await j(`/api/trains/${train}/seats?date=${D}&cls=${enc('二等座')}&a=${a}&b=${b}`)
  return (r.body.seats || []).filter(x => x.free).map(x => x.code)
}
const order = (tk, train, a, b, seat, pax) => j('/api/orders', { method: 'POST', body: { trainNo: train, date: D, a, b, cls: '二等座', seats: [seat], paxIds: [pax] } }, tk)
const created = []

/* ---------- L1 退票释放 + 再卖 ---------- */
{
  const free = await freeSeats('G1', 0, 3)
  const S = free.includes('06A') ? '06A' : free[0]
  const o = await order(TK, 'G1', 0, 3, S, paxP)
  created.push(o.body && o.body.id)
  say('L1-1 下单（干净日期）', o.status === 200 && o.body.status === '待支付' ? 'PASS' : 'FAIL',
    `id=${o.body && o.body.id} seat=${S} amount=${o.body && o.body.amount} expire窗口=${o.body && (o.body.expireAt - o.body.createdAt) / 60000}分钟`)
  /* L6 顺带：新订单 departAt 应为时刻表 08:00 */
  const dep = new Date(o.body.departAt)
  const hhmm = dep.toLocaleTimeString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }).slice(0, 5)
  say('L6 新订单 departAt=时刻表（BUG-17 修复）', hhmm === '08:00' ? 'PASS' : 'FAIL', `G1 时刻表 dep=08:00，订单 departAt=${dep.toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })}`)
  const pay = await j(`/api/orders/${o.body.id}/pay`, { method: 'POST' }, TK)
  say('L1-2 支付', pay.status === 200 && pay.body.status === '已支付' ? 'PASS' : 'FAIL', `HTTP ${pay.status}`)
  const rq = await j(`/api/orders/${o.body.id}/refund-quote`, {}, TK)
  say('L1-3 退票报价（档位/手续费/实退/hours）', rq.status === 200 && rq.body.hours > 0 && Math.abs(rq.body.fee + rq.body.back - rq.body.order.amount) < 0.01 ? 'PASS' : 'FAIL',
    JSON.stringify({ rate: rq.body.tier && rq.body.tier.rate, fee: rq.body.fee, back: rq.body.back, hours: rq.body.hours && rq.body.hours.toFixed(1), label: rq.body.tier && rq.body.tier.label }))
  const rf = await j(`/api/orders/${o.body.id}/refund`, { method: 'POST' }, TK)
  say('L1-4 退票成功落库', rf.status === 200 && rf.body.order.status === '已退票' ? 'PASS' : 'FAIL', JSON.stringify({ fee: rf.body.fee, back: rf.body.back, tier: rf.body.tier && rf.body.tier.label }))
  const again = await order(OT, 'G1', 0, 3, S, paxO)
  created.push(again.body && again.body.id)
  say('L1-5 ⭐退票后同座位同区间他人可再买', again.status === 200 ? 'PASS' : 'FAIL', `HTTP ${again.status} id=${again.body && again.body.id} ${again.body && again.body.code || ''}`)
}

/* ---------- L2 改签 + 灰线姓名 + 释放 ---------- */
{
  const free = await freeSeats('G1', 0, 3)
  const S = free.includes('07A') ? '07A' : free[0]
  const o = await order(TK, 'G1', 0, 3, S, paxP)
  created.push(o.body && o.body.id)
  await j(`/api/orders/${o.body.id}/pay`, { method: 'POST' }, TK)
  const ops = await j(`/api/orders/${o.body.id}/rebook-options`, {}, TK)
  const alts = ops.body.alts || []
  say('L2-1 改签候选（差价=新总额−原实付）', ops.status === 200 && alts.length > 0 && alts.every(a => Math.abs(a.diff - (a.price - o.body.amount)) < 0.01) ? 'PASS' : 'FAIL',
    JSON.stringify(alts.map(a => ({ no: a.train.no, price: a.price, diff: a.diff }))))
  /* 选一个目标车次上确实空闲的座位 */
  let target = null, tseat = null
  for (const a of alts) {
    const f = await freeSeats(a.train.no, 0, 3)
    if (f.length) { target = a; tseat = f.includes(S) ? S : f[0]; break }
  }
  const rb = await j(`/api/orders/${o.body.id}/rebook`, { method: 'POST', body: { trainNo: target.train.no, seats: [tseat] } }, TK)
  say('L2-2 改签成功（状态保持已支付）', rb.status === 200 && rb.body.order.status === '已支付' && rb.body.diff != null ? 'PASS' : 'FAIL',
    `G1→${target.train.no} seat=${tseat} diff=${rb.body && rb.body.diff} HTTP ${rb.status}`)
  const occ = await j(`/api/admin/seat-occupancy?trainNo=G1&date=${D}&cls=${enc('二等座')}`, {}, AD)
  const row = (occ.body.rows || []).find(x => x.seat === S)
  const dead = (row.cells || []).find(c => c.type === 'rec' && c.dead)
  say('L2-3 ⭐原区间灰线 status=已改签（BUG-08 后端口径）', dead && dead.rec.status === '已改签' ? 'PASS' : 'FAIL', JSON.stringify(dead && dead.rec))
  say('L2-4 ⭐灰线 by=脱敏姓名（BUG-15 修复）', dead && dead.rec.by && dead.rec.by.length >= 2 && dead.rec.by.includes('*') ? 'PASS' : 'FAIL', `by=${JSON.stringify(dead && dead.rec.by)}（期望 张* 形式）`)
  const freeAfter = await freeSeats('G1', 0, 3)
  say('L2-5 改签后原座位原区间重新可售', freeAfter.includes(S) ? 'PASS' : 'FAIL', `${S} free=${freeAfter.includes(S)}`)
}

/* ---------- L3 候补全闭环 ---------- */
{
  const wl = await j('/api/waitlist', { method: 'POST', body: { from: '北京', to: '南京', date: D, cls: '二等座', deadline: D } }, TK)
  say('L3-1 登记候补', wl.status === 200 && wl.body.status === '排队中' ? 'PASS' : 'FAIL', `id=${wl.body && wl.body.id} pos=${wl.body && wl.body.pos}`)
  const f10 = await freeSeats('G1', 0, 2)
  const HS = f10.includes('10A') ? '10A' : f10[0]
  const ho = await order(OT, 'G1', 0, 2, HS, paxO)
  created.push(ho.body && ho.body.id)
  await j(`/api/orders/${ho.body.id}/pay`, { method: 'POST' }, OT)
  const rf = await j(`/api/orders/${ho.body.id}/refund`, { method: 'POST' }, OT)
  say('L3-2 占座方退票（触发兑现）', rf.status === 200 ? 'PASS' : 'FAIL', `seat=${HS} [0,2) fee=${rf.body && rf.body.fee} fulfilled=${JSON.stringify(rf.body && rf.body.fulfilled)}`)
  let got = null
  for (let i = 0; i < 15; i++) {
    await sleep(3000)
    const mine = await j('/api/waitlist/mine', {}, TK)
    got = (mine.body || []).find(x => x.id === wl.body.id)
    if (got && got.status === '已兑现') break
  }
  say('L3-3 ⭐≤45s 自动兑现并回填订单号', got && got.status === '已兑现' && got.orderId ? 'PASS' : 'FAIL', JSON.stringify(got && { st: got.status, order: got.orderId }))
  if (got && got.orderId) {
    const pay = await j(`/api/orders/${got.orderId}/pay`, { method: 'POST' }, TK)
    created.push(got.orderId)
    say('L3-4 兑现单支付成功（F7 闭环）', pay.status === 200 && pay.body.status === '已支付' ? 'PASS' : 'FAIL', `HTTP ${pay.status} ${pay.body && pay.body.status} amount=${pay.body && pay.body.amount}`)
  }
}

/* ---------- L7 旧改签灰线 by 残留检查（只读） ---------- */
{
  const occ = await j(`/api/admin/seat-occupancy?trainNo=G9&date=2026-12-12&cls=${enc('一等座')}`, {}, AD)
  const row = (occ.body.rows || []).find(x => x.seat === '03B')
  const dead = row && (row.cells || []).find(c => c.type === 'rec' && c.dead)
  say('L7 旧改签记录（v3 遗留 id=14）by 现状', dead ? (dead.rec.by ? 'INFO 已回填' : 'INFO 仍空串（旧数据残留，新记录已带姓名，见 L2-4）') : 'INFO 未找到', JSON.stringify(dead && dead.rec))
}

console.log('\n---- 汇总 ----')
const fails = R.filter(x => x.v === 'FAIL')
console.log(`PASS ${R.filter(x => x.v === 'PASS').length} / FAIL ${fails.length} / INFO ${R.filter(x => x.v.startsWith('INFO')).length}`)
console.log('本轮创建订单：' + created.filter(Boolean).join(', '))
if (fails.length) console.log(fails.map(f => '✗ ' + f.id + ' :: ' + f.d).join('\n'))

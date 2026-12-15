#!/usr/bin/env node
/* =====================================================================
   并发 / 性能压测（测试岗产出，对应 PRD §11 A2 / A3 / A4）
   用法：
     node test-scripts/concurrency.mjs                     # 默认打 http://localhost:8080
     BASE=http://localhost:8081 node test-scripts/concurrency.mjs
   前提：后端已按 RUNBOOK 启动、演示种子已写入。
   本脚本只做「注册测试账号 + 下单 + 查询」，不改任何业务代码。
   ===================================================================== */
const BASE = process.env.BASE || 'http://localhost:8080'
const TRAIN = process.env.TRAIN || 'G1'
const CLS = process.env.CLS || '二等座'
const DATE = process.env.DATE || new Date(Date.now() + 86400000).toISOString().slice(0, 10)  // 明天，避开种子
const N = +(process.env.N || 100)
const stamp = Math.floor(Date.now() / 1000)
const P = []            // 问题记录
let tokens = null

const j = async (path, opt = {}, token) => {
  const res = await fetch(BASE + path, {
    ...opt,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}), ...(opt.headers || {}) },
  })
  let body = null
  try { body = await res.json() } catch (e) { body = null }
  return { status: res.status, body }
}
const ok = (name, cond, detail) => { P.push({ name, pass: !!cond, detail }); console.log(`${cond ? '✓' : '✗'} ${name}\n    ${detail}`) }

/* 1) 造 N 个测试乘客（并发抢票必须一人一账号，否则同一用户重复下单会被业务规则干扰） */
async function makeUsers(n) {
  const out = []
  for (let i = 0; i < n; i++) {
    const u = `t${stamp}u${i}`
    const r = await j('/api/auth/register', { method: 'POST', body: JSON.stringify({ username: u, password: 'test123456' }) })
    if (r.status !== 200) { out.push(null); continue }
    const tk = r.body.token
    await j('/api/passengers', { method: 'POST', body: JSON.stringify({ name: '测试' + i, type: '居民身份证', idno: '33010219980512' + String(i).padStart(3, '0') + 'X', phone: '13' + String(800000000 + i) }) }, tk)
    const ps = await j('/api/passengers', {}, tk)
    out.push({ user: u, token: tk, paxId: (ps.body[0] || {}).id })
  }
  return out.filter(Boolean)
}
/* 起跑线：所有请求在同一时刻发出 */
async function fire(users, fn) {
  const gate = new Promise(r => setTimeout(r, 50))
  await gate
  return Promise.all(users.map(fn))
}
const activeOf = async (seat) => {
  const r = await j(`/api/admin/seat-occupancy?trainNo=${TRAIN}&date=${DATE}&cls=${encodeURIComponent(CLS)}`, {}, admToken)   // v5 修正：占用表是管理端接口，必须带 admin token（v4 时 401）
  if (r.status !== 200) return { err: '占用表接口不可用 ' + r.status }
  const row = (r.body.rows || []).find(x => x.seat === seat)
  if (!row) return { err: '找不到座位 ' + seat }
  const recs = row.cells.filter(c => c.type === 'rec').map(c => c.rec)
  return { used: row.used, recs }
}

console.log(`目标 ${BASE} ｜ 车次 ${TRAIN} ｜ 日期 ${DATE} ｜ 席别 ${CLS} ｜ 并发 ${N}\n`)

/* 管理员 token（查占用表用） */
const adm = await j('/api/auth/login', { method: 'POST', body: JSON.stringify({ username: 'admin', password: '123456' }) })
if (adm.status !== 200) { console.log('管理员登录失败，后端是否已启动？', adm.status, JSON.stringify(adm.body)); process.exit(1) }
const admToken = adm.body.token
console.log('== 准备测试账号 ==')
tokens = await makeUsers(N)
ok('账号准备', tokens.length === N, `成功注册 ${tokens.length}/${N} 个乘客并各建 1 位乘车人`)

/* ---------- A2：100 人抢最后 1 张票（同座位同区间） ---------- */
console.log('\n== A2 · 100 并发抢同一座位同一区间 ==')
const SEAT = '06A'
let rs = await fire(tokens.slice(0, N), u => j('/api/orders', {
  method: 'POST', body: JSON.stringify({ trainNo: TRAIN, date: DATE, a: 0, b: 3, cls: CLS, seats: [SEAT], paxIds: [u.paxId] }),
}, u.token).then(r => ({ code: r.body && r.body.code, status: r.status })))
let win = rs.filter(r => r.status === 200).length
let conflict = rs.filter(r => r.code === 'SEAT_CONFLICT').length
let other = rs.filter(r => r.status !== 200 && r.code !== 'SEAT_CONFLICT').map(r => r.code || r.status)
const occ = await activeOf(SEAT)
ok('A2 只成功 1 单', win === 1, `成功 ${win}，SEAT_CONFLICT ${conflict}，其他错误 ${JSON.stringify(other.slice(0, 5))}（共 ${rs.length} 请求）`)
ok('A2 库里只有 1 条占用', (occ.recs || []).length === 1, `占用表 ${SEAT} 生效记录=${(occ.recs || []).length}，used=${occ.used} ${occ.err || ''}`)
ok('A2 失败方都拿到点名信息', other.length === 0 && conflict === N - 1, `SEAT_CONFLICT 占 ${conflict}/${N - 1}`)

/* ---------- A3：重叠区间不能同时被抢 ---------- */
console.log('\n== A3 · 并发抢重叠区间 [0,2) 与 [1,3)（同座位）==')
const SEAT2 = '07A'
const half = Math.floor(N / 2)
const req = (u, a, b) => j('/api/orders', { method: 'POST', body: JSON.stringify({ trainNo: TRAIN, date: DATE, a, b, cls: CLS, seats: [SEAT2], paxIds: [u.paxId] }) }, u.token).then(r => ({ code: r.body && r.body.code, status: r.status }))
const mix = await fire(tokens.map((u, i) => ({ u, a: i < half ? 0 : 1 })), x => req(x.u, x.a, x.a + 2))
const win2 = mix.filter(r => r.status === 200).length
ok('A3 重叠区间只成功 1 单', win2 === 1, `成功 ${win2}/${mix.length}（两组各 ${half} 并发，区间 [0,2) 与 [1,3) 重叠）`)

/* ---------- 反向：首尾相接必须都能买（不能被误杀） ---------- */
console.log('\n== 首尾相接并发：[0,1) 与 [1,2) 同座位，应 2 单都成 ==')
const SEAT3 = '08A'
const mix2 = await fire(tokens.map((u, i) => ({ u, a: i % 2 })), x => j('/api/orders', {
  method: 'POST', body: JSON.stringify({ trainNo: TRAIN, date: DATE, a: x.a, b: x.a + 1, cls: CLS, seats: [SEAT3], paxIds: [x.u.paxId] }),
}, x.u.token).then(r => ({ code: r.body && r.body.code, status: r.status })))
const win3 = mix2.filter(r => r.status === 200).length
ok('首尾相接不误杀', win3 === 2, `成功 ${win3} 单（[0,1) 与 [1,2) 各 1 单），冲突 ${mix2.filter(r => r.code === 'SEAT_CONFLICT').length} 单`)

/* ---------- 多座位：成功数 = 座位数，不超卖 ---------- */
console.log('\n== N 人抢 24 个座位（二等座 3车 05A~10D）==')
const seats = []
for (const r of [5, 6, 7, 8, 9, 10]) for (const c of ['A', 'B', 'C', 'D']) seats.push(String(r).padStart(2, '0') + c)
const pick = tokens.map((u, i) => ({ u, s: seats[i % seats.length] }))
const multi = await fire(pick, x => j('/api/orders', { method: 'POST', body: JSON.stringify({ trainNo: TRAIN, date: DATE, a: 0, b: 3, cls: CLS, seats: [x.s], paxIds: [x.u.paxId] }) }, x.u.token).then(r => ({ code: r.body && r.body.code, status: r.status, s: x.s })))
const wins = multi.filter(r => r.status === 200)
const perSeat = {}
wins.forEach(w => perSeat[w.s] = (perSeat[w.s] || 0) + 1)
const over = Object.entries(perSeat).filter(([, c]) => c > 1)
ok('多座位不超卖', over.length === 0 && wins.length <= seats.length, `成功 ${wins.length} 单 / ${seats.length} 座位；同一座位成交 >1 的：${JSON.stringify(over)}`)

/* ---------- A4：查询耗时 P95 ---------- */
console.log('\n== A4 · 热门查询耗时（search / seats，各 50 次）==')
async function bench(path, times = 50) {
  const ts = []
  for (let i = 0; i < times; i++) { const t0 = Date.now(); await j(path); ts.push(Date.now() - t0) }
  ts.sort((a, b) => a - b)
  return { p50: ts[Math.floor(times * 0.5)], p95: ts[Math.floor(times * 0.95)], max: ts[times - 1] }
}
const q = `/api/trains/search?from=${encodeURIComponent('北京')}&to=${encodeURIComponent('上海')}&date=${DATE}`
const b1 = await bench(q)
const b2 = await bench(`/api/trains/${TRAIN}/seats?date=${DATE}&cls=${encodeURIComponent(CLS)}&a=0&b=3`)
ok('A4 查票 < 500ms（P95）', b1.p95 < 500, `search P50=${b1.p50}ms P95=${b1.p95}ms max=${b1.max}ms`)
ok('A4 座位图 < 500ms（P95）', b2.p95 < 500, `seats  P50=${b2.p50}ms P95=${b2.p95}ms max=${b2.max}ms`)

/* ---------- 释放语义：退票 / 超时后同区间可再卖 ---------- */
console.log('\n== 退票释放 + 候补兑现 ==')
const buyer = tokens[0]
const o1 = await j('/api/orders', { method: 'POST', body: JSON.stringify({ trainNo: TRAIN, date: DATE, a: 2, b: 3, cls: CLS, seats: ['09A'], paxIds: [buyer.paxId] }) }, buyer.token)
if (o1.status === 200) {
  const id = o1.body.id
  await j(`/api/orders/${id}/pay`, { method: 'POST' }, buyer.token)
  const rf = await j(`/api/orders/${id}/refund`, { method: 'POST' }, buyer.token)
  ok('退票成功并返回手续费口径', rf.status === 200 && rf.body.tier, JSON.stringify({ fee: rf.body.fee, back: rf.body.back, tier: rf.body.tier && rf.body.tier.label }))
  const again = await j('/api/orders', { method: 'POST', body: JSON.stringify({ trainNo: TRAIN, date: DATE, a: 2, b: 3, cls: CLS, seats: ['09A'], paxIds: [tokens[1].paxId] }) }, tokens[1].token)
  ok('退票后同区间可再卖', again.status === 200, `再下单 status=${again.status}`)
} else ok('退票释放用例', false, '造单失败 ' + JSON.stringify(o1.body).slice(0, 120))

/* 候补兑现：A 登记候补 → B 退票 → sweep 每 30 秒一次，等 40 秒 */
console.log('\n== 候补自动兑现（等后端定时任务，最多 45 秒）==')
const wlUser = tokens[2]
const wl = await j('/api/waitlist', { method: 'POST', body: JSON.stringify({ from: '北京', to: '南京', date: DATE, cls: CLS, deadline: DATE }) }, wlUser.token)
if (wl.status === 200) {
  const holder = tokens[3]
  const ho = await j('/api/orders', { method: 'POST', body: JSON.stringify({ trainNo: TRAIN, date: DATE, a: 0, b: 2, cls: CLS, seats: ['10A'], paxIds: [holder.paxId] }) }, holder.token)
  if (ho.status === 200) {
    await j(`/api/orders/${ho.body.id}/pay`, { method: 'POST' }, holder.token)
    await j(`/api/orders/${ho.body.id}/refund`, { method: 'POST' }, holder.token)
    let got = null
    for (let i = 0; i < 15; i++) {
      await new Promise(r => setTimeout(r, 3000))
      const mine = await j('/api/waitlist/mine', {}, wlUser.token)
      got = (mine.body || []).find(x => x.id === wl.body.id)
      if (got && got.status === '已兑现') break
    }
    ok('候补按顺序自动兑现并生成待支付订单', got && got.status === '已兑现' && got.orderId, JSON.stringify(got && { st: got.status, order: got.orderId }))
  } else ok('候补兑现', false, '占座方造单失败 ' + JSON.stringify(ho.body).slice(0, 120))
} else ok('候补兑现', false, '候补登记失败 ' + JSON.stringify(wl.body).slice(0, 120))

console.log('\n---- 汇总 ----')
console.log(`通过 ${P.filter(x => x.pass).length}/${P.length}`)
console.log(P.filter(x => !x.pass).map(x => '✗ ' + x.name + ' :: ' + x.detail).join('\n') || '（全部通过）')

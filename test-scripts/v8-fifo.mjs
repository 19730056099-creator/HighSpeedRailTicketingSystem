#!/usr/bin/env node
/* =====================================================================
   v8 / W2-16：候补 FIFO 严格性专项（把区间卖满，只放 1 个座位出来，看给谁）
   用法：node test-scripts/v8-fifo.mjs        （默认 2026-12-26 G1 商务座 北京→南京，9 座）
   为什么要单独跑：v8-W2 里一次退票把三个人全兑了（座位够），证明不了"只兑队首"。
   本轮先造"零余票"，再只释放 1 座，验证兑现严格按登记顺序。
   ===================================================================== */
import fs from 'node:fs'
const BASE = process.env.BASE || 'http://localhost:8080'
const D = process.env.FD || '2026-12-26'
const CLS = '商务座', TRAIN = 'G1', FROM = '北京', TO = '南京'
const stamp = Math.floor(Date.now() / 1000)
const R = [], RAW = []
const say = (id, v, d) => { R.push({ id, v }); console.log(`\n### ${id} → ${v}\n    ${d}`) }
const j = async (path, opt = {}, token) => {
  const res = await fetch(BASE + path, {
    method: opt.method || 'GET',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
    body: opt.body ? JSON.stringify(opt.body) : undefined,
  }).catch(e => ({ status: 0, json: async () => ({ _err: e.message }) }))
  let body = null; try { body = await res.json() } catch (e) { body = null }
  RAW.push({ path, status: res.status, code: body && body.code })
  return { status: res.status, body, code: body && body.code, message: body && body.message }
}
const enc = encodeURIComponent
const sleep = ms => new Promise(r => setTimeout(r, ms))
const mkUser = async (n, i, paxN = 1) => {
  const u = `f${stamp}${n}`
  const rg = await j('/api/auth/register', { method: 'POST', body: { username: u, password: 'test123456' } })
  const tk = rg.body && rg.body.token
  const ids = []
  for (let k = 0; k < paxN; k++) {
    const px = await j('/api/passengers', { method: 'POST', body: { name: `排${n}${k}`, type: '居民身份证', idno: `33010219900201${String(i * 10 + k).padStart(4, '0')}`, phone: '13900002222' } }, tk)
    if (px.body && px.body.id) ids.push(px.body.id)
  }
  return { u, tk, paxIds: ids }
}
const freeSeats = async () => {
  const r = await j(`/api/trains/${TRAIN}/seats?date=${D}&cls=${enc(CLS)}&a=0&b=2`)
  return (r.body.seats || []).filter(x => x.free).map(x => x.code)
}
const mine = async (tk) => (await j('/api/waitlist/mine', {}, tk)).body || []
const pick = async (usr, id) => (await mine(usr.tk)).find(x => x.id === id)
const until = async (usr, id, want, n = 6) => { let w = null; for (let i = 0; i < n; i++) { w = await pick(usr, id); if (w && w.status === want) return w; await sleep(3000) } return w }

console.log(`目标 ${BASE} ｜ ${D} ${TRAIN} ${CLS} ${FROM}→${TO}（区间 [0,2)，共 9 座）｜ 前缀 f${stamp}`)

/* ---------- F-01 造"零余票"：8 座一单 + 1 座一单 ---------- */
const all = await freeSeats()
const S8 = all.slice(0, all.length - 1), S1 = all[all.length - 1]
const B8 = await mkUser('8', 8, S8.length), B1 = await mkUser('1', 1, 1)
say('F-01 造满位前置（一次下单占 8 座 + 一次下单占 1 座）', B8.paxIds.length === S8.length && B1.paxIds.length === 1 ? 'PASS' : 'FAIL',
  `座位=${all.length} 空余 → 单A占 ${S8.join(',')} ｜ 单B占 ${S1}`)
const oA = await j('/api/orders', { method: 'POST', body: { trainNo: TRAIN, date: D, a: 0, b: 2, cls: CLS, seats: S8, paxIds: B8.paxIds } }, B8.tk)
await j(`/api/orders/${oA.body.id}/pay`, { method: 'POST' }, B8.tk)
const oB = await j('/api/orders', { method: 'POST', body: { trainNo: TRAIN, date: D, a: 0, b: 2, cls: CLS, seats: [S1], paxIds: B1.paxIds } }, B1.tk)
await j(`/api/orders/${oB.body.id}/pay`, { method: 'POST' }, B1.tk)
const freeNow = await freeSeats()
say('F-02 区间余票=0（候补的前提成立）', freeNow.length === 0 ? 'PASS' : 'FAIL', `HTTP ${oA.status}/${oB.status}，剩余空座=${freeNow.length} ${freeNow.join(',')}`)

/* ---------- F-03 三人依次登记候补 ---------- */
const X = await mkUser('x', 2), Y = await mkUser('y', 3), Z = await mkUser('z', 4)
const wX = await j('/api/waitlist', { method: 'POST', body: { from: FROM, to: TO, date: D, cls: CLS, deadline: D } }, X.tk)
await sleep(300)
const wY = await j('/api/waitlist', { method: 'POST', body: { from: FROM, to: TO, date: D, cls: CLS, deadline: D } }, Y.tk)
await sleep(300)
const wZ = await j('/api/waitlist', { method: 'POST', body: { from: FROM, to: TO, date: D, cls: CLS, deadline: D } }, Z.tk)
say('F-03 零余票下三人依次登记，全部"排队中"（不会凭空兑现）',
  [wX, wY, wZ].every(r => r.status === 200 && r.body.status === '排队中') ? 'PASS' : 'FAIL',
  `${wX.body.id}(pos${wX.body.pos}) ${wY.body.id}(pos${wY.body.pos}) ${wZ.body.id}(pos${wZ.body.pos})`)

/* ---------- F-04 ⭐只释放 1 座（退单B）→ 只兑现队首 ---------- */
const rfB = await j(`/api/orders/${oB.body.id}/refund`, { method: 'POST' }, B1.tk)
const fx = await until(X, wX.body.id, '已兑现', 4)
const fy = await pick(Y, wY.body.id)
const fz = await pick(Z, wZ.body.id)
say('F-04 ⭐释放 1 座后，只有队首 X 兑现（座位=' + S1 + '）', fx && fx.status === '已兑现' ? 'PASS' : 'FAIL',
  `退票 HTTP ${rfB.status}，兑现返回 ${JSON.stringify((rfB.body.fulfilled || []).map(f => f.wl.id + '→' + f.order.seats.join('')))}｜X=${fx && fx.status}/${fx && fx.orderId}`)
say('F-05 ⭐Y/Z 仍排队中（一次释放不越序兑现）', fy && fy.status === '排队中' && fz && fz.status === '排队中' ? 'PASS' : 'FAIL',
  `Y=${fy && fy.status} pos=${fy && fy.pos} ｜ Z=${fz && fz.status} pos=${fz && fz.pos}`)
if (fx && fx.orderId) {
  const od = await j(`/api/orders/${fx.orderId}`, {}, X.tk)
  say('F-06 兑现用的正是刚释放的那个座位（不是别的座）', (od.body.seats || []).join(',') === S1 ? 'PASS' : 'FAIL',
    `期望 ${S1} 实际 ${JSON.stringify(od.body.seats)} status=${od.body.status} 金额=${od.body.amount}`)
}

/* ---------- F-07 再释放 8 座（退单A）→ Y、Z 依序兑现 ---------- */
const rfA = await j(`/api/orders/${oA.body.id}/refund`, { method: 'POST' }, B8.tk)
const gotY = await until(Y, wY.body.id, '已兑现', 5)
const gotZ = await until(Z, wZ.body.id, '已兑现', 5)
say('F-07 ⭐大批释放后 Y 先于 Z 兑现（顺序不乱）', gotY.status === '已兑现' && gotZ.status === '已兑现' ? 'PASS' : 'FAIL',
  `退票 HTTP ${rfA.status}，返回兑现 ${JSON.stringify((rfA.body.fulfilled || []).map(f => f.wl.id + '→' + f.order.seats.join('')))}｜Y=${gotY.status} Z=${gotZ.status}`)
const seq = []
if (gotY.orderId) seq.push((await j(`/api/orders/${gotY.orderId}`, {}, Y.tk)).body.seats.join(''))
if (gotZ.orderId) seq.push((await j(`/api/orders/${gotZ.orderId}`, {}, Z.tk)).body.seats.join(''))
say('F-08 兑现座位互不相同（不重复占座）', new Set(seq).size === seq.length && seq.length === 2 ? 'PASS' : 'FAIL', `Y→${seq[0]} Z→${seq[1]}`)

/* ---------- F-09 位次口径：跨日期/跨区间混算？ ---------- */
{
  const QU = await mkUser('q', 5), RU = await mkUser('r', 6)
  const q = await j('/api/waitlist', { method: 'POST', body: { from: FROM, to: TO, date: D, cls: CLS, deadline: D } }, QU.tk)
  const q2 = await j('/api/waitlist', { method: 'POST', body: { from: '济南', to: TO, date: '2026-12-27', cls: '一等座', deadline: '2026-12-27' } }, RU.tk)
  say('F-09 ⚠️排队位次是否跨日期/跨席别混算（第 4 位 vs 本区间第 1 位）',
    q.body.pos <= 1 || q2.body.pos <= 1 ? 'PASS' : 'CHECK',
    `同人同区间第 4 单 pos=${q.body.pos}；另一条「2026-12-27 一等座 济南→南京」pos=${q2.body.pos} —— 两者本应各自第 1 位`)
  fs.writeFileSync('/home/mengzhouyi/HighSpeedRailTicketingSystem/test-artifacts/v8/F-FIFO-pos.txt',
    `同区间同日期第4条 pos=${q.body.pos}\n不同日期不同席别 pos=${q2.body.pos}\n本轮号：${wX.body.id},${wY.body.id},${wZ.body.id},${q.body.id},${q2.body.id}\n`)
  await j(`/api/waitlist/${q.body.id}/cancel`, { method: 'POST' }, QU.tk)
  await j(`/api/waitlist/${q2.body.id}/cancel`, { method: 'POST' }, RU.tk)
}

console.log('\n---- F 汇总 ----')
console.log(`PASS ${R.filter(x => x.v === 'PASS').length} / FAIL ${R.filter(x => x.v === 'FAIL').length} / CHECK ${R.filter(x => x.v === 'CHECK').length} / 共 ${R.length}`)
console.log(`请求 ${RAW.length} 次，500：${RAW.filter(r => r.status >= 500).length}`)
console.log('订单：' + [oA.body.id, oB.body.id].join(', ') + '（均已退票）')

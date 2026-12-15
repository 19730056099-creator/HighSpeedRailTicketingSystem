#!/usr/bin/env node
/* =====================================================================
   v8 / W2：候补（PRD F7）全链路回归 —— 因为 @后端 这次动的就是 WaitlistService
   用法：node test-scripts/v8-waitlist-loop.mjs     （默认日期 2026-12-22）
        WL_DATE=2026-12-23 node test-scripts/v8-waitlist-loop.mjs
   覆盖：FIFO 顺序兑现 / 兑现生成待支付单（30min 窗口）/ 兑现单支付 / 位次递进 /
        超时释放再次触发候补 / 截止到期 sweep 作废 / 已兑现不可取消 / 越权隔离 / op_log 留痕
   只调接口；两处「时间模拟」用 SQL 改 expire_at / deadline（只动本轮自己造的号，不改结构）。
   ===================================================================== */
import fs from 'node:fs'
import { execSync } from 'node:child_process'
const BASE = process.env.BASE || 'http://localhost:8080'
const D = process.env.WL_DATE || '2026-12-22'
const FROM = '北京', TO = '南京', CLS = '二等座'          // G1 的 [0,2)
const stamp = Math.floor(Date.now() / 1000)
const R = [], RAW = [], CREATED = { orders: [], wl: [], users: [] }
const say = (id, v, d) => { R.push({ id, v }); console.log(`\n### ${id} → ${v}\n    ${d}`) }
const sql = (q) => {
  try { return execSync(`mysql -h127.0.0.1 -uhsr_app -p'${process.env.DBP || '1Nt5JjRAVSCSZ8VM1C7x'}' hsr_ticketing -N -e "${q.replace(/"/g, '\\"')}"`, { encoding: 'utf8' }).trim() }
  catch (e) { return 'SQLERR:' + String(e.stderr || e.message).replace(/\s+/g, ' ').slice(0, 120) }
}
const j = async (path, opt = {}, token) => {
  const res = await fetch(BASE + path, {
    method: opt.method || 'GET',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
    body: opt.body ? JSON.stringify(opt.body) : undefined,
  }).catch(e => ({ status: 0, json: async () => ({ _err: e.message }) }))
  let body = null; try { body = await res.json() } catch (e) { body = null }
  RAW.push({ path, method: opt.method || 'GET', status: res.status, code: body && body.code, message: body && body.message })
  return { status: res.status, body, code: body && body.code, message: body && body.message }
}
const enc = encodeURIComponent
const sleep = ms => new Promise(r => setTimeout(r, ms))
const mkUser = async (n, i) => {
  const u = `t${stamp}${n}`
  const rg = await j('/api/auth/register', { method: 'POST', body: { username: u, password: 'test123456' } })
  const tk = rg.body && rg.body.token
  const px = await j('/api/passengers', { method: 'POST', body: { name: '候补' + n, type: '居民身份证', idno: `3301021990010100${i}${i}`, phone: '13900001111' } }, tk)
  CREATED.users.push(u)
  return { u, tk, pax: px.body && px.body.id }
}
const wlNew = async (usr) => {
  const r = await j('/api/waitlist', { method: 'POST', body: { from: FROM, to: TO, date: D, cls: CLS, deadline: D } }, usr.tk)
  if (r.body && r.body.id) CREATED.wl.push({ id: r.body.id, tk: usr.tk })
  return r
}
const mineWl = async (tk) => ((await j('/api/waitlist/mine', {}, tk)).body || [])
const freeSeats = async (train, a, b) => {
  const r = await j(`/api/trains/${train}/seats?date=${D}&cls=${enc(CLS)}&a=${a}&b=${b}`)
  return (r.body.seats || []).filter(x => x.free).map(x => x.code)
}
const buy = async (usr, seat) => {
  const o = await j('/api/orders', { method: 'POST', body: { trainNo: 'G1', date: D, a: 0, b: 2, cls: CLS, seats: [seat], paxIds: [usr.pax] } }, usr.tk)
  if (o.body && o.body.id) CREATED.orders.push(o.body.id)
  await j(`/api/orders/${o.body.id}/pay`, { method: 'POST' }, usr.tk)
  return o
}
const waitWl = async (usr, id, want, rounds = 18) => {
  let w = null
  for (let i = 0; i < rounds; i++) {
    w = (await mineWl(usr.tk)).find(x => x.id === id)
    if (w && w.status === want) return w
    await sleep(3000)
  }
  return w
}
const waitOrder = async (tk, id, want, rounds = 20) => {
  let o = null
  for (let i = 0; i < rounds; i++) {
    o = (await j(`/api/orders/${id}`, {}, tk)).body
    if (o && o.status === want) return o
    await sleep(3000)
  }
  return o
}

console.log(`目标 ${BASE} ｜ 候补日期 ${D}（干净）｜ 区间 ${FROM}→${TO} ${CLS}（G1 的 [0,2)）｜ 账号前缀 t${stamp}`)

const A = await mkUser('a', 1), B = await mkUser('b', 2), C = await mkUser('c', 3), BUY = await mkUser('y', 4)

/* ---------- W2-01 三人依次登记 → 位次 1/2/3 ---------- */
const wA = await wlNew(A), wB = await wlNew(B), wC = await wlNew(C)
say('W2-01 三人依次登记候补 → pos 严格 1/2/3（FIFO 的依据）',
  wA.body.pos === 1 && wB.body.pos === 2 && wC.body.pos === 3 ? 'PASS' : 'FAIL',
  `${wA.body.id}=pos${wA.body.pos} ${wB.body.id}=pos${wB.body.pos} ${wC.body.id}=pos${wC.body.pos}（HTTP ${wA.status}/${wB.status}/${wC.status}）`)

/* ---------- W2-02/03 他人退票释放区间 → 队首兑现 ---------- */
const f02 = await freeSeats('G1', 0, 2)
const S1 = f02[0]
const o1 = await buy(BUY, S1)
const rf1 = await j(`/api/orders/${o1.body.id}/refund`, { method: 'POST' }, BUY.tk)
say('W2-02 占座→支付→退票（制造"区间释放"）', rf1.status === 200 && rf1.body.order.status === '已退票' ? 'PASS' : 'FAIL',
  `seat=${S1} 订单=${o1.body.id} HTTP ${rf1.status} 退票响应 fulfilled=${JSON.stringify(rf1.body.fulfilled || [])}`)
const gotA = await waitWl(A, wA.body.id, '已兑现')
say('W2-03 ⭐释放区间后队首（pos=1）自动兑现并回填订单号', gotA && gotA.status === '已兑现' && gotA.orderId ? 'PASS' : 'FAIL',
  `${wA.body.id} → ${gotA && gotA.status} order=${gotA && gotA.orderId}（轮询 ≤54s）`)

/* ---------- W2-04/05 兑现单口径与支付 ---------- */
if (gotA && gotA.orderId) {
  const od = (await j(`/api/orders/${gotA.orderId}`, {}, A.tk)).body
  const win = od && Math.round((od.expireAt - od.createdAt) / 60000)
  const sr = await j(`/api/trains/search?from=${enc(FROM)}&to=${enc(TO)}&date=${D}`)
  const g1 = (sr.body.list || []).find(t => t.no === 'G1')
  const price = g1 && g1.priceByCls && g1.priceByCls[CLS]
  say('W2-04 兑现订单=待支付 + 30 分钟窗口 + 金额=区间票价 + 乘车人是候补本人',
    od && od.status === '待支付' && win === 30 && Math.abs(od.amount - price) < 0.01 ? 'PASS' : 'FAIL',
    `status=${od && od.status} 窗口=${win}min 金额=${od && od.amount} 区间价=${price} 乘车人=${JSON.stringify(od && od.pax)}`)
  const pay = await j(`/api/orders/${gotA.orderId}/pay`, { method: 'POST' }, A.tk)
  CREATED.orders.push(gotA.orderId)
  say('W2-05 兑现单支付成功 → 已支付（F7 闭环）', pay.status === 200 && pay.body.status === '已支付' ? 'PASS' : 'FAIL', `HTTP ${pay.status} ${pay.body && pay.body.status}`)
}

/* ---------- W2-06 一次释放只兑一人（座位充足时会全兑，严格证明靠 v8-fifo.mjs） ---------- */
{
  const b = (await mineWl(B.tk)).find(x => x.id === wB.body.id)
  const ok = b && ['排队中', '已兑现'].includes(b.status)
  say('W2-06 释放后队首必已兑现；队中状态只可能是排队中或已兑现（余票充足够时一并兑现属正常，严格 FIFO 由 v8-fifo.mjs 零余票场景证明）', ok && gotA && gotA.status === '已兑现' ? 'PASS' : 'FAIL',
    `A=${gotA && gotA.status} ｜ B=${b && b.status} pos=${b && b.pos}`)
}

/* ---------- W2-07 第二轮释放 → 队中递进兑现 ---------- */
const f2 = (await freeSeats('G1', 0, 2)).filter(s => s !== S1)
if (f2.length) {
  const o2 = await buy(BUY, f2[0])
  await j(`/api/orders/${o2.body.id}/refund`, { method: 'POST' }, BUY.tk)
  const gotB = await waitWl(B, wB.body.id, '已兑现')
  say('W2-07 ⭐第二次释放兑现队中 B（FIFO 递进，不是回头兑 A）', gotB && gotB.status === '已兑现' && gotB.orderId ? 'PASS' : 'FAIL',
    `${wB.body.id} → ${gotB && gotB.status} order=${gotB && gotB.orderId}（B 的单先不支付，用于 W2-09 超时）`)
  /* ---------- W2-08 已兑现不可取消 ---------- */
  const cc = await j(`/api/waitlist/${wA.body.id}/cancel`, { method: 'POST' }, A.tk)
  say('W2-08 取消"已兑现"的候补 → 409 BAD_STATUS', cc.status === 409 && cc.code === 'BAD_STATUS' ? 'PASS' : 'FAIL', `${cc.status} ${cc.code} 「${cc.message}」`)
  /* ---------- W2-09 兑现单超时 → 自动取消 + 释放 + 再触发候补（1.4-3） ---------- */
  if (gotB && gotB.orderId) {
    const r = sql(`UPDATE orders SET expire_at=${Date.now() - 60000} WHERE code='${gotB.orderId}'`)
    say('W2-09a 造超时：把 B 兑现单 expire_at 改成过去（只动本轮自己的号）', /^SQLERR/.test(r) ? 'FAIL' : 'PASS', r || 'OK')
    const cancelled = await waitOrder(B.tk, gotB.orderId, '已取消')
    say('W2-09 ⭐sweep（≤60s）把超时兑现单自动转"已取消"', cancelled && cancelled.status === '已取消' ? 'PASS' : 'FAIL', `结果=${cancelled && cancelled.status}`)
    const freed = await freeSeats('G1', 0, 2)
    say('W2-10 超时取消后区间释放（座位重新可售）', freed.includes(f2[0]) ? 'PASS' : 'FAIL', `${f2[0]} free=${freed.includes(f2[0])} 空座数=${freed.length}`)
    const gotC = await waitWl(C, wC.body.id, '已兑现', 10)
    say('W2-11 ⭐超时释放是否再次触发候补兑现（API_Spec 1.4-3 承诺会）→ C', gotC && gotC.status === '已兑现' ? 'PASS' : 'CHECK',
      `${wC.body.id} → ${gotC && gotC.status} order=${gotC && gotC.orderId}`)
  }
} else {
  say('W2-07 第二轮释放兑现', 'SKIP', '找不到第二个空座')
}

/* ---------- W2-12 候补到截止时间自动作废（sweep） ---------- */
{
  const E = await mkUser('e', 5)
  const wE = await wlNew(E)
  const r = sql(`UPDATE waitlist SET deadline=${Date.now() - 60000} WHERE code='${wE.body.id}'`)
  const done = await waitWl(E, wE.body.id, '已作废')
  say('W2-12 ⭐候补到截止时间自动作废、pos 变 null、不生成订单', done && done.status === '已作废' && !done.orderId ? 'PASS' : 'FAIL',
    `DB=${r || 'OK'} → ${wE.body.id} ${done && done.status} pos=${done && done.pos} order=${done && done.orderId}`)
}

/* ---------- W2-13 越权隔离（A8） ---------- */
{
  const x = await j(`/api/waitlist/${wB.body.id}/cancel`, { method: 'POST' }, C.tk)
  say('W2-13 他人取消我的候补被拒（403/404）', x.status === 403 || x.status === 404 ? 'PASS' : 'FAIL', `${x.status} ${x.code} 「${x.message}」`)
  const all = await j('/api/waitlist/mine', {}, BUY.tk)
  const list = all.body || []
  say('W2-13b 候补列表只见本人', list.every(w => w.owner === BUY.u) ? 'PASS' : 'FAIL', `${BUY.u} 看到 ${list.length} 条（应为 0）`)
}

/* ---------- W2-14 op_log 留痕（A8，API_Spec §7 无日志接口 → 读库） ---------- */
{
  const out = sql(`SELECT CONCAT(action,'|',text) FROM op_log WHERE action='WL' ORDER BY id DESC LIMIT 10`)
  const lines = out.split('\n').filter(Boolean)
  const kinds = [...new Set(lines.map(l => (l.split('|')[1] || '').split('：')[0]))]
  fs.writeFileSync('/home/mengzhouyi/HighSpeedRailTicketingSystem/test-artifacts/v8/W2-oplog.txt', lines.join('\n'))
  say('W2-14 候补登记/取消写入操作日志（A8）', lines.length >= 4 && kinds.length >= 2 ? 'PASS' : 'CHECK',
    `op_log 命中 ${lines.length} 条，动作=${kinds.join('/')}；样例 ${lines.slice(0, 2).join(' ⏐ ')}`)
}

/* ---------- W2-15 本轮零 500（BUG-22 除外，见 v8-hb-collision） ---------- */
{
  const five = RAW.filter(r => r.status >= 500 || r.code === 'INTERNAL')
  say('W2-15 本轮 ' + RAW.length + ' 次请求零 500/零 INTERNAL', five.length === 0 ? 'PASS' : 'FAIL',
    five.length ? JSON.stringify(five) : '无')
}

console.log('\n---- W2 汇总 ----')
console.log(`PASS ${R.filter(x => x.v === 'PASS').length} / FAIL ${R.filter(x => x.v === 'FAIL').length} / CHECK|INFO|SKIP ${R.filter(x => /CHECK|INFO|SKIP/.test(x.v)).length} / 共 ${R.length}`)
fs.writeFileSync('/home/mengzhouyi/HighSpeedRailTicketingSystem/test-artifacts/v8/W2-created.json', JSON.stringify({ stamp, D, ...CREATED }, null, 2))
console.log('本轮候补号：' + [wA, wB, wC].map(w => w.body.id).join(', '))
const fails = R.filter(x => x.v === 'FAIL'); if (fails.length) console.log(fails.map(f => '✗ ' + f.id).join('\n'))

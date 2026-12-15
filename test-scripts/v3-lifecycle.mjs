#!/usr/bin/env node
/* =====================================================================
   v3 生命周期取证（测试岗产出）—— 真库上跑通 / 撞错码
   用法：node test-scripts/v3-lifecycle.mjs
   分组：
     L0 只读快照（写报告用）
     L1 负向路径（不会改数据）：重复支付、退已乘车/已退票/已取消、改签到停运、退报价
     L2 ⏰ 支付超时自然流转：种子订单 HT202612070123 expireAt=21:41:08，等 sweep（每 30s）
         → 已取消 + 区间释放 + op_log TIMEOUT + 再支付 409 ORDER_EXPIRED
     L3 退票（消费 1 笔种子已支付单 HT202612070223，12-18 出发 → 0% 档）
     L4 改签（消费 1 笔种子已支付单 HT202612070323，G9→D3，差价多退少补）
         ⭐ 顺带钉死 BUG-08：改签释放的占用记录 status 到底是「已改签」还是「已取消」
   ⚠️ 会改动上面点名的 3 笔种子订单；报告里写清并建议答辩前按 RUNBOOK §5 重新播种。
   ===================================================================== */
const BASE = process.env.BASE || 'http://localhost:8080'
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
const TK = (await j('/api/auth/login', { method: 'POST', body: { username: 'passenger', password: '123456' } })).body.token
const ADK = (await j('/api/auth/login', { method: 'POST', body: { username: 'admin', password: '123456' } })).body.token
const O12 = 'HT202612070123', O13 = 'HT202612070223', O14 = 'HT202612070323'
const sleep = ms => new Promise(r => setTimeout(r, ms))

/* ---------- L1 负向（无副作用） ---------- */
{
  const payPaid = await j(`/api/orders/${O13}/pay`, { method: 'POST' }, TK)
  say('L1-1 对已支付订单重复支付 → 409 ALREADY_PAID', payPaid.status === 409 && payPaid.body?.code === 'ALREADY_PAID' ? 'PASS' : 'FAIL', `HTTP ${payPaid.status} ${payPaid.body?.code} ${String(payPaid.body?.message || '').slice(0, 50)}`)

  const rfRide = await j('/api/orders/HT202612070623/refund', { method: 'POST' }, TK)
  say('L1-2 退「已乘车」订单 → 409（后端拒绝；界面 mock 层却允许退 20%）', rfRide.status === 409 ? 'PASS 409 ' + rfRide.body?.code : 'FAIL', `HTTP ${rfRide.status} ${rfRide.body?.code} ${String(rfRide.body?.message || '').slice(0, 50)}`)

  const rfRef = await j('/api/orders/HT202612070723/refund', { method: 'POST' }, TK)
  say('L1-3 退「已退票」订单 → 409 BAD_STATUS', rfRef.status === 409 && rfRef.body?.code === 'BAD_STATUS' ? 'PASS' : 'FAIL', `HTTP ${rfRef.status} ${rfRef.body?.code}`)

  const rfCx = await j('/api/orders/HT202612070823/refund', { method: 'POST' }, TK)
  say('L1-4 退「已取消」订单 → 409 BAD_STATUS', rfCx.status === 409 && rfCx.body?.code === 'BAD_STATUS' ? 'PASS' : 'FAIL', `HTTP ${rfCx.status} ${rfCx.body?.code}`)

  const cxPaid = await j(`/api/orders/${O13}/cancel`, { method: 'POST' }, TK)
  say('L1-5 取消已支付订单 → 409（只有待支付可取消）', cxPaid.status === 409 ? 'PASS' : 'FAIL', `HTTP ${cxPaid.status} ${cxPaid.body?.code} ${String(cxPaid.body?.message || '').slice(0, 50)}`)

  const rbStop = await j(`/api/orders/${O14}/rebook`, { method: 'POST', body: { trainNo: 'G2', seats: ['02A'] } }, TK)
  say('L1-6 改签到已停运车次 → 409 TRAIN_STOPPED', rbStop.status === 409 ? 'PASS ' + rbStop.body?.code : 'FAIL', `HTTP ${rbStop.status} ${rbStop.body?.code} ${String(rbStop.body?.message || '').slice(0, 50)}`)

  const rbBadSeat = await j(`/api/orders/${O14}/rebook`, { method: 'POST', body: { trainNo: 'D3', seats: ['02A', '02B'] } }, TK)
  say('L1-7 改签座位数 ≠ 人数 → 400 BAD_ORDER', rbBadSeat.status === 400 ? 'PASS' : 'FAIL', `HTTP ${rbBadSeat.status} ${rbBadSeat.body?.code} ${String(rbBadSeat.body?.message || '').slice(0, 50)}`)

  const qRide = await j('/api/orders/HT202612070623/refund-quote', {}, TK)
  say('L1-8 对「已乘车」订单要退票报价 → 409 BAD_STATUS', qRide.status === 409 && qRide.body?.code === 'BAD_STATUS' ? 'PASS（与界面 mock 层"已发车仍可退 20%"口径不一致，见报告 BUG-04/Q1）' : 'FAIL', `HTTP ${qRide.status} ${qRide.body?.code} ${String(qRide.body?.message || '').slice(0, 50)}`)
}

/* ---------- L2 支付超时自然流转 ---------- */
{
  const before = await j(`/api/orders/${O12}`, {}, TK)
  const D12 = '2026-12-10'
  say('L2-0 超时前状态', before.body?.status === '待支付' ? '待支付（等 sweep）' : 'FAIL 已变', `status=${before.body?.status} expireAt=${new Date(before.body?.expireAt || 0).toLocaleTimeString('zh-CN')}`)
  const seatMapBefore = await j(`/api/trains/G1/seats?date=${D12}&cls=${enc('二等座')}&a=${before.body?.a}&b=${before.body?.b}`)
  const seats = before.body?.seats || []
  const occupiedBefore = seats.map(s => (seatMapBefore.body.seats || []).find(x => x.code === s)?.free)
  say('L2-1 下单占用的座位当前在座位图上=不可售', occupiedBefore.every(f => f === false), `订单座位=${seats.join(',')} free=${occupiedBefore.join(',')}`)

  let st = null, waited = 0
  while (waited < 300) {
    const o = await j(`/api/orders/${O12}`, {}, TK)
    st = o.body?.status
    if (st !== '待支付') break
    await sleep(5000); waited += 5
  }
  say('L2-2 sweep 自动把过期待支付转为已取消', st === '已取消' ? 'PASS' : 'FAIL', `等待 ${waited}s，最终 status=${st}`)

  const after = await j(`/api/trains/G1/seats?date=${D12}&cls=${enc('二等座')}&a=${before.body?.a}&b=${before.body?.b}`)
  const released = seats.map(s => (after.body.seats || []).find(x => x.code === s)?.free)
  say('L2-3 ⭐超时取消后区间被释放（座位图重新可售）', released.every(f => f === true), `free=${released.join(',')}（${seats.join(',')}）`)

  const payLate = await j(`/api/orders/${O12}/pay`, { method: 'POST' }, TK)
  say('L2-4 超时后再点支付 → 409 ORDER_EXPIRED（含 data.fulfilled）', payLate.status === 409 && payLate.body?.code === 'ORDER_EXPIRED' ? 'PASS' : 'FAIL', `HTTP ${payLate.status} ${payLate.body?.code} ${JSON.stringify(payLate.body?.data || {}).slice(0, 120)}`)

  const det = await j(`/api/orders/${O12}`, {}, TK)
  const hasTimeout = (det.body?.ops || []).some(o => /超时/.test(o.text || ''))
  say('L2-5 订单详情操作记录出现「超时未支付自动取消」', hasTimeout ? 'PASS' : 'FAIL', `ops=${(det.body?.ops || []).map(o => o.text).join(' / ')}`)
}

/* ---------- L3 退票（真库落库验证） ---------- */
{
  const q = await j(`/api/orders/${O13}/refund-quote`, {}, TK)
  const D13 = '2026-12-18'
  const before = await j(`/api/trains/G1/seats?date=${D13}&cls=${enc('二等座')}&a=${q.body?.order?.a}&b=${q.body?.order?.b}`)
  const seat = (q.body?.order?.seats || ['05A'])[0]
  const freeBefore = (before.body.seats || []).find(x => x.code === seat)?.free
  const rf = await j(`/api/orders/${O13}/refund`, { method: 'POST' }, TK)
  say('L3-1 退票成功 + 金额自洽（票价=手续费+实退）',
    rf.status === 200 && Math.abs((rf.body?.fee || 0) + (rf.body?.back || 0) - (rf.body?.order?.amount || 0)) < 0.01 ? 'PASS' : 'FAIL',
    `HTTP ${rf.status} 档位=${rf.body?.tier?.label} fee=${rf.body?.fee} back=${rf.body?.back} amount=${rf.body?.order?.amount} fulfilled=${JSON.stringify(rf.body?.fulfilled || [])}`)
  const after = await j(`/api/trains/G1/seats?date=${D13}&cls=${enc('二等座')}&a=${q.body?.order?.a}&b=${q.body?.order?.b}`)
  const freeAfter = (after.body.seats || []).find(x => x.code === seat)?.free
  say('L3-2 ⭐退票后同座位同区间重新可售', freeBefore === false && freeAfter === true ? 'PASS' : 'FAIL', `${seat} free: ${freeBefore} → ${freeAfter}`)
  const det = await j(`/api/orders/${O13}`, {}, TK)
  say('L3-3 退票口径落库并回读（status/refundFee/档位原文/操作记录）',
    det.body?.status === '已退票' && det.body?.refundFee != null && !!det.body?.refundTierLabel,
    `status=${det.body?.status} refundFee=${det.body?.refundFee} tier=${det.body?.refundTierLabel} ops=${(det.body?.ops || []).map(o => o.text).join(' / ')}`)
  const rf2 = await j(`/api/orders/${O13}/refund`, { method: 'POST' }, TK)
  say('L3-4 重复退票 → 409 BAD_STATUS', rf2.status === 409 && rf2.body?.code === 'BAD_STATUS' ? 'PASS' : 'FAIL', `HTTP ${rf2.status} ${rf2.body?.code}`)
}

/* ---------- L4 改签（含 BUG-08 口径） ---------- */
{
  const ops = await j(`/api/orders/${O14}/rebook-options`, {}, TK)
  const alt = (ops.body?.alts || []).find(a => a.train?.no === 'D3') || (ops.body?.alts || [])[0]
  const o14 = ops.body?.order || {}
  const D14 = '2026-12-12'
  say('L4-0 改签候选（差价 = 新总额 − 原实付）', alt ? 'PASS' : 'FAIL',
    `原单 ${o14.trainNo} ${o14.fromName}→${o14.toName} ¥${o14.amount} ｜ 候选=${JSON.stringify((ops.body.alts || []).map(a => a.train?.no + ' ¥' + a.price + ' diff' + a.diff))}`)
  if (alt) {
    const sm = await j(`/api/trains/${alt.train.no}/seats?date=${D14}&cls=${enc(o14.cls)}&a=${o14.a}&b=${o14.b}`)
    const free = (sm.body?.seats || []).filter(x => x.free).map(x => x.code)
    say('L4-1 目标车次同席别同区间的空座', free.length > 0 ? 'PASS' : 'FAIL', `${alt.train.no}/${o14.cls} 空座=${free.slice(0, 6).join(',') || '(无)'}`)
    const seat = free[0]
    const rb = await j(`/api/orders/${O14}/rebook`, { method: 'POST', body: { trainNo: alt.train.no, seats: [seat] } }, TK)
    say('L4-2 改签成功：状态保持已支付 + diff + 改签历史',
      rb.status === 200 && rb.body?.order?.status === '已支付' && rb.body?.diff != null ? 'PASS' : 'FAIL',
      `HTTP ${rb.status} ${rb.body?.code || ''} 新车次=${rb.body?.order?.trainNo} 座位=${JSON.stringify(rb.body?.order?.seats)} diff=${rb.body?.diff} rebook=${JSON.stringify(rb.body?.order?.rebook || {}).slice(0, 140)}`)
    const oldFree = await j(`/api/trains/G9/seats?date=${D14}&cls=${enc(o14.cls)}&a=${o14.a}&b=${o14.b}`)
    const oldSeat = (o14.seats || ['02A'])[0]
    const f = (oldFree.body?.seats || []).find(x => x.code === oldSeat)?.free
    say('L4-3 ⭐原车次区间已释放（原座位重新可售）', f === true ? 'PASS' : 'FAIL', `G9 ${oldSeat} free=${f}`)
    const occ = await j(`/api/admin/seat-occupancy?trainNo=G9&date=${D14}&cls=${enc(o14.cls)}`, {}, ADK)
    const row = (occ.body?.rows || []).find(x => x.seat === oldSeat)
    const cells = (row?.cells || []).map(c => c.type === 'rec' ? `${c.rec.s}-${c.rec.e}:${c.rec.by}:${c.rec.status}${c.dead ? '(dead)' : ''}` : c.type)
    say('L4-4 ⭐BUG-08 占用表里释放记录的状态词（后端应写「已改签」）',
      cells.some(x => /已改签/.test(x)) ? 'PASS 后端=已改签（前端不认识该状态 → BUG-08 成立）' : 'FAIL 后端不是已改签：' + cells.join(' '),
      `G9 ${oldSeat} 单元格=${JSON.stringify(cells)}`)
  }
}

console.log('\n================ 汇总 ================')
console.log(R.map(r => `${r.id.padEnd(46)} ${r.v}`).join('\n'))

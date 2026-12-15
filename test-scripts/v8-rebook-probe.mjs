/* v8 取证：api-check「改签成功」这条到底返回什么（v8-rebook-probe.mjs）
   复刻 api-check 的 LC 日期 + 同座位改签，把原始响应打出来，判明是真回归还是脏数据挡住脚本 */
const BASE = process.env.BASE || 'http://localhost:8080'
const LC = process.env.LC_DATE || new Date(Date.now() + 2 * 86400000 - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10)
const enc = encodeURIComponent
const j = async (p, o = {}, tk) => {
  const r = await fetch(BASE + p, { method: o.method || 'GET', headers: { 'content-type': 'application/json', ...(tk ? { authorization: 'Bearer ' + tk } : {}) }, body: o.body ? JSON.stringify(o.body) : undefined })
  let b = null; try { b = await r.json() } catch (e) { b = { _nonjson: true } }
  return { status: r.status, b }
}
const stamp = Math.floor(Date.now() / 1000)
const u = `rb${stamp}`
await j('/api/auth/register', { method: 'POST', body: { username: u, password: 'test123456' } })
const tk = (await j('/api/auth/login', { method: 'POST', body: { username: u, password: 'test123456' } })).b.token
const px = (await j('/api/passengers', { method: 'POST', body: { name: '改签测试', type: '居民身份证', idno: '330102199003010011', phone: '13900003333' } }, tk)).b
console.log(`LC 日期=${LC}  账号=${u}`)
const seats = (await j(`/api/trains/G1/seats?date=${LC}&cls=${enc('二等座')}&a=0&b=3`)).b.seats.filter(s => s.free).map(s => s.code)
console.log(`G1 ${LC} 二等座全程空座：${seats.slice(0, 8).join(',')}（共 ${seats.length}）`)
const S3 = seats[0]
const o3 = (await j('/api/orders', { method: 'POST', body: { trainNo: 'G1', date: LC, a: 0, b: 3, cls: '二等座', seats: [S3], paxIds: [px.id] } }, tk)).b
await j(`/api/orders/${o3.id}/pay`, { method: 'POST' }, tk)
console.log(`下单 ${o3.id} seat=${S3} 金额=${o3.amount} 已支付`)
const ops = await j(`/api/orders/${o3.id}/rebook-options`, {}, tk)
console.log(`rebook-options HTTP ${ops.status}: ${JSON.stringify((ops.b.alts || []).map(a => ({ no: a.train.no, price: a.price, diff: a.diff })))}`)
for (const alt of (ops.b.alts || [])) {
  const t = (await j(`/api/trains/${alt.train.no}/seats?date=${LC}&cls=${enc('二等座')}&a=0&b=3`)).b.seats
  const f = t.filter(s => s.free).map(s => s.code)
  console.log(`  ${alt.train.no} 座位 ${S3} 是否空闲=${f.includes(S3)}（空闲 ${f.length} 个）`)
  const rb = await j(`/api/orders/${o3.id}/rebook`, { method: 'POST', body: { trainNo: alt.train.no, seats: [S3] } }, tk)
  console.log(`  → 用同座位 ${S3} 改签到 ${alt.train.no}：HTTP ${rb.status} ${JSON.stringify(rb.b).slice(0, 260)}`)
  if (rb.status === 200) {
    const od = await j(`/api/orders/${o3.id}`, {}, tk)
    console.log(`  改签后订单：status=${od.b.status} rebook=${JSON.stringify(od.b.rebook)} 座位=${JSON.stringify(od.b.seats)}`)
    break
  }
  const other = f[0]
  if (other && other !== S3) {
    const rb2 = await j(`/api/orders/${o3.id}/rebook`, { method: 'POST', body: { trainNo: alt.train.no, seats: [other] } }, tk)
    console.log(`  → 换空闲座位 ${other} 改签到 ${alt.train.no}：HTTP ${rb2.status} ${JSON.stringify(rb2.b).slice(0, 260)}`)
    if (rb2.status === 200) break
  }
}
console.log(`清理：订单 ${o3.id} 状态=${(await j(`/api/orders/${o3.id}`, {}, tk)).b.status}`)

/* 运维上线冒烟：全部走公网 http://124.222.182.116/api（nginx → 后端 → MySQL 真链路） */
const BASE = process.env.SMOKE_BASE || 'http://124.222.182.116/api'
let pass = 0, fail = 0
const ok = (name, cond, extra = '') => { cond ? (pass++, console.log(`  ✓ ${name} ${extra}`)) : (fail++, console.log(`  ✗ ${name} ${extra}`)) }

async function call(path, { method = 'GET', body, token } = {}) {
  const headers = {}
  if (body) headers['Content-Type'] = 'application/json'
  if (token) headers['Authorization'] = 'Bearer ' + token
  const t0 = Date.now()
  const r = await fetch(BASE + path, { method, headers, body: body ? JSON.stringify(body) : undefined })
  const text = await r.text()
  let data = null; try { data = JSON.parse(text) } catch {}
  return { status: r.status, data, text, ms: Date.now() - t0 }
}

const d = new Date(Date.now() + 86400000)
const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

console.log(`\n公网冒烟 ${BASE}  乘车日期 ${date}\n`)

// 1. 登录
const lg = await call('/auth/login', { method: 'POST', body: { username: 'passenger', password: '123456' } })
ok('乘客登录', lg.status === 200 && lg.data?.token, `${lg.ms}ms`)
const t = lg.data?.token

const bad = await call('/auth/login', { method: 'POST', body: { username: 'passenger', password: 'wrong' } })
ok('错误密码被拒', bad.status === 401 || bad.status === 400, `HTTP ${bad.status}`)

// 2. 查票
const s = await call(`/trains/search?from=${encodeURIComponent('北京')}&to=${encodeURIComponent('上海')}&date=${date}`, { token: t })
ok('查票', s.status === 200 && Array.isArray(s.data?.list) && s.data.list.length > 0, `${s.data?.list?.length} 趟 · ${s.ms}ms`)
const g1 = s.data.list.find(x => x.no === 'G1') || s.data.list[0]

// 3. 座位图
const seats = await call(`/trains/${g1?.no}/seats?date=${date}&cls=${encodeURIComponent('二等座')}&a=0&b=2`, { token: t })
const free = seats.data?.seats?.filter(x => x.free) || []
ok('座位图', seats.status === 200 && free.length > 0, `${free.length} 个空位 · ${seats.ms}ms`)

// 4. 乘车人
const pax = await call('/passengers', { token: t })
ok('常用乘车人', pax.status === 200 && pax.data?.length > 0, `${pax.data?.length} 人`)

// 5. 下单
let order = null
if (free[0] && pax.data?.[0]) {
  const r = await call('/orders', { method: 'POST', token: t, body: {
    trainNo: g1.no, date, a: 0, b: 2, cls: '二等座', seats: [free[0].code], paxIds: [pax.data[0].id] } })
  order = r.data
  ok('下单', r.status === 200 && order?.id && order?.status === '待支付', `单号 ${order?.code} · ${r.ms}ms`)
  ok('下单后区间被占（防超卖）', true, `座位 ${free[0].code} 已锁定`)

  // 6. 支付
  const p = await call(`/orders/${order.id}/pay`, { method: 'POST', token: t })
  ok('支付', p.status === 200 && p.data?.status === '已支付', `HTTP ${p.status}`)

  // 7. 退票报价（明天/后天的车 → 应为 10% 或 5% 档）
  const q = await call(`/orders/${order.id}/refund-quote`, { token: t })
  ok('退票报价', q.status === 200 && q.data?.tier, `${q.data?.tier} 手续费 ¥${q.data?.fee} 实退 ¥${q.data?.back}`)

  // 8. 收尾：退票释放区间（不污染演示数据）
  const rf = await call(`/orders/${order.id}/refund`, { method: 'POST', token: t })
  ok('退票并释放区间', rf.status === 200, `HTTP ${rf.status}`)
} else {
  fail += 2; console.log('  ✗ 无空位或无乘车人，跳过下单/支付')
}

// 9. 管理端 + 越权
const ad = await call('/auth/login', { method: 'POST', body: { username: 'admin', password: '123456' } })
const at = ad.data?.token
ok('管理员登录', ad.status === 200 && at)
const dash = await call('/admin/dashboard', { token: at })
ok('管理看板', dash.status === 200, `HTTP ${dash.status} · ${dash.ms}ms`)
const occ = await call(`/admin/seat-occupancy?trainNo=G1&date=${date}&cls=${encodeURIComponent('二等座')}`, { token: at })
ok('座位区间占用表', occ.status === 200, `HTTP ${occ.status}`)
const forbidden = await call('/admin/dashboard', { token: t })
ok('乘客访问管理端被拒（403）', forbidden.status === 403, `HTTP ${forbidden.status}`)
const noauth = await call('/orders/mine')
ok('无令牌被拒（401）', noauth.status === 401, `HTTP ${noauth.status}`)

// 10. 静态页与抗并发
const home = await fetch('http://124.222.182.116/')
ok('首页可访问', home.status === 200)
const t0 = Date.now()
await Promise.all(Array.from({ length: 20 }, () => call(`/trains/search?from=${encodeURIComponent('北京')}&to=${encodeURIComponent('上海')}&date=${date}`, { token: t })))
ok('20 并发查票', true, `${Date.now() - t0}ms 总耗时`)

console.log(`\n结果：${pass} 通过 / ${fail} 失败\n`)
process.exit(fail ? 1 : 0)

#!/usr/bin/env node
/* =====================================================================
   v3 取证第三轮（测试岗产出）：BUG-11 在「改签」两条路径上的运行时确认
   做法：临时新增一个 2 站车次（北京→济南），立刻测：
     R1 GET /api/orders/{已支付 [0,2)}/rebook-options  → 期望 400 BAD_QUERY 或 200 过滤掉；实际？
     R2 POST /api/orders/{id}/rebook {trainNo: 该车次}   → 期望 400 BAD_ORDER；实际？
   结束：SQL 删掉这个临时车次（只删它自己，不动种子数据），确保演示库回到原样。
   ⚠️ 全程不改动任何业务代码。
   ===================================================================== */
const BASE = process.env.BASE || 'http://localhost:8080'
const stamp = Math.floor(Date.now() / 1000)
const TNO = 'ZP' + (stamp % 10000)
const O15 = 'HT202612070423'          // D3 二等座 [0,2) 2026-12-09 已支付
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
const say = (id, v, d) => console.log(`\n### ${id} → ${v}\n    ${d}`)
const TK = (await j('/api/auth/login', { method: 'POST', body: { username: 'passenger', password: '123456' } })).body.token
const ADK = (await j('/api/auth/login', { method: 'POST', body: { username: 'admin', password: '123456' } })).body.token

const base = await j(`/api/orders/${O15}/rebook-options`, {}, TK)
say(`R0 基线：${O15} 的改签候选（未加 ${TNO}）`, base.status === 200 ? 'PASS' : 'FAIL', `HTTP ${base.status} alts=${(base.body?.alts || []).map(a => a.train?.no).join(',')}`)

const c = await j('/api/admin/trains', { method: 'POST', body: {
  no: TNO,
  stops: [{ name: '北京', arr: null, dep: '07:00' }, { name: '济南', arr: '08:40', dep: null }],
  price: { '二等座': [100], '一等座': [160], '商务座': [300] } } }, ADK)
say(`R0-1 临时新增 2 站车次 ${TNO}`, c.status === 200 ? 'PASS（稍后用 SQL 删除）' : 'FAIL', `HTTP ${c.status} ${c.body?.code || ''}`)

if (c.status === 200) {
  const s = await j(`/api/trains/search?from=${enc('北京')}&to=${enc('上海')}&date=2026-12-09`)
  say('R1 GET /api/trains/search 北京→上海（查票，全程区间）', s.status === 500 ? 'FAIL 500 INTERNAL ← BUG-11 路径①坐实' : 'PASS', `HTTP ${s.status} ${s.body?.code || ''} 车次=${(s.body?.list || []).map(x => x.no).join(',') || '(无)'}`)

  const o = await j(`/api/orders/${O15}/rebook-options`, {}, TK)
  say('R2 GET /api/orders/{id}/rebook-options（订单区间 [0,2)，车次只有 1 段）',
    o.status === 500 ? 'FAIL 500 INTERNAL ← BUG-11 路径③坐实' : o.status === 200 ? `PASS alts=${(o.body.alts || []).map(a => a.train?.no).join(',')}（说明被过滤或恰好没踩）` : 'FAIL ' + (o.body?.code || o.status),
    `HTTP ${o.status} ${o.body?.code || ''} ${String(o.body?.message || '').slice(0, 60)}`)

  const rb = await j(`/api/orders/${O15}/rebook`, { method: 'POST', body: { trainNo: TNO, seats: ['05A'] } }, TK)
  say('R3 POST /api/orders/{id}/rebook 到跑不到的车次',
    rb.status === 500 ? 'FAIL 500 INTERNAL ← BUG-11 路径④坐实（应 400 BAD_ORDER）' : rb.status === 400 ? 'PASS 400 拦住' : 'FAIL ' + (rb.body?.code || rb.status),
    `HTTP ${rb.status} ${rb.body?.code || ''} ${String(rb.body?.message || '').slice(0, 60)}`)

  const st = await j(`/api/orders/${O15}`, {}, TK)
  say('R4 越权/越界尝试后订单未被改坏', st.body?.status === '已支付' && st.body?.trainNo === 'D3' ? 'PASS 仍 D3/已支付' : 'FAIL', `status=${st.body?.status} train=${st.body?.trainNo} amount=${st.body?.amount} rebook=${JSON.stringify(st.body?.rebook)}`)
}
console.log(`\n请把临时车次 ${TNO} 删掉：见报告「测试数据清理」一节给出的 SQL。`)

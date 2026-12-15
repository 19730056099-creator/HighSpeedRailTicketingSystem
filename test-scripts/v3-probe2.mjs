#!/usr/bin/env node
/* =====================================================================
   v3 取证第二轮（测试岗产出）：修正上一轮的用例编号长度错误，补齐
     A 组 BUG-11 运行时确认（新增"跑不到终点"的车次 → 查票/改签候选）
     B 组 后端字段校验与库长度不一致 → 500（应 400 BAD_TRAIN）
     C 组 越权（用对方真实拥有的订单）
     D 组 管理端只读接口结构（A1 看板/占用表证据）
     E 组 CORS 预检（为 INT-01 联调铺路）
   车次号一律 ≤8 字符（train.no VARCHAR(8)）。
   收尾：本轮新增的车次全部置「已停运」，不污染演示数据。
   ===================================================================== */
const BASE = process.env.BASE || 'http://localhost:8080'
const stamp = Math.floor(Date.now() / 1000)
const R = []
const say = (id, v, d) => { R.push({ id, v, d }); console.log(`\n### ${id} → ${v}\n    ${d}`) }
const j = async (path, opt = {}, token) => {
  const res = await fetch(BASE + path, {
    method: opt.method || 'GET',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}), ...(opt.headers || {}) },
    body: opt.body ? JSON.stringify(opt.body) : undefined,
  }).catch(e => ({ status: 0, json: async () => ({ _err: e.message }) }))
  let body = null; try { body = await res.json() } catch (e) { body = null }
  return { status: res.status, body, headers: res.headers }
}
const enc = encodeURIComponent
const today = new Date()
const plus = n => new Date(today.getTime() + n * 86400000).toISOString().slice(0, 10)
const DATE = plus(1)

const TK = (await j('/api/auth/login', { method: 'POST', body: { username: 'passenger', password: '123456' } })).body.token
const ADK = (await j('/api/auth/login', { method: 'POST', body: { username: 'admin', password: '123456' } })).body.token
const OTH = (await j('/api/auth/login', { method: 'POST', body: { username: 'other', password: '123456' } })).body.token
const T1 = 'ZS' + (stamp % 10000)          // 2 站：北京→济南（跑不到上海）
const T2 = 'ZT' + (stamp % 10000)          // 3 站：北京→济南→南京
const T3 = 'ZL' + (stamp % 10000)          // 超长车次号用例
const created = []

/* ---------- A 组 BUG-11 ---------- */
const mk = (no, stops, price) => j('/api/admin/trains', { method: 'POST', body: { no, stops, price } }, ADK)
{
  const c = await mk(T1,
    [{ name: '北京', arr: null, dep: '07:00' }, { name: '济南', arr: '08:40', dep: null }],
    { '二等座': [100], '一等座': [160], '商务座': [300] })
  if (c.status === 200) created.push(T1)
  say(`A0 新增 2 站车次 ${T1}（北京→济南）`, c.status === 200 ? 'PASS' : 'FAIL', `HTTP ${c.status} ${c.body?.code || ''} ${String(c.body?.message || '').slice(0, 60)}`)

  const s = await j(`/api/trains/search?from=${enc('北京')}&to=${enc('上海')}&date=${DATE}`)
  say('A1 GET /api/trains/search 北京→上海（库里出现跑不到上海的车次）',
    s.status === 500 ? 'FAIL 500 INTERNAL ← BUG-11 运行时坐实' :
      s.status === 200 ? ((s.body.list || []).some(x => x.no === T1) ? 'FAIL 结果含跑不到的车次' : 'PASS 已过滤') : 'FAIL ' + (s.body?.code || s.status),
    `HTTP ${s.status} code=${s.body?.code || '-'} msg=${String(s.body?.message || '').slice(0, 50)} 车次=${(s.body?.list || []).map(x => x.no).join(',') || '(无)'}`)

  const o = await j('/api/orders/HT202612070223/rebook-options', {}, TK)
  say('A2 GET /api/orders/{id}/rebook-options（同一颗雷，订单 13 区间 [0,1)）',
    o.status === 500 ? 'FAIL 500 INTERNAL ← BUG-11 运行时坐实' : o.status === 200 ? 'PASS alts=' + (o.body.alts || []).length : 'FAIL ' + (o.body?.code || o.status),
    `HTTP ${o.status} code=${o.body?.code || '-'} alts=${(o.body?.alts || []).length} ${String(o.body?.message || '').slice(0, 50)}`)

  const c2 = await mk(T2,
    [{ name: '北京', arr: null, dep: '07:00' }, { name: '济南', arr: '08:40', dep: '08:43' }, { name: '南京', arr: '11:00', dep: null }],
    { '二等座': [100, 200], '一等座': [160, 260], '商务座': [300, 480] })
  if (c2.status === 200) created.push(T2)
  const s2 = await j(`/api/trains/search?from=${enc('北京')}&to=${enc('上海')}&date=${DATE}`)
  const s3 = await j(`/api/trains/search?from=${enc('北京')}&to=${enc('南京')}&date=${DATE}`)
  say(`A3 换成 3 站车次 ${T2}（北京→济南→南京）后：查 北京→南京 / 北京→上海`,
    s2.status === 500 || s3.status === 500 ? 'FAIL 仍 500' : 'PASS',
    `北京→南京 HTTP ${s2.status} 车次=${(s2.body?.list || []).map(x => x.no).join(',')} / 北京→上海 HTTP ${s2.status} 车次=${(s3.body?.list || []).map(x => x.no).join(',')}`)
}

/* ---------- B 组 校验兜底 ---------- */
{
  const longNo = await mk('ZL' + (stamp % 1000000) + 'X',
    [{ name: '北京', arr: null, dep: '07:00' }, { name: '济南', arr: '08:40', dep: null }],
    { '二等座': [100], '一等座': [160], '商务座': [300] })
  say('B1 新增车次号 12 字符（train.no VARCHAR(8)）',
    longNo.status === 400 ? 'PASS 400 BAD_TRAIN' : longNo.status === 200 ? 'NOTE 200（说明列宽不是 8？）' : `FAIL ${longNo.body?.code || longNo.status} → 应为 400 BAD_TRAIN`,
    `HTTP ${longNo.status} code=${longNo.body?.code || '-'} msg=${String(longNo.body?.message || '').slice(0, 60)}`)

  const longName = await mk('Z' + (stamp % 10000),
    [{ name: '北京首都国际机场第三航站楼', arr: null, dep: '07:00' }, { name: '济南', arr: '08:40', dep: null }],
    { '二等座': [100], '一等座': [160], '商务座': [300] })
  if (longName.status === 200) created.push('Z' + (stamp % 10000))
  say('B2 站名 14 字（train_stop.name VARCHAR(16)，但不在 4 站演示表里）',
    longName.status === 400 ? 'PASS 400 拦住' : `HTTP ${longName.status} ${longName.body?.code || ''}`,
    `HTTP ${longName.status} code=${longName.body?.code || '-'} msg=${String(longName.body?.message || '').slice(0, 70)}`)

  const dup = await mk('G1', [{ name: '北京', arr: null, dep: '07:00' }, { name: '上海', arr: '12:00', dep: null }], { '二等座': [100], '一等座': [160], '商务座': [300] })
  say('B3 车次号重复 → 400 BAD_TRAIN', dup.status === 400 && dup.body?.code === 'BAD_TRAIN' ? 'PASS' : 'FAIL', `HTTP ${dup.status} ${dup.body?.code} ${String(dup.body?.message || '').slice(0, 60)}`)

  const one = await mk('Z1', [{ name: '北京', arr: null, dep: '07:00' }], { '二等座': [], '一等座': [], '商务座': [] })
  say('B4 只有 1 站 → 400 BAD_TRAIN', one.status === 400 && one.body?.code === 'BAD_TRAIN' ? 'PASS' : 'FAIL', `HTTP ${one.status} ${one.body?.code} ${String(one.body?.message || '').slice(0, 60)}`)
}

/* ---------- C 组 越权（订单归属真实核对） ---------- */
{
  const readMine = await j('/api/orders/HT202612070223', {}, TK)          // passenger 自己的
  const readOther = await j('/api/orders/HT202612070223', {}, OTH)        // other 拿别人的
  const payOther = await j('/api/orders/HT202612070223/pay', { method: 'POST' }, OTH)
  const rfOther = await j('/api/orders/HT202612070223/refund', { method: 'POST' }, OTH)
  const rbOther = await j('/api/orders/HT202612070223/rebook', { method: 'POST', body: { trainNo: 'G9', seats: ['05A'] } }, OTH)
  const cxOther = await j('/api/orders/HT202612070223/cancel', { method: 'POST' }, OTH)
  say('C1 本人读自己的订单 → 200', readMine.status === 200 ? 'PASS' : 'FAIL', `HTTP ${readMine.status} ${readMine.body?.code || ''}`)
  say('C2 他人读该订单 → 403', readOther.status === 403 ? 'PASS' : 'FAIL ← 越权', `HTTP ${readOther.status} ${readOther.body?.code} 返回体含订单=${!!readOther.body?.code === false && !!readOther.body?.id}`)
  say('C3 他人支付/退票/改签/取消该订单 → 全 403',
    [payOther, rfOther, rbOther, cxOther].every(r => r.status === 403) ? 'PASS' : 'FAIL ← 越权',
    `pay=${payOther.status} refund=${rfOther.status} rebook=${rbOther.status} cancel=${cxOther.status}`)
  const st = await j('/api/orders/HT202612070223', {}, TK)
  say('C4 越权尝试后订单状态未被改动', st.body?.status === '已支付' ? 'PASS 仍为已支付' : 'FAIL', `status=${st.body?.status} amount=${st.body?.amount}`)
  for (const p of ['/api/admin/trains', '/api/admin/orders', '/api/admin/dashboard', `/api/admin/seat-occupancy?trainNo=G1&date=${DATE}&cls=${enc('二等座')}`]) {
    const r = await j(p, {}, TK)
    say(`C5 乘客 token 访问 ${p.split('?')[0]} → 403`, r.status === 403 && r.body?.code === 'FORBIDDEN' ? 'PASS' : 'FAIL', `HTTP ${r.status} ${r.body?.code}`)
  }
}

/* ---------- D 组 管理端只读结构 ---------- */
{
  const tr = await j('/api/admin/trains', {}, ADK)
  say('D1 admin/trains 含已停运车次', tr.status === 200 && (tr.body || []).some(x => x.status === '已停运') ? 'PASS' : 'FAIL',
    `车次=${(tr.body || []).map(x => x.no + '/' + x.status).join(' ')}`)
  const ao = await j('/api/admin/orders?status=' + enc('已支付'), {}, ADK)
  const aoq = await j('/api/admin/orders?q=' + enc('张'), {}, ADK)
  say('D2 admin/orders 跨用户 + 状态筛选 + q 搜索',
    ao.status === 200 && (ao.body || []).every(x => x.status === '已支付') && aoq.status === 200 && (aoq.body || []).length > 0 ? 'PASS' : 'FAIL',
    `已支付=${(ao.body || []).length} 条（用户=${[...new Set((ao.body || []).map(x => x.user || x.username))].join(',')}） q=张=${(aoq.body || []).length} 条`)
  const occ = await j(`/api/admin/seat-occupancy?trainNo=G1&date=${plus(0)}&cls=${enc('二等座')}`, {}, ADK)
  const r05 = (occ.body?.rows || []).find(x => x.seat === '05A')
  say('D3 ⭐占用表：G1+今天+二等座 的 05A 三段互不重叠（分段复用真库证据）',
    occ.status === 200 && (occ.body.segs || []).length === 3 && (r05?.cells || []).filter(c => c.type === 'rec').length >= 3 ? 'PASS' : 'FAIL',
    `HTTP ${occ.status} segs=${(occ.body?.segs || []).length} rows=${(occ.body?.rows || []).length} 05A=${JSON.stringify((r05?.cells || []).map(c => c.type === 'rec' ? `${c.rec.s}-${c.rec.e}:${c.rec.by}:${c.rec.status}` : c.type))}`)
  const db = await j('/api/admin/dashboard', {}, ADK)
  say('D4 看板：4 KPI + 7 天热力 + Top5 + 今日订单',
    db.status === 200 && (db.body?.kpis || []).length === 4 && (db.body?.heat?.days || []).length === 7 && (db.body?.top || []).length === 5 ? 'PASS' : 'FAIL',
    `HTTP ${db.status} kpis=${(db.body?.kpis || []).map(k => k.k + '=' + k.v).join(' / ')} 热力=${(db.body?.heat?.rows || []).length}行 top=${JSON.stringify((db.body?.top || []).map(t => t[0] + ':' + t[1]))}`)
}

/* ---------- E 组 CORS ---------- */
{
  const pre = await fetch(BASE + '/api/orders/mine', { method: 'OPTIONS', headers: { origin: 'http://localhost:5173', 'access-control-request-method': 'GET', 'access-control-request-headers': 'authorization,content-type' } })
  say('E1 前端来源 5173 的 CORS 预检',
    pre.status < 400 && (pre.headers.get('access-control-allow-origin') || '') === 'http://localhost:5173' ? 'PASS' : 'NOTE',
    `HTTP ${pre.status} allow-origin=${pre.headers.get('access-control-allow-origin')} allow-headers=${pre.headers.get('access-control-allow-headers')}`)
  const bad = await fetch(BASE + '/api/trains/search?from=%E5%8C%97%E4%BA%AC&to=%E4%B8%8A%E6%B5%B7&date=' + DATE, { headers: { origin: 'http://localhost:9999' } })
  say('E2 非白名单来源不返回 allow-origin',
    (bad.headers.get('access-control-allow-origin') || '') !== 'http://localhost:9999' ? 'PASS' : 'FAIL', `allow-origin=${bad.headers.get('access-control-allow-origin') || '(无)'}`)
}

/* ---------- 收尾：本轮新增车次全部停运 ---------- */
for (const no of created) {
  const r = await j(`/api/admin/trains/${no}/status`, { method: 'POST', body: { status: '已停运' } }, ADK)
  console.log(`cleanup ${no} → ${r.status} ${r.body?.status || r.body?.code || ''}`)
}
console.log('\n================ 汇总 ================')
console.log(R.map(r => `${r.id.padEnd(62)} ${r.v}`).join('\n'))
console.log(`\n本轮新增并置为已停运的车次：${created.join(', ') || '（无）'}`)

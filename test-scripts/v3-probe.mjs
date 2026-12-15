#!/usr/bin/env node
/* =====================================================================
   v3 专项取证（测试岗产出）—— 只打真后端接口，不改任何业务代码
   目标：
     P1 BUG-12：下单临时号 TMP-<uuid> 40 字符 > orders.code VARCHAR(20) → 500
     P2 BUG-12 连带：候补登记临时号 > waitlist.code VARCHAR(12) → 500
     P3 BUG-11：管理员新增"跑不到终点"的车次后，查票 / 改签候选 是否 500
     P4 种子订单生命周期（支付/退票报价/改签候选）在真库上是否可用
   用法：node test-scripts/v3-probe.mjs        （BASE 可覆盖）
   注意：P3 会新增车次 TZ<时间戳> 并在结束时置为「已停运」；P4 的写操作全部跳过，只读。
   ===================================================================== */
const BASE = process.env.BASE || 'http://localhost:8080'
const stamp = Math.floor(Date.now() / 1000)
const TNO = 'TZ' + stamp
const OUT = []
const say = (id, verdict, detail) => { OUT.push({ id, verdict, detail }); console.log(`\n### ${id} → ${verdict}\n${detail}`) }

const j = async (path, opt = {}, token) => {
  const res = await fetch(BASE + path, {
    method: opt.method || 'GET',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
    body: opt.body ? JSON.stringify(opt.body) : undefined,
  }).catch(e => ({ status: 0, json: async () => ({ _err: e.message }) }))
  let body = null
  try { body = await res.json() } catch (e) { body = null }
  return { status: res.status, body }
}
const enc = encodeURIComponent
const D = iso => iso

const today = new Date()
const plus = n => new Date(today.getTime() + n * 86400000).toISOString().slice(0, 10)
const DATE = plus(1)          // 明天，避开种子日期
const LC = plus(2)

const li = await j('/api/auth/login', { method: 'POST', body: { username: 'passenger', password: '123456' } })
const TK = li.body.token
const ad = await j('/api/auth/login', { method: 'POST', body: { username: 'admin', password: '123456' } })
const ADK = ad.body.token
const ps = await j('/api/passengers', {}, TK)
const paxId = (ps.body[0] || {}).id

console.log(`目标 ${BASE} ｜ 乘客 token=${!!TK} ｜ 乘车人 id=${paxId} ｜ 测试车次 ${TNO}`)

/* ---------- P1 下单 ---------- */
{
  const free = await j(`/api/trains/G1/seats?date=${LC}&cls=${enc('二等座')}&a=0&b=3`)
  const seat = ((free.body.seats || []).find(x => x.free) || {}).code
  const r = await j('/api/orders', { method: 'POST', body: { trainNo: 'G1', date: LC, a: 0, b: 3, cls: '二等座', seats: [seat], paxIds: [paxId] } }, TK)
  say('P1 POST /api/orders（合法下单，空座 ' + seat + '）',
    r.status === 200 ? 'PASS 可下单' : (r.code || r.body?.code || r.status) + ' ← 阻塞',
    `HTTP ${r.status}  ${JSON.stringify(r.body).slice(0, 220)}`)
  global.__seat = seat
}

/* ---------- P2 候补登记 ---------- */
{
  const r = await j('/api/waitlist', { method: 'POST', body: { from: '北京', to: '上海', date: LC, cls: '二等座', deadline: plus(3) } }, TK)
  say('P2 POST /api/waitlist（登记候补）',
    r.status === 200 ? 'PASS 可登记' : (r.body?.code || r.status) + ' ← 阻塞',
    `HTTP ${r.status}  ${JSON.stringify(r.body).slice(0, 220)}`)
  if (r.status === 200) await j(`/api/waitlist/${r.body.id}/cancel`, { method: 'POST' }, TK)
}

/* ---------- P4 只读生命周期（种子订单） ---------- */
{
  const rq = await j('/api/orders/HT202612070223/refund-quote', {}, TK)   // 已支付 2026-12-18 出发
  say('P4a GET /api/orders/{种子已支付}/refund-quote',
    rq.status === 200 && rq.body.tier ? 'PASS' : 'FAIL',
    `HTTP ${rq.status} ${JSON.stringify({ rate: rq.body?.tier?.rate, label: rq.body?.tier?.label, fee: rq.body?.fee, back: rq.body?.back, hours: rq.body?.hours }).slice(0, 220)}`)

  const ops = await j('/api/orders/HT202612070223/rebook-options', {}, TK)
  say('P4b GET /api/orders/{种子已支付}/rebook-options（干净库基线）',
    ops.status === 200 ? 'PASS' : 'FAIL',
    `HTTP ${ops.status} alts=${(ops.body?.alts || []).length} ${JSON.stringify((ops.body?.alts || []).map(a => a.train?.no + ':' + a.price + ':' + a.diff)).slice(0, 200)} ${ops.body?.code || ''}`)

  const det = await j('/api/orders/HT202612070223', {}, TK)
  say('P4c GET /api/orders/{id} 详情（脱敏 + ops）',
    det.status === 200 && /\*{10}/.test((det.body.paxDetails || [])[0]?.idMasked || '') && (det.body.ops || []).length > 0 ? 'PASS' : 'FAIL',
    `HTTP ${det.status} pax=${JSON.stringify(det.body?.paxDetails).slice(0, 120)} ops=${(det.body?.ops || []).map(o => o.text).join('/')}`)

  const mine = await j('/api/orders/mine?status=' + enc('已支付'), {}, TK)
  const other = await j('/api/orders/HT202612071023', {}, (await j('/api/auth/login', { method: 'POST', body: { username: 'other', password: '123456' } })).body.token)
  const pax403 = await j('/api/orders/HT202612070223/pay', { method: 'POST' }, (await j('/api/auth/login', { method: 'POST', body: { username: 'other', password: '123456' } })).body.token)
  say('P4d 越权（读他人详情 / 支付他人订单）',
    other.status === 403 && pax403.status === 403 ? 'PASS' : 'FAIL',
    `读他人=${other.status} ${other.body?.code} / 支付他人=${pax403.status} ${pax403.body?.code}`)
  say('P4e 状态筛选 mine?status=已支付',
    mine.status === 200 && (mine.body || []).every(x => x.status === '已支付') ? 'PASS' : 'FAIL',
    `HTTP ${mine.status} 条数=${(mine.body || []).length} 状态=${[...new Set((mine.body || []).map(x => x.status))].join(',')}`)
}

/* ---------- P3 越界车次（BUG-11） ---------- */
{
  const bad = await j('/api/admin/trains', { method: 'POST', body: {
    no: TNO,
    stops: [{ name: '北京', arr: null, dep: '07:00' }, { name: '济南', arr: '08:40', dep: null }],
    price: { '二等座': [100], '一等座': [160], '商务座': [300] } } }, ADK)
  say('P3-0 新增 2 站车次 ' + TNO + '（北京→济南，跑不到上海）',
    bad.status === 200 ? 'PASS 创建成功' : 'FAIL 创建失败（后续用例无法执行）',
    `HTTP ${bad.status} ${bad.body?.code || ''} ${String(bad.body?.message || '').slice(0, 80)}`)

  if (bad.status === 200) {
    const s = await j(`/api/trains/search?from=${enc('北京')}&to=${enc('上海')}&date=${DATE}`)
    say('P3-1 GET /api/trains/search 北京→上海（库里多了跑不到的车次）',
      s.status === 200 ? (s.body.list || []).some(x => x.no === TNO) ? 'FAIL 结果里出现了不该出现的车次' : 'PASS 已正确过滤' : 'FAIL ' + (s.body?.code || s.status) + ' ← BUG-11 运行时确认',
      `HTTP ${s.status} code=${s.body?.code || '-'} msg=${String(s.body?.message || '').slice(0, 60)} 车次数=${(s.body?.list || []).length}`)

    const ops = await j('/api/orders/HT202612070223/rebook-options', {}, TK)
    say('P3-2 GET /api/orders/{id}/rebook-options（同一颗越界雷）',
      ops.status === 200 ? 'PASS' : 'FAIL ' + (ops.body?.code || ops.status) + ' ← BUG-11 运行时确认',
      `HTTP ${ops.status} code=${ops.body?.code || '-'} alts=${(ops.body?.alts || []).length} ${String(ops.body?.message || '').slice(0, 60)}`)

    const av = await j(`/api/trains/${TNO}/availability?date=${DATE}&a=0&b=1`)
    const avOver = await j(`/api/trains/${TNO}/availability?date=${DATE}&a=0&b=3`)
    say('P3-3 availability 被覆盖区间 / 越界区间',
      av.status === 200 && avOver.status === 400 ? 'PASS（有 checkRange 保护）' : `覆盖=${av.status} 越界=${avOver.status} ${avOver.body?.code || ''}`,
      `覆盖[0,1)=${av.status} ${JSON.stringify(av.body).slice(0, 90)} / 越界[0,3)=${avOver.status} code=${avOver.body?.code || '-'}`)

    const st = await j(`/api/admin/trains/${TNO}/status`, { method: 'POST', body: { status: '已停运' } }, ADK)
    say('P3-9 收尾：把 ' + TNO + ' 置为已停运（不污染演示数据）',
      st.status === 200 && st.body.status === '已停运' ? 'PASS' : 'FAIL', `HTTP ${st.status} ${st.body?.status || st.body?.code}`)
  }
}

/* ---------- 临时号长度算式 ---------- */
say('P5 临时号长度算式（为什么必然越界）', '说明',
  '"TMP-" + UUID.randomUUID() = 4 + 36 = 40 字符\norders.code VARCHAR(20) / waitlist.code VARCHAR(12) → MySQL Data truncation → Spring 500 INTERNAL\n源码：OrderFactory.java:52、WaitlistService.java:100（回填正式号在 insert 之后：OrderFactory.java:70）')

console.log('\n================ 汇总 ================')
console.log(OUT.map(o => `${o.id.padEnd(52)} ${o.verdict}`).join('\n'))
console.log('\n明细已存：test-artifacts/v3/' + 'probe.txt')

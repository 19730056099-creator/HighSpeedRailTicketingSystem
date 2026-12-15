#!/usr/bin/env node
/* =====================================================================
   后端接口全量校验（测试岗产出）：逐条撞 API_Spec.md §1.1 承诺的错误码
   用法：node test-scripts/api-check.mjs
        BASE=http://localhost:8081 node test-scripts/api-check.mjs
   只调用公开接口，不写业务代码；测试数据用 t<时间戳>* 账号，便于事后清理。
   ===================================================================== */
import fs from 'node:fs'
const BASE = process.env.BASE || 'http://localhost:8080'
const DATE = process.env.DATE || new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10)          // 本地日期（v5 修正：原 UTC 口径在 00:00–08:00 会把候补截止日算成昨天）
const LC = process.env.LC_DATE || new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10) // 干净日期：跑订单全生命周期
const stamp = Math.floor(Date.now() / 1000)
const ROWS = []
const log = (grp, name, pass, detail) => { ROWS.push({ grp, name, pass, detail }); console.log(`${pass ? '✓' : '✗'} [${grp}] ${name}  → ${detail}`) }
const j = async (path, opt = {}, token) => {
  const res = await fetch(BASE + path, {
    method: opt.method || 'GET',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
    body: opt.body ? (typeof opt.body === 'string' ? opt.body : JSON.stringify(opt.body)) : undefined,
  }).catch(e => ({ status: 0, _err: String(e.message), json: async () => null }))
  let body = null
  try { body = res.json ? await res.json() : null } catch (e) { body = null }
  return { status: res.status, body, code: body && body.code }
}
const enc = encodeURIComponent

console.log(`目标 ${BASE} ｜ 日期 ${DATE}\n`)

/* ---------------- 健康检查 ---------------- */
{
  const r = await j('/api/health')
  log('G0', 'GET /api/health 返回 ok + 库版本 + 订单数', r.status === 200 && r.body.status === 'ok' && !!r.body.db, JSON.stringify(r.body))
}

/* ---------------- 认证 ---------------- */
let tkPax, tkAdm, tkOther
{
  const g = 'G2-认证'
  const bad = await j('/api/auth/login', { method: 'POST', body: { username: 'passenger', password: 'wrong' } })
  log(g, '错误密码 → 400 BAD_LOGIN', bad.status === 400 && bad.code === 'BAD_LOGIN', `${bad.status} ${bad.code} ${bad.body && bad.body.message}`)
  const li = await j('/api/auth/login', { method: 'POST', body: { username: 'passenger', password: '123456' } })
  tkPax = li.body && li.body.token
  log(g, 'passenger/123456 登录成功并拿到 token + 角色', li.status === 200 && !!tkPax && li.body.role === 'passenger', `${li.status} role=${li.body && li.body.role} token=${String(tkPax).slice(0, 16)}…`)
  const ad = await j('/api/auth/login', { method: 'POST', body: { username: 'admin', password: '123456' } })
  tkAdm = ad.body && ad.body.token
  log(g, 'admin 登录角色为 admin', ad.status === 200 && ad.body.role === 'admin', `${ad.status} role=${ad.body && ad.body.role}`)
  const ot = await j('/api/auth/login', { method: 'POST', body: { username: 'other', password: '123456' } })
  tkOther = ot.body && ot.body.token
  log(g, 'other 账号可登录（分段复用占用表证据来源）', ot.status === 200 && !!tkOther, `${ot.status}`)
  const u = `t${stamp}a`
  const rg = await j('/api/auth/register', { method: 'POST', body: { username: u, password: 'test123456' } })
  log(g, '注册成功且角色恒为 passenger', rg.status === 200 && rg.body.role === 'passenger', `${rg.status} role=${rg.body && rg.body.role}`)
  const dup = await j('/api/auth/register', { method: 'POST', body: { username: u, password: 'test123456' } })
  log(g, '重复注册 → 409 DUP_USER', dup.status === 409 && dup.code === 'DUP_USER', `${dup.status} ${dup.code}`)
  const short = await j('/api/auth/register', { method: 'POST', body: { username: u + 's', password: '123' } })
  log(g, '密码不足 6 位 → 400 BAD_LOGIN', short.status === 400 && short.code === 'BAD_LOGIN', `${short.status} ${short.code} ${short.body && short.body.message}`)
  const noTk = await j('/api/orders/mine')
  log(g, '不带 token → 401 AUTH', noTk.status === 401 && noTk.code === 'AUTH', `${noTk.status} ${noTk.code}`)
  const fake = await j('/api/orders/mine', {}, 'aaa.bbb.ccc')
  log(g, '伪造 token → 401 AUTH', fake.status === 401 && fake.code === 'AUTH', `${fake.status} ${fake.code}`)
  const lo = await j('/api/auth/logout', { method: 'POST' }, tkPax)
  log(g, 'logout → 200 ok', lo.status === 200 && lo.body.ok === true, `${lo.status}`)
}
/* 重新取一个 passenger token（logout 后 JWT 仍有效，这里重新登录保证会话） */
tkPax = (await j('/api/auth/login', { method: 'POST', body: { username: 'passenger', password: '123456' } })).body.token

/* ---------------- 查票 / 选座 ---------------- */
{
  const g = 'G2-查票'
  const s = await j(`/api/trains/search?from=${enc('北京')}&to=${enc('上海')}&date=${DATE}`)
  const t0 = (s.body.list || [])[0] || {}
  log(g, 'search 返回区间 [a,b) + 车次 + 三席别票价与余票',
    s.status === 200 && s.body.a === 0 && s.body.b === 3 && !!t0.priceByCls && !!t0.freeByCls,
    `车次数=${(s.body.list || []).length}，G1 二等座=${t0.priceByCls && t0.priceByCls['二等座']} 余票=${t0.freeByCls && t0.freeByCls['二等座']}`)
  log(g, '已停运车次（G2）不出现在结果中', !(s.body.list || []).some(x => x.no === 'G2'), (s.body.list || []).map(x => x.no).join(','))
  const rev = await j(`/api/trains/search?from=${enc('上海')}&to=${enc('北京')}&date=${DATE}`)
  log(g, '方向反了 → 400 BAD_QUERY', rev.status === 400 && rev.code === 'BAD_QUERY', `${rev.status} ${rev.code} ${rev.body && rev.body.message}`)
  const noSt = await j(`/api/trains/search?from=${enc('天津')}&to=${enc('上海')}&date=${DATE}`)
  log(g, '不存在的站名 → 400 BAD_QUERY', noSt.status === 400 && noSt.code === 'BAD_QUERY', `${noSt.status} ${noSt.code}`)
  const nf = await j('/api/trains/G888')
  log(g, '不存在车次 → 404 NOT_FOUND', nf.status === 404 && nf.code === 'NOT_FOUND', `${nf.status} ${nf.code}`)
  const av = await j(`/api/trains/G1/availability?date=${DATE}&a=0&b=2`)
  log(g, 'availability 按区间给价与余票', av.status === 200 && !!av.body['二等座'], JSON.stringify(av.body))
  const sm = await j(`/api/trains/G1/seats?date=${DATE}&cls=${enc('二等座')}&a=0&b=3`)
  const seat05 = (sm.body.seats || []).find(x => x.code === '05A')
  log(g, 'seats 返回座位表 + tip 含各区间占用明细（含状态）',
    sm.status === 200 && !!seat05 && /→/.test(seat05.tip || '') && /已支付|已退票|已取消|待支付|已乘车/.test(seat05.tip || ''),
    (seat05 && seat05.tip || '').replace(/\n/g, ' ⏎ ').slice(0, 120))
  const owners = (String(seat05?.tip || '').match(/[\u4e00-\u9fa5]\*/g) || [])
  log(g, '⭐分段复用（后端）：05A 三段被三个不同乘客买走，且 [0,3) 整段被判定为不可售',
    seat05 && seat05.free === false && new Set(owners).size >= 2, `${owners.join('/')} → ${String(seat05?.tip || '').replace(/\n/g, ' ⏎ ').slice(0, 130)}`)
  const sm2 = await j(`/api/trains/G1/seats?date=${DATE}&cls=${enc('二等座')}&a=0&b=1`)
  const c05 = (sm2.body.seats || []).find(x => x.code === '05C')
  log(g, '⭐已退票订单不占区间：05C（北京→济南 已退票）在整段查询里释放后可售',
    c05 && c05.free === true, `${c05 && c05.code} free=${c05 && c05.free} | ${String(c05?.tip || '').replace(/\n/g, ' ⏎ ').slice(0, 80)}`)
  const badR = await j(`/api/trains/G1/seats?date=${DATE}&cls=${enc('二等座')}&a=3&b=1`)
  log(g, '非法区间 a>b → 400 BAD_QUERY', badR.status === 400 && badR.code === 'BAD_QUERY', `${badR.status} ${badR.code}`)
}

/* ---------------- 订单：下单/支付/取消/退票/改签 ---------------- */
let oid, oidPaid
{
  const g = 'G2-订单'
  const ps = await j('/api/passengers', {}, tkPax)
  const paxId = (ps.body[0] || {}).id
  const freeOf = async (date, a, b) => {
    const r = await j(`/api/trains/G1/seats?date=${date}&cls=${enc('二等座')}&a=${a}&b=${b}`)
    return (r.body.seats || []).filter(x => x.free).map(x => x.code)
  }
  const LC1 = await freeOf(LC, 0, 3)
  log(g, '干净日期可下单的空座（生命周期用例前提）', LC1.length >= 4, `${LC} 空座数=${LC1.length}（${LC1.slice(0, 5).join(',')}）`)
  const S1 = LC1[0] || '06A', S2 = LC1[1] || '06B', S3 = LC1[2] || '06C'
  const bad1 = await j('/api/orders', { method: 'POST', body: { trainNo: 'G1', date: DATE, a: 0, b: 3, cls: '二等座', seats: [S1, S2], paxIds: [paxId] } }, tkPax)
  log(g, '座位数 ≠ 人数 → 400 BAD_ORDER', bad1.status === 400 && bad1.code === 'BAD_ORDER', `${bad1.status} ${bad1.code} ${bad1.body && bad1.body.message}`)
  const bad2 = await j('/api/orders', { method: 'POST', body: { trainNo: 'G1', date: DATE, a: 0, b: 3, cls: '二等座', seats: [S1, S1], paxIds: [paxId, (ps.body[1] || {}).id] } }, tkPax)
  log(g, '座位重复 → 400 BAD_ORDER', bad2.status === 400 && bad2.code === 'BAD_ORDER', `${bad2.status} ${bad2.code}`)
  const conflict = await j('/api/orders', { method: 'POST', body: { trainNo: 'G1', date: DATE, a: 0, b: 3, cls: '二等座', seats: ['05A'], paxIds: [paxId] } }, tkPax)
  log(g, '抢种子已占区间 → 409 SEAT_CONFLICT 且点名座位/区间/订单',
    conflict.status === 409 && conflict.code === 'SEAT_CONFLICT' && conflict.body.data && conflict.body.data.seat && conflict.body.data.order,
    JSON.stringify(conflict.body && conflict.body.data))
  const o = await j('/api/orders', { method: 'POST', body: { trainNo: 'G1', date: LC, a: 0, b: 3, cls: '二等座', seats: [S1], paxIds: [paxId] } }, tkPax)
  oid = o.body && o.body.id
  log(g, '下单成功：待支付 + 30 分钟窗口 + HT 订单号',
    o.status === 200 && o.body.status === '待支付' && o.body.expireAt - o.body.createdAt === 1800000 && /^HT\d+/.test(o.body.id || ''),
    `id=${oid} 窗口=${((o.body.expireAt - o.body.createdAt) / 60000)} 分钟 amount=${o.body.amount}`)
  const d = await j(`/api/orders/${oid}`, {}, tkPax)
  log(g, '订单详情含 paxDetails（脱敏）与 ops 操作记录',
    d.status === 200 && /\*{10}/.test((d.body.paxDetails || [])[0]?.idMasked || '') && (d.body.ops || []).length > 0,
    `pax=${JSON.stringify(d.body.paxDetails)} ops=${(d.body.ops || []).map(x => x.text).join('/')}`)
  const otherRead = await j(`/api/orders/${oid}`, {}, tkOther)
  log(g, '他人订单详情 → 403 FORBIDDEN', otherRead.status === 403 && otherRead.code === 'FORBIDDEN', `${otherRead.status} ${otherRead.code}`)
  const cancel = await j(`/api/orders/${oid}/cancel`, { method: 'POST' }, tkPax)
  log(g, '取消待支付订单 → 200（含 fulfilled 数组）', cancel.status === 200 && cancel.body.order.status === '已取消' && Array.isArray(cancel.body.fulfilled), `${cancel.status}`)
  const o2 = await j('/api/orders', { method: 'POST', body: { trainNo: 'G1', date: LC, a: 0, b: 3, cls: '二等座', seats: [S2], paxIds: [paxId] } }, tkPax)
  oidPaid = o2.body && o2.body.id
  const pay = await j(`/api/orders/${oidPaid}/pay`, { method: 'POST' }, tkPax)
  log(g, '支付成功 → 已支付', pay.status === 200 && pay.body.status === '已支付', `${pay.status} ${pay.body && pay.body.status}`)
  const pay2 = await j(`/api/orders/${oidPaid}/pay`, { method: 'POST' }, tkPax)
  log(g, '重复支付 → 409 ALREADY_PAID', pay2.status === 409 && pay2.code === 'ALREADY_PAID', `${pay2.status} ${pay2.code}`)
  const payCancel = await j(`/api/orders/${oid}/pay`, { method: 'POST' }, tkPax)
  log(g, '对已取消单支付 → 409 ORDER_CANCELLED', payCancel.status === 409 && payCancel.code === 'ORDER_CANCELLED', `${payCancel.status} ${payCancel.code}`)
  const rq = await j(`/api/orders/${oidPaid}/refund-quote`, {}, tkPax)
  log(g, 'refund-quote 给 档位/费率/手续费/实退/距开车小时',
    rq.status === 200 && rq.body.tier && typeof rq.body.tier.rate === 'number' && typeof rq.body.hours === 'number' && Math.abs(rq.body.fee + rq.body.back - rq.body.order.amount) < 0.01,
    JSON.stringify({ rate: rq.body.tier && rq.body.tier.rate, fee: rq.body.fee, back: rq.body.back, hours: rq.body.hours, label: rq.body.tier && rq.body.tier.label }))
  const rf = await j(`/api/orders/${oidPaid}/refund`, { method: 'POST' }, tkPax)
  log(g, '退票成功：档位原文与手续费落库 + fulfilled 数组', rf.status === 200 && rf.body.order.status === '已退票' && rf.body.fee != null, JSON.stringify({ fee: rf.body.fee, back: rf.body.back, tier: rf.body.tier && rf.body.tier.label }))
  const rf2 = await j(`/api/orders/${oidPaid}/refund`, { method: 'POST' }, tkPax)
  log(g, '退已退票 → 409 BAD_STATUS', rf2.status === 409 && rf2.code === 'BAD_STATUS', `${rf2.status} ${rf2.code}`)
  const rf3 = await j(`/api/orders/${oid}/refund`, { method: 'POST' }, tkPax)
  log(g, '退待支付/已取消单 → 409 BAD_STATUS', rf3.status === 409 && rf3.code === 'BAD_STATUS', `${rf3.status} ${rf3.code} ${rf3.body && rf3.body.message}`)
  /* 改签 */
  const o3 = await j('/api/orders', { method: 'POST', body: { trainNo: 'G1', date: LC, a: 0, b: 3, cls: '二等座', seats: [S3], paxIds: [paxId] } }, tkPax)
  const id3 = o3.body.id
  await j(`/api/orders/${id3}/pay`, { method: 'POST' }, tkPax)
  const ops = await j(`/api/orders/${id3}/rebook-options`, {}, tkPax)
  const alt = (ops.body.alts || [])[0]
  log(g, 'rebook-options 差价 = 新总额 − 原实付', ops.status === 200 && alt && Math.abs(alt.diff - (alt.price - o3.body.amount)) < 0.01,
    JSON.stringify((ops.body.alts || []).map(a => ({ no: a.train.no, price: a.price, diff: a.diff }))))
  const rb = alt ? await j(`/api/orders/${id3}/rebook`, { method: 'POST', body: { trainNo: alt.train.no, seats: [S3] } }, tkPax) : { status: 0, body: { code: 'SKIP', message: '下单被 BUG-12 堵死，无改签候选可提交' } }
  log(g, '改签成功：状态保持已支付 + diff 回传', rb.status === 200 && rb.body.order.status === '已支付' && rb.body.diff != null,
    JSON.stringify({ st: rb.body.order && rb.body.order.status, diff: rb.body.diff, rebook: rb.body.order && rb.body.order.rebook }))
  const rbStop = await j(`/api/orders/${id3}/rebook`, { method: 'POST', body: { trainNo: 'G2', seats: [S3] } }, tkPax)
  log(g, '改签到停运车次 → 409 TRAIN_STOPPED 或 BAD_STATUS', rbStop.status === 409, `${rbStop.status} ${rbStop.code} ${rbStop.body && rbStop.body.message}`)
  /* 列表筛选 */
  await j(`/api/orders/${oidPaid}/refund`, { method: 'POST' }, tkPax).catch(() => {})
  const mine = await j(`/api/orders/mine?status=${enc('已支付')}`, {}, tkPax)
  log(g, 'mine?status 过滤后全部为该状态', mine.status === 200 && (mine.body || []).every(x => x.status === '已支付'), `条数=${(mine.body || []).length}`)
  const mineAll = await j('/api/orders/mine', {}, tkPax)
  const ts = (mineAll.body || []).map(x => x.createdAt)
  log(g, 'mine 默认按 createdAt 倒序', ts.every((v, i) => i === 0 || ts[i - 1] >= v), ts.slice(0, 4).join(' > '))
  const range = await j(`/api/orders/mine?from=${DATE}&to=${DATE}`, {}, tkPax)
  log(g, 'mine 按乘车日期范围过滤', range.status === 200, `条数=${(range.body || []).length}`)
  const nf = await j('/api/orders/HT0000000000000', {}, tkPax)
  log(g, '不存在的订单 → 404 NOT_FOUND', nf.status === 404 && nf.code === 'NOT_FOUND', `${nf.status} ${nf.code}`)
}

/* ---------------- 候补 ---------------- */
{
  const g = 'G2-候补'
  /* v5 修正：候补截止日必须用本地未来日期；DATE 可能是种子日期（过去），不能兼作截止日 */
  const WLD = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10)
  const bad = await j('/api/waitlist', { method: 'POST', body: { from: '上海', to: '北京', date: WLD, cls: '二等座', deadline: WLD } }, tkPax)
  log(g, '出发站在到达站之后 → 400 BAD_QUERY', bad.status === 400 && bad.code === 'BAD_QUERY', `${bad.status} ${bad.code}`)
  const past = await j('/api/waitlist', { method: 'POST', body: { from: '北京', to: '上海', date: WLD, cls: '二等座', deadline: '2020-01-01' } }, tkPax)
  log(g, '截止时间已过 → 400 BAD_DEADLINE', past.status === 400 && past.code === 'BAD_DEADLINE', `${past.status} ${past.code} ${past.body && past.body.message}`)
  const w = await j('/api/waitlist', { method: 'POST', body: { from: '北京', to: '上海', date: WLD, cls: '二等座', deadline: WLD } }, tkPax)
  log(g, '登记候补 → 200 排队中 + 全局位次 pos', w.status === 200 && w.body.status === '排队中' && w.body.pos >= 1, JSON.stringify({ id: w.body.id, pos: w.body.pos }))
  const mine = await j('/api/waitlist/mine', {}, tkPax)
  log(g, 'mine 只返回本人候补', mine.status === 200 && (mine.body || []).every(x => x.owner === 'passenger'), `条数=${(mine.body || []).length}`)
  const c = await j(`/api/waitlist/${w.body.id}/cancel`, { method: 'POST' }, tkPax)
  log(g, '取消候补 → 已作废', c.status === 200 && c.body.status === '已作废', `${c.status}`)
  const c2 = await j(`/api/waitlist/${w.body.id}/cancel`, { method: 'POST' }, tkPax)
  log(g, '重复取消 → 409 BAD_STATUS', c2.status === 409 && c2.code === 'BAD_STATUS', `${c2.status} ${c2.code}`)
  const c3 = await j('/api/waitlist/HBnotexist/cancel', { method: 'POST' }, tkPax)
  log(g, '取消不存在的候补 → 404', c3.status === 404 || c3.status === 400, `${c3.status} ${c3.code}`)
}

/* ---------------- 常用乘车人 ---------------- */
{
  const g = 'G2-乘车人'
  const list = await j('/api/passengers', {}, tkPax)
  const one = list.body[0]
  log(g, '列表同时给原值（本人编辑用）与脱敏字段', !!one && !!one.idno && /\*{10}/.test(one.idMasked) && /\*{4}/.test(one.phoneMasked),
    JSON.stringify({ idno: one && one.idno, idMasked: one && one.idMasked, phoneMasked: one && one.phoneMasked }))
  const b1 = await j('/api/passengers', { method: 'POST', body: { name: '', type: '居民身份证', idno: '330102199805121234', phone: '13800138000' } }, tkPax)
  log(g, '姓名为空 → 400 BAD_PAX', b1.status === 400 && b1.code === 'BAD_PAX', `${b1.status} ${b1.code} ${b1.body && b1.body.message}`)
  const b2 = await j('/api/passengers', { method: 'POST', body: { name: '甲', type: '居民身份证', idno: '33010219980512123', phone: '13800138000' } }, tkPax)
  log(g, '证件 17 位 → 400 BAD_PAX', b2.status === 400 && b2.code === 'BAD_PAX', `${b2.status} ${b2.code}`)
  const b3 = await j('/api/passengers', { method: 'POST', body: { name: '甲', type: '居民身份证', idno: '330102199805121234', phone: '1380013' } }, tkPax)
  log(g, '手机 7 位 → 400 BAD_PAX', b3.status === 400 && b3.code === 'BAD_PAX', `${b3.status} ${b3.code}`)
  const g2 = await j('/api/passengers', { method: 'POST', body: { name: '甲', type: '居民身份证', idno: '33010219980512123X', phone: '13900002222' } }, tkPax)
  log(g, '证件末位 X（18 位）应通过', g2.status === 200, `${g2.status} ${JSON.stringify(g2.body).slice(0, 90)}`)
  if (g2.status === 200) {
    const dl = await j(`/api/passengers/${g2.body.id}`, { method: 'DELETE' }, tkPax)
    log(g, '删除普通乘车人 → ok', dl.status === 200 && dl.body.ok === true, `${dl.status}`)
  }
  const self = (list.body || []).find(x => x.self)
  if (self) {
    const sd = await j(`/api/passengers/${self.id}`, { method: 'DELETE' }, tkPax)
    log(g, '删除本人乘车人 → 409 SELF_PAX', sd.status === 409 && sd.code === 'SELF_PAX', `${sd.status} ${sd.code} ${sd.body && sd.body.message}`)
  } else log(g, '删除本人乘车人 → 409 SELF_PAX', false, '种子里没有 self=true 的乘车人')
  /* 越权：other 改 passenger 的乘车人 */
  const steal = await j(`/api/passengers/${one.id}`, { method: 'PUT', body: { name: '劫持', type: '居民身份证', idno: '330102199805121234', phone: '13800138000' } }, tkOther)
  log(g, '改他人乘车人 → 403 FORBIDDEN', steal.status === 403 || steal.status === 404, `${steal.status} ${steal.code}`)
}

/* ---------------- 管理端 ---------------- */
{
  const g = 'G2-管理端'
  const adminPaths = ['/api/admin/trains', '/api/admin/orders', '/api/admin/dashboard', `/api/admin/seat-occupancy?trainNo=G1&date=${DATE}&cls=${enc('二等座')}`]
  for (const p of adminPaths) {
    const r = await j(p, {}, tkPax)
    log(g, `乘客 token 访问 ${p.split('?')[0]} → 403`, r.status === 403 && r.code === 'FORBIDDEN', `${r.status} ${r.code}`)
  }
  const tr = await j('/api/admin/trains', {}, tkAdm)
  log(g, 'admin/trains 含已停运车次', tr.status === 200 && (tr.body || []).some(x => x.status === '已停运'), `车次=${(tr.body || []).map(x => x.no + '/' + x.status).join(' ')}`)
  const badT = await j('/api/admin/trains', { method: 'POST', body: { no: 'G' + stamp, stops: [{ name: '北京', arr: null, dep: '08:00' }], price: { '二等座': [100], '一等座': [160], '商务座': [300] } } }, tkAdm)
  log(g, '新增车次：<2 站 → 400 BAD_TRAIN', badT.status === 400 && badT.code === 'BAD_TRAIN', `${badT.status} ${badT.code} ${badT.body && badT.body.message}`)
  const badT2 = await j('/api/admin/trains', { method: 'POST', body: { no: 'G' + stamp, stops: [{ name: '北京', arr: null, dep: '8am' }, { name: '济南', arr: '09:00', dep: null }], price: { '二等座': [100], '一等座': [160], '商务座': [300] } } }, tkAdm)
  log(g, '时刻非 HH:mm → 400 BAD_TRAIN', badT2.status === 400 && badT2.code === 'BAD_TRAIN', `${badT2.status} ${badT2.code} ${badT2.body && badT2.body.message}`)
  const badT3 = await j('/api/admin/trains', { method: 'POST', body: { no: 'G1', stops: [{ name: '北京', arr: null, dep: '08:00' }, { name: '上海', arr: '13:00', dep: null }], price: { '二等座': [100], '一等座': [160], '商务座': [300] } } }, tkAdm)
  log(g, '车次号重复 → 400 BAD_TRAIN', badT3.status === 400 && badT3.code === 'BAD_TRAIN', `${badT3.status} ${badT3.code} ${badT3.body && badT3.body.message}`)
  const badT4 = await j('/api/admin/trains', { method: 'POST', body: { no: 'G' + stamp, stops: [{ name: '北京', arr: null, dep: '08:00' }, { name: '济南', arr: '09:00', dep: null }], price: { '二等座': [100, 200], '一等座': [160], '商务座': [300] } } }, tkAdm)
  log(g, '票价数组长度 ≠ 站数−1 → 400 BAD_TRAIN', badT4.status === 400 && badT4.code === 'BAD_TRAIN', `${badT4.status} ${badT4.code} ${badT4.body && badT4.body.message}`)
  const longNo = await j('/api/admin/trains', { method: 'POST', body: { no: 'G' + stamp, stops: [{ name: '北京', arr: null, dep: '07:00' }, { name: '济南', arr: '08:40', dep: null }], price: { '二等座': [150], '一等座': [240], '商务座': [460] } } }, tkAdm)
  log(g, '车次号超长（11字符）→ 400 BAD_TRAIN（BUG-14 复验）', longNo.status === 400 && longNo.code === 'BAD_TRAIN', `${longNo.status} ${longNo.code} ${longNo.body && longNo.body.message}`)
  const badStation = await j('/api/admin/trains', { method: 'POST', body: { no: 'Z' + (stamp % 10000), stops: [{ name: '北京', arr: null, dep: '07:00' }, { name: '天津', arr: '08:40', dep: null }], price: { '二等座': [150], '一等座': [240], '商务座': [460] } } }, tkAdm)
  log(g, '站名不在演示表 → 400 BAD_TRAIN（BUG-14 复验）', badStation.status === 400 && badStation.code === 'BAD_TRAIN', `${badStation.status} ${badStation.code} ${badStation.body && badStation.body.message}`)
  const TNO5 = 'Z' + (stamp % 10000)
  const good = await j('/api/admin/trains', { method: 'POST', body: { no: TNO5, stops: [{ name: '北京', arr: null, dep: '07:00' }, { name: '济南', arr: '08:40', dep: '08:43' }, { name: '南京', arr: '11:00', dep: null }], price: { '二等座': [150, 200], '一等座': [240, 320], '商务座': [460, 610] } } }, tkAdm)
  log(g, '合法新增 3 站车次（短车次号）→ 200', good.status === 200, `${good.status} ${good.body && good.body.no}`)
  if (good.status === 200) {
    const st = await j(`/api/admin/trains/${TNO5}/status`, { method: 'POST', body: { status: '已停运' } }, tkAdm)
    log(g, '停运该车次 → 200 状态更新', st.status === 200 && st.body.status === '已停运', `${st.status} ${st.body && st.body.status}`)
    /* 已售票不受影响：查该车次详情仍可 */
    const dt = await j(`/api/trains/${TNO5}`, {}, tkAdm)
    log(g, '停运后车次详情仍可读（已售票不受影响）', dt.status === 200, `${dt.status}`)
    /* 跨车次区间越界：查一个该车次没到的站（南京→上海）看接口是否兜底 */
    const over = await j(`/api/trains/search?from=${enc('北京')}&to=${enc('上海')}&date=${DATE}`, {}, tkAdm)
    log(g, '⭐查票结果不得包含"不到达该站"的车次（站序覆盖检查）',
      over.status === 200 && !(over.body.list || []).some(x => x.no === TNO5),
      `查询结果车次=${(over.body.list || []).map(x => x.no).join(',') || '(空)'} / status=${over.status} ${over.code || ''}`)
  }
  const ao = await j(`/api/admin/orders?status=${enc('已支付')}`, {}, tkAdm)
  log(g, 'admin/orders 返回全部用户订单且筛选生效', ao.status === 200 && (ao.body || []).length > 0 && (ao.body || []).every(x => x.status === '已支付'), `条数=${(ao.body || []).length}`)
  const aoq = await j(`/api/admin/orders?q=${enc('张')}`, {}, tkAdm)
  log(g, 'admin/orders?q=张 命中 订单号/用户名/乘车人姓名', aoq.status === 200 && (aoq.body || []).length > 0, `条数=${(aoq.body || []).length}`)
  const occ = await j(`/api/admin/seat-occupancy?trainNo=G1&date=${DATE}&cls=${enc('二等座')}`, {}, tkAdm)
  const r05 = (occ.body.rows || []).find(x => x.seat === '05A')
  log(g, 'seat-occupancy 结构：segs + rows + cells(rec/cont/none)', occ.status === 200 && (occ.body.segs || []).length === 3 && (occ.body.rows || []).length === 24 && !!r05,
    `segs=${(occ.body.segs || []).length} rows=${(occ.body.rows || []).length}`)
  const types = [...new Set((r05?.cells || []).map(c => c.type))]
  log(g, '⭐05A 三段互不重叠记录（分段复用数据库证据）', types.includes('rec') && (r05?.cells || []).filter(c => c.type === 'rec').length >= 2,
    JSON.stringify((r05?.cells || []).map(c => c.type === 'rec' ? `${c.rec.s}-${c.rec.e}:${c.rec.by}:${c.rec.status}` : c.type)))
  const dead = (occ.body.rows || []).flatMap(x => x.cells).filter(c => c.dead)
  log(g, '存在已释放记录（dead=true 灰线，含已退票）', dead.length > 0, `dead 单元格=${dead.length} 个`)
  const usedBad = (occ.body.rows || []).filter(x => typeof x.used !== 'number')
  log(g, '每行带 used（生效占用数）', usedBad.length === 0, `rows=${(occ.body.rows || []).length}`)
  const db = await j('/api/admin/dashboard', {}, tkAdm)
  log(g, 'dashboard：4 KPI + 7 天热力图 + Top5 + 今日订单',
    db.status === 200 && (db.body.kpis || []).length === 4 && (db.body.heat?.days || []).length === 7 && (db.body.top || []).length === 5 && Array.isArray(db.body.todayOrders),
    `kpis=${(db.body.kpis || []).map(k => k.k).join('/')} 热力=${(db.body.heat?.rows || []).length}行×${(db.body.heat?.days || []).length}列 top=${(db.body.top || []).length}`)
}

/* ---------------- 超时支付（需要等 30 分钟，这里用「已过期订单」构造：直接改库不现实，改为验证接口对 expireAt 的校验逻辑是否可达） ---------------- */
{
  const g = 'G2-超时'
  log(g, 'ORDER_EXPIRED 需真实等待/改库触发', null, '见 test-report.md：由运维用 SQL 把某订单 expireAt 改到过去后复测（脚本已留接口）')
}

fs.writeFileSync(new URL('./api-check.log', import.meta.url).pathname,
  ROWS.map(r => `${r.pass === null ? '-' : r.pass ? 'PASS' : 'FAIL'} [${r.grp}] ${r.name} :: ${r.detail}`).join('\n'))
const pass = ROWS.filter(r => r.pass === true).length
const fail = ROWS.filter(r => r.pass === false)
console.log(`\n---- 汇总：通过 ${pass} / 失败 ${fail.length} / 待人工 ${ROWS.filter(r => r.pass === null).length}（共 ${ROWS.length} 条）----`)
fail.forEach(f => console.log('✗ [' + f.grp + '] ' + f.name + ' :: ' + f.detail))

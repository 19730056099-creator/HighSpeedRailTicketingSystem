#!/usr/bin/env node
/* =====================================================================
   v8 / W1：OBS-06 候补提示文案拆分实测（v8-waitlist-msg.mjs）
   用法：node test-scripts/v8-waitlist-msg.mjs
        BASE=http://localhost:8081 node test-scripts/v8-waitlist-msg.mjs
   目标：证明 6 种入参各自给出「贴切的中文提示 + 正确状态码」，且零 500。
   只新建文件，不改业务代码；用临时账号 t<时间戳>w 演示，避免污染演示账号。
   ===================================================================== */
const BASE = process.env.BASE || 'http://localhost:8080'
const stamp = Math.floor(Date.now() / 1000)
const ACCT = `t${stamp}w`
const ROWS = []
const RAW = []

const call = async (path, opt = {}, token) => {
  const res = await fetch(BASE + path, {
    method: opt.method || 'GET',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
    body: opt.body ? JSON.stringify(opt.body) : undefined,
  }).catch(e => ({ status: 0, _err: String(e.message), json: async () => ({ _err: e.message }) }))
  let body = null
  try { body = await res.json() } catch (e) { body = null }
  RAW.push({ path, opt: opt.body || null, status: res.status, body })
  return { status: res.status, body, code: body && body.code, message: body && body.message }
}

const check = (id, title, pass, actual) => {
  ROWS.push({ id, title, pass, actual })
  console.log(`${pass ? '✓' : '✗'} [${id}] ${title}\n    实际：${actual}`)
}

/* 未来可候补的日期（本地日 +2 天，避开 Q1 已发车） */
const FUTURE = new Date(Date.now() + 2 * 86400000 - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10)

console.log(`目标 ${BASE} ｜ 临时账号 ${ACCT} ｜ 候补日期 ${FUTURE}\n`)

const login = await call('/api/auth/login', { method: 'POST', body: { username: 'passenger', password: '123456' } })
const tkDemo = login.body && login.body.token

/* --- W1-00 未登录必须 401，不能先校验参数 --- */
{
  const r = await call('/api/waitlist', { method: 'POST', body: { from: '北京', to: '上海', date: FUTURE, cls: '二等座', deadline: FUTURE } })
  check('W1-00', '未登录提交候补 → 401 AUTH（先鉴权后校验）', r.status === 401 && r.code === 'AUTH', `${r.status} ${r.code} ${r.message}`)
}

/* --- W1-01 用临时账号，演示账号的候补列表保持干净 --- */
const rg = await call('/api/auth/register', { method: 'POST', body: { username: ACCT, password: 'test123456' } })
const tk = rg.body && rg.body.token
check('W1-01', '注册临时测试账号（隔离演示数据）', rg.status === 200 && !!tk, `${rg.status} role=${rg.body && rg.body.role}`)

/* --- W1-02..05 OBS-06 第一条文案：站名缺失 --- */
const MISS = '请填写出发站和到达站。'
const cases = [
  ['W1-02', 'from/to 两个字段都不传', { date: FUTURE, cls: '二等座', deadline: FUTURE }],
  ['W1-03', 'from 传空字符串 ""', { from: '', to: '上海', date: FUTURE, cls: '二等座', deadline: FUTURE }],
  ['W1-04', 'to 传全空格 "   "', { from: '北京', to: '   ', date: FUTURE, cls: '二等座', deadline: FUTURE }],
  ['W1-05', 'from/to 显式传 null', { from: null, to: null, date: FUTURE, cls: '二等座', deadline: FUTURE }],
]
for (const [id, title, body] of cases) {
  const r = await call('/api/waitlist', { method: 'POST', body }, tk)
  check(id, title + ` → 400 BAD_QUERY「${MISS}」`, r.status === 400 && r.code === 'BAD_QUERY' && r.message === MISS,
    `${r.status} ${r.code} 「${r.message}」`)
}

/* --- W1-06 OBS-06 第二条文案：站名不在演示线路 --- */
{
  const r = await call('/api/waitlist', { method: 'POST', body: { from: '火星站', to: '上海', date: FUTURE, cls: '二等座', deadline: FUTURE } }, tk)
  check('W1-06', '非法站名「火星站」→ 400 提示只支持演示线路', r.status === 400 && r.code === 'BAD_QUERY' && /北京.*济南.*南京.*上海/.test(r.message || '') && r.message !== MISS,
    `${r.status} ${r.code} 「${r.message}」`)
  const r2 = await call('/api/waitlist', { method: 'POST', body: { from: '北京', to: '广州南', date: FUTURE, cls: '二等座', deadline: FUTURE } }, tk)
  check('W1-06b', '终点「广州南」不在线路 → 同一线路提示', r2.status === 400 && r2.code === 'BAD_QUERY' && /演示数据/.test(r2.message || ''),
    `${r2.status} ${r2.code} 「${r2.message}」`)
}

/* --- W1-07 OBS-06 第三条文案：顺序反了 / 同站 --- */
{
  const r = await call('/api/waitlist', { method: 'POST', body: { from: '上海', to: '北京', date: FUTURE, cls: '二等座', deadline: FUTURE } }, tk)
  check('W1-07', '反向区间 上海→北京 → 400「出发站必须在到达站之前」', r.status === 400 && r.code === 'BAD_QUERY' && r.message === '出发站必须在到达站之前',
    `${r.status} ${r.code} 「${r.message}」`)
  const r2 = await call('/api/waitlist', { method: 'POST', body: { from: '南京', to: '南京', date: FUTURE, cls: '二等座', deadline: FUTURE } }, tk)
  check('W1-07b', '同一车站 南京→南京 → 400 顺序提示', r2.status === 400 && r2.code === 'BAD_QUERY' && r2.message === '出发站必须在到达站之前',
    `${r2.status} ${r2.code} 「${r2.message}」`)
}

/* --- W1-08 三条文案互不串台（回归 BUG-18 兜底仍在） --- */
{
  const r = await call('/api/waitlist', { method: 'POST', body: { from: '北京', to: '上海', date: FUTURE, deadline: FUTURE } }, tk)
  check('W1-08', '站名正确但不传 cls → 400「请选择席别。」（不是 500）', r.status === 400 && r.code === 'BAD_QUERY' && r.message === '请选择席别。',
    `${r.status} ${r.code} 「${r.message}」`)
  const r2 = await call('/api/waitlist', { method: 'POST', body: { from: '北京', to: '上海', date: FUTURE, cls: '无座', deadline: FUTURE } }, tk)
  check('W1-08b', '非法席别「无座」→ 400 带席别名提示', r2.status === 400 && r2.code === 'BAD_QUERY' && /席别不合法/.test(r2.message || ''),
    `${r2.status} ${r2.code} 「${r2.message}」`)
  const r3 = await call('/api/waitlist', { method: 'POST', body: { from: '火星站', to: '', date: FUTURE, cls: '二等座', deadline: FUTURE } }, tk)
  check('W1-08c', '既没填终点又填错起点 → 优先「请填写出发站和到达站。」（校验次序稳定）', r3.status === 400 && r3.message === MISS,
    `${r3.status} ${r3.code} 「${r3.message}」`)
}

/* --- W1-09 截止日期两条文案（原 v7 已对，本轮确认没被改坏） --- */
{
  const past = new Date(Date.now() - 86400000).toISOString().slice(0, 10)
  const r = await call('/api/waitlist', { method: 'POST', body: { from: '北京', to: '上海', date: FUTURE, cls: '二等座', deadline: past } }, tk)
  check('W1-09', '截止日期已过 → 400 BAD_DEADLINE', r.status === 400 && r.code === 'BAD_DEADLINE' && /截止时间已过/.test(r.message || ''),
    `${r.status} ${r.code} 「${r.message}」`)
  const r2 = await call('/api/waitlist', { method: 'POST', body: { from: '北京', to: '上海', date: FUTURE, cls: '二等座', deadline: '2026/13/45' } }, tk)
  check('W1-09b', '截止日期格式错 → 400 BAD_DEADLINE 格式提示', r2.status === 400 && r2.code === 'BAD_DEADLINE' && /格式不正确/.test(r2.message || ''),
    `${r2.status} ${r2.code} 「${r2.message}」`)
  const r3 = await call('/api/waitlist', { method: 'POST', body: { from: '北京', to: '上海', date: FUTURE, cls: '二等座', deadline: null } }, tk)
  check('W1-09c', '截止日期传 null → 400（不能 500，回归 BUG-18）', r3.status === 400 && r3.code === 'BAD_DEADLINE',
    `${r3.status} ${r3.code} 「${r3.message}」`)
}

/* --- W1-10 正常登记必须仍然成功，并可取消 --- */
let wlCode = null
{
  const r = await call('/api/waitlist', { method: 'POST', body: { from: '北京', to: '上海', date: FUTURE, cls: '二等座', deadline: FUTURE } }, tk)
  wlCode = r.body && r.body.id
  check('W1-10', '正常登记 北京→上海 → 200 + 候补号 HBxx + pos', r.status === 200 && /^HB\d+$/.test(wlCode || '') && r.body.status === '排队中' && typeof r.body.pos === 'number',
    `${r.status} id=${wlCode} status=${r.body && r.body.status} pos=${r.body && r.body.pos}`)
  const mine = await call('/api/waitlist/mine', {}, tk)
  check('W1-10b', 'GET /api/waitlist/mine 能看到这条排队中候补', mine.status === 200 && (mine.body || []).some(w => w.id === wlCode && w.status === '排队中'),
    `${mine.status} 条数=${(mine.body || []).length}`)
  const c1 = await call(`/api/waitlist/${wlCode}/cancel`, { method: 'POST' }, tk)
  check('W1-10c', '取消候补 → 200 已作废（测试数据自清理）', c1.status === 200 && c1.body.status === '已作废', `${c1.status} ${c1.body && c1.body.status}`)
  const c2 = await call(`/api/waitlist/${wlCode}/cancel`, { method: 'POST' }, tk)
  check('W1-10d', '重复取消 → 409 BAD_STATUS 中文提示', c2.status === 409 && c2.code === 'BAD_STATUS' && /不在排队中/.test(c2.message || ''),
    `${c2.status} ${c2.code} 「${c2.message}」`)
  const nf = await call('/api/waitlist/HB99999/cancel', { method: 'POST' }, tk)
  check('W1-10e', '取消不存在的候补号 → 404 NOT_FOUND', nf.status === 404 && nf.code === 'NOT_FOUND', `${nf.status} ${nf.code} 「${nf.message}」`)
}

/* --- W1-11 全局：零 500、零 INTERNAL --- */
{
  const five = RAW.filter(r => r.status >= 500 || (r.body && r.body.code === 'INTERNAL'))
  check('W1-11', `${RAW.length} 次请求零 500 / 零 INTERNAL`, five.length === 0, five.length ? JSON.stringify(five).slice(0, 400) : '无')
  const leaked = RAW.filter(r => r.body && /NullPointer|IndexOutOfBounds|NumberFormat|Exception|stack/i.test(JSON.stringify(r.body)))
  check('W1-12', '错误响应不泄漏异常类名/堆栈', leaked.length === 0, leaked.length ? JSON.stringify(leaked[0]).slice(0, 300) : '无')
}

console.log(`\n--- W1 汇总：${ROWS.filter(r => r.pass).length}/${ROWS.length} 通过 ---`)

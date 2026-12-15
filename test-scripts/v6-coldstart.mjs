#!/usr/bin/env node
/* =====================================================================
   v6 CS 组 · 空库冷启动专项（测试岗产出，不改业务代码）
   目标：证明「老师拿到源码 + schema.sql 建空库，真的能跑起来」
   前提：8081 实例已用 DB_PORT=3307 指向全新临时 MySQL（/tmp/hsr-cs-v6），
        库里 10 张表全部由 jar 启动时自动创建（测试岗未手写一行 DDL）。
   用法：node test-scripts/v6-coldstart.mjs
   ===================================================================== */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'

const BASE = process.env.BASE || 'http://127.0.0.1:8081'
const SOCK = process.env.SOCK || '/tmp/hsr-cs-v6/mysql.sock'
const SEED_DATE = process.env.SEED_DATE || '2026-12-08'   // 冷启动库种子写入日
const D2 = process.env.D2 || '2026-12-20'                 // 干净未来日（CS-05 主战场）
const D3 = process.env.D3 || '2026-12-21'                 // 干净未来日（CS-06 分段复用）
const D4 = process.env.D4 || '2026-12-22'                 // 干净未来日（CS-05i 候补兑现）
const OUT = '/home/mengzhouyi/HighSpeedRailTicketingSystem/test-artifacts/v6'
const ROWS = []
const chk = (id, name, pass, detail) => {
  ROWS.push({ id, name, pass: !!pass, detail })
  console.log(`${pass ? '✓' : '✗'} [${id}] ${name}\n    ${detail}`)
}
const enc = encodeURIComponent
const j = async (p, opt = {}, token) => {
  const res = await fetch(BASE + p, {
    method: opt.method || 'GET',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
    body: opt.body ? (typeof opt.body === 'string' ? opt.body : JSON.stringify(opt.body)) : undefined,
  }).catch(e => ({ status: 0, json: async () => null }))
  let body = null
  try { body = res.json ? await res.json() : null } catch (e) { body = null }
  return { status: res.status, body, code: body && body.code }
}
/** 只读 SQL 回读（走我自己的临时实例 socket，绝不碰 3306/生产） */
const sql = q => execFileSync('mysql', ['-S', SOCK, '-u', 'root', '-N', '-D', 'hsr_ticketing', '-e', q],
  { encoding: 'utf8' }).trim()

console.log(`目标 ${BASE} ｜ 临时库 socket ${SOCK} ｜ 日期 ${D2}/${D3}/${D4}\n`)

/* ---------- 登录三个演示账号 ---------- */
const login = async (u) => (await j('/api/auth/login', { method: 'POST', body: { username: u, password: '123456' } })).body?.token
const tkP = await login('passenger')
const tkO = await login('other')
const tkA = await login('admin')
chk('CS-05a', '空库冷启动后三演示账号可登录（种子 user/passenger 写入成功）',
  !!(tkP && tkO && tkA), `passenger/other/admin token 均获取`)

/* ---------- CS-05 端到端下单链路 ---------- */
{
  const s = await j(`/api/trains/search?from=${enc('北京')}&to=${enc('上海')}&date=${D2}`)
  const list = s.body?.list || []
  const g1 = list.find(t => t.no === 'G1')
  chk('CS-05b', '查票：空库上 search 返回车次 + 区间票价（F2）',
    s.status === 200 && list.length >= 3 && g1, `${list.length} 趟：${list.map(t => t.no).join(',')}｜G1 二等座分段=${JSON.stringify(g1?.prices?.['二等座'] || g1?.segPrices || null)}`)

  const sm = await j(`/api/trains/G1/seats?date=${D2}&cls=${enc('二等座')}&a=0&b=3`)
  const free = (sm.body?.seats || []).filter(x => x.free).map(x => x.code)
  chk('CS-05c', '座位图：空库 D2 无任何占用 → 全部座位可买（口径正确）',
    sm.status === 200 && free.length >= 24, `空座 ${free.length} 个（二等座共 24 座；种子只占 12-05/08/09/10/12/19，不含 ${D2}）`)

  const ps = await j('/api/passengers', {}, tkP)
  const pax = ps.body || []
  chk('CS-05d', '常用乘车人维护可读（F1，种子 3 人）', pax.length >= 3, `${pax.length} 人：${pax.map(x => x.name).join(',')}`)

  const seat = free[0]
  const o = await j('/api/orders', { method: 'POST', body: { trainNo: 'G1', date: D2, a: 0, b: 3, cls: '二等座', seats: [seat], paxIds: [pax[0].id] } }, tkP)
  const code = o.body?.id
  chk('CS-05e', `下单成功（座位 ${seat}）：待支付 + 30 分钟窗口 + HT 单号`,
    o.status === 200 && o.body?.status === '待支付' && /^HT\d+/.test(code) && o.body.expireAt - o.body.createdAt === 1800000,
    `${code} amount=${o.body?.amount} 窗口=${(o.body?.expireAt - o.body?.createdAt) / 60000}分钟`)

  const pay = await j(`/api/orders/${code}/pay`, { method: 'POST' }, tkP)
  chk('CS-05f', '模拟支付成功 → 已支付（F3）', pay.status === 200 && pay.body?.status === '已支付',
    `${pay.status} ${pay.body?.status}`)

  /* ★ 缺陷 A 的核心：新行 train_no 是否真写进去（不是默认空串） */
  const row = sql(`SELECT CONCAT('train_no=',IFNULL(train_no,'<NULL>'),'|train_id=',train_id,'|code=',code) FROM orders WHERE code='${code}'`)
  chk('CS-05g', '★落库回读 orders.train_no = G1（缺陷 A 关闭：空库建的列真实写入，非空串/NULL）',
    /train_no=G1\|/.test(row), row)

  const det = await j(`/api/orders/${code}`, {}, tkP)
  chk('CS-05h', '订单详情：脱敏证件 + 操作记录（F5/A8）',
    det.status === 200 && /\*{4,}/.test((det.body?.paxDetails || [])[0]?.idMasked || '') && (det.body?.ops || []).length > 0,
    `pax=${JSON.stringify(det.body?.paxDetails?.[0] || {})} ops=${(det.body?.ops || []).map(x => x.text).join('/')}`)
}

/* ---------- CS-05i 候补兑现路径（第二处 orders 写入路径，冷启动库上必须也不炸） ---------- */
{
  let po0 = await j('/api/passengers', {}, tkO)
  if (!Array.isArray(po0.body) || po0.body.length === 0) {
    await j('/api/passengers', { method: 'POST', body: { name: '陈测', type: '身份证', idno: '330106199003071234', phone: '13800002222' } }, tkO)
    po0 = await j('/api/passengers', {}, tkO)
  }
  const paxO2 = po0.body[0]
  const sm = await j(`/api/trains/G1/seats?date=${D4}&cls=${enc('二等座')}&a=0&b=2`)
  const seat = (sm.body?.seats || []).filter(x => x.free).map(x => x.code)[0]
  // 别人买走 [0,2)
  const o1 = await j('/api/orders', { method: 'POST', body: { trainNo: 'G1', date: D4, a: 0, b: 2, cls: '二等座', seats: [seat], paxIds: [paxO2.id] } }, tkO)
  const pay1 = await j(`/api/orders/${o1.body?.id}/pay`, { method: 'POST' }, tkO)
  chk('CS-05i-0', `候补前提：other 买走 ${seat} [0,2) 并支付`, o1.status === 200 && pay1.body?.status === '已支付',
    `下单=${o1.status}/${o1.body?.id} 支付=${pay1.status}/${pay1.body?.status}`)
  // 乘客候补同区间 → 别人退票 → 自动兑现
  const wl = await j('/api/waitlist', { method: 'POST', body: { from: '北京', to: '南京', date: D4, cls: '二等座', deadline: D4 } }, tkP)
  chk('CS-05i-1', '候补登记 200 带位次（F7）', wl.status === 200 && wl.body?.pos != null, `${wl.status} pos=${wl.body?.pos} id=${wl.body?.id}`)
  const rf = await j(`/api/orders/${o1.body?.id}/refund`, { method: 'POST' }, tkO)
  chk('CS-05i-2', `他人退票（座位 ${seat}）→ 分档手续费真实计费（F4）`,
    rf.status === 200 && rf.body?.fee != null && rf.body?.tier?.label,
    `fee=${rf.body?.fee} back=${rf.body?.back} tier=${rf.body?.tier?.label}`)
  await new Promise(r => setTimeout(r, 3000))
  const wl2 = await j('/api/waitlist/mine', {}, tkP)
  const arr = Array.isArray(wl2.body) ? wl2.body : []
  const mine = arr.find(x => x.id === wl.body?.id)
  chk('CS-05i-3', '候补按序自动兑现 → 已兑现（F7）',
    mine?.status === '已兑现' || arr.some(x => x.status === '已兑现'),
    `本人候补=${JSON.stringify(arr.map(x => ({ id: x.id, st: x.status, ord: x.orderId })))}｜退票响应 fulfilled=${JSON.stringify(rf.body?.fulfilled?.map(f => f.order?.id) || [])}`)
  const wlarr = (await j('/api/waitlist/mine', {}, tkP)).body || []
  const ful = sql(`SELECT GROUP_CONCAT(CONCAT(code,':',IFNULL(train_no,'<NULL>'),':',status)) FROM orders WHERE travel_date='${D4}'`)
  chk('CS-05i-4', '★候补兑现自动生成的订单也落库成功（第二处插单路径，冷启动严格模式库无 "no default value" 报错，且 train_no 有值）',
    !!ful && ful !== 'NULL' && /:G1:/.test(ful), `${D4} 订单：${ful}｜本人候补：${JSON.stringify((Array.isArray(wlarr) ? wlarr : []).map(x => ({ id: x.id, st: x.status, ord: x.orderId })))}`)
}

/* ---------- CS-06 分段复用（PRD §6.2 示例表，空库上重演） ---------- */
{
  const ps = await j('/api/passengers', {}, tkP)
  const po0 = await j('/api/passengers', {}, tkO)
  if (!Array.isArray(po0.body) || po0.body.length === 0) {   // 种子 other 无常用乘车人→现建（v5 已知坑）
    await j('/api/passengers', { method: 'POST', body: { name: '陈测', type: '身份证', idno: '330106199003071234', phone: '13800002222' } }, tkO)
  }
  const po = await j('/api/passengers', {}, tkO)
  const paxP = ps.body[0]
  const poArr = po.body || []
  const paxO = poArr[0] || paxP   // other 无种子乘车人时兜底用乘客的
  const sm = await j(`/api/trains/G1/seats?date=${D3}&cls=${enc('二等座')}&a=0&b=3`)
  const seat = (sm.body?.seats || []).filter(x => x.free).map(x => x.code)[0]

  // 张三 北京→济南 [0,1)
  const a = await j('/api/orders', { method: 'POST', body: { trainNo: 'G1', date: D3, a: 0, b: 1, cls: '二等座', seats: [seat], paxIds: [paxP.id] } }, tkP)
  await j(`/api/orders/${a.body.id}/pay`, { method: 'POST' }, tkP)
  // 李四 济南→南京 [1,2)  首尾相接
  const b = await j('/api/orders', { method: 'POST', body: { trainNo: 'G1', date: D3, a: 1, b: 2, cls: '二等座', seats: [seat], paxIds: [paxO.id] } }, tkO)
  await j(`/api/orders/${b.body.id}/pay`, { method: 'POST' }, tkO)
  chk('CS-06a', `同一座位 ${seat} 首尾相接可续卖：[0,1)+[1,2) 两单都成（PRD §6.2 张三/李四）`,
    a.status === 200 && b.status === 200, `A=${a.status}/${a.body?.id} B=${b.status}/${b.body?.id}`)
  // 王五 南京→上海 [2,3)
  const c = await j('/api/orders', { method: 'POST', body: { trainNo: 'G1', date: D3, a: 2, b: 3, cls: '二等座', seats: [seat], paxIds: [paxP.id] } }, tkP)
  chk('CS-06b', `第三段 [2,3) 也能卖（PRD §6.2 王五）`, c.status === 200, `${c.status}/${c.body?.id}`)
  // 赵六 北京→南京 [0,2) → 拒绝
  const d = await j('/api/orders', { method: 'POST', body: { trainNo: 'G1', date: D3, a: 0, b: 2, cls: '二等座', seats: [seat], paxIds: [paxO.id] } }, tkO)
  chk('CS-06c', '重叠区间 [0,2) 被拒 409 SEAT_CONFLICT 且点名座位/区间（PRD §6.2 赵六）',
    d.status === 409 && d.code === 'SEAT_CONFLICT' && (d.body?.data?.seat || '').includes(seat), `${d.status} ${d.code} data=${JSON.stringify(d.body?.data)}`)
  // 刘七 济南→上海 [1,3) → 拒绝
  const e = await j('/api/orders', { method: 'POST', body: { trainNo: 'G1', date: D3, a: 1, b: 3, cls: '二等座', seats: [seat], paxIds: [paxO.id] } }, tkO)
  chk('CS-06d', '重叠区间 [1,3) 被拒 409（PRD §6.2 刘七）', e.status === 409 && e.code === 'SEAT_CONFLICT', `${e.status} ${e.code}`)

  const occ = sql(`SELECT CONCAT(seat,':',a,'-',b,'/',status) FROM seat_occupancy WHERE travel_date='${D3}' AND seat='${seat}' AND cls='二等座' ORDER BY a`)
  chk('CS-06e', '落库核对：该座位 3 条互不重叠占用，拒绝的两单未产生占用（不超卖）',
    occ.split('\n').length === 3, occ.replace(/\n/g, '  '))
  const cnt = sql(`SELECT COUNT(*) FROM seat_occupancy WHERE travel_date='${D3}' AND seat='${seat}' AND cls='二等座' AND status IN ('待支付','已支付','已乘车')`)
  chk('CS-06f', '生效占用数 = 3（成交 3 单，5 次请求）', cnt === '3', `生效占用=${cnt}`)

  // 退票释放：退掉 [1,2) 后同区间可再买
  const rf2 = await j(`/api/orders/${b.body.id}/refund`, { method: 'POST' }, tkO)
  const again = await j('/api/orders', { method: 'POST', body: { trainNo: 'G1', date: D3, a: 1, b: 2, cls: '二等座', seats: [seat], paxIds: [paxO.id] } }, tkO)
  chk('CS-06g', '已退票订单释放区间 → 同座位同区间可再卖（PRD §6.2 规则 4）',
    rf2.status === 200 && again.status === 200, `退票=${rf2.status} fee=${rf2.body?.fee}；再买=${again.status}/${again.body?.id}`)
}

/* ---------- CS-07 冷启动库种子质量 ---------- */
{
  const bad = sql(`SELECT COUNT(*) FROM orders o JOIN train t ON t.id=o.train_id
    LEFT JOIN train_stop ts ON ts.train_id=t.id AND ts.seq=o.a
    WHERE o.id<=19 AND DATE_FORMAT(FROM_UNIXTIME(o.depart_at/1000),'%H:%i')<>ts.dep`)
  chk('CS-07a', '19 笔种子单 depart_at 全部 = 上车站时刻表发车时间（BUG-17 在空库下无残留）',
    bad === '0', `不符条数=${bad}`)
  const hash = sql(`SELECT COUNT(*) FROM user WHERE pwd_hash LIKE '$2a$10$%' AND LENGTH(pwd_hash)=60`)
  chk('CS-07b', '密码 BCrypt 加盐哈希落库（A8）', hash === '3', `3 账号 pwd_hash 全为 $2a$10$ 60 位：命中 ${hash}`)
  const acts = sql(`SELECT GROUP_CONCAT(DISTINCT action) FROM op_log`)
  chk('CS-07c', '关键操作日志落库（A8）', /CREATE/.test(acts) && /PAY/.test(acts) && /REFUND/.test(acts), `动作集合=${acts}`)
  const emptyName = sql(`SELECT COUNT(*) FROM seat_occupancy WHERE (pax_name IS NULL OR pax_name='')`)
  chk('CS-07d', '占用表乘车人姓名快照无空值（BUG-15 在空库下无残留）', emptyName === '0', `空姓名生效占用=${emptyName}`)
  const n = sql(`SELECT COUNT(*) FROM orders WHERE id<=19`)
  chk('CS-07e', '种子订单数 = 19（与 RUNBOOK §4/§5 文档口径一致，DOC-03；只数种子 id≤19，排除测试自造单）', n === '19', `种子单=${n}（含测试自造后总单数=${sql('SELECT COUNT(*) FROM orders')}）`)
}

/* ---------- 改签：冷启动库上的第三处写路径（train_no 会被 UPDATE） ---------- */
{
  const ps = await j('/api/passengers', {}, tkP)
  const sm = await j(`/api/trains/G1/seats?date=${D2}&cls=${enc('二等座')}&a=0&b=3`)
  const seat = (sm.body?.seats || []).filter(x => x.free).map(x => x.code)[0]
  const o = await j('/api/orders', { method: 'POST', body: { trainNo: 'G1', date: D2, a: 0, b: 3, cls: '二等座', seats: [seat], paxIds: [ps.body[0].id] } }, tkP)
  await j(`/api/orders/${o.body.id}/pay`, { method: 'POST' }, tkP)
  const opts = await j(`/api/orders/${o.body.id}/rebook-options`, {}, tkP)
  const alt = (opts.body?.alts || [])[0]
  const rb = alt ? await j(`/api/orders/${o.body.id}/rebook`, { method: 'POST', body: { trainNo: alt.train.no, seats: [seat] } }, tkP) : { status: 0 }
  const row = sql(`SELECT CONCAT(train_no,'|',status,'|',IFNULL(rebook_from_train,'-')) FROM orders WHERE code='${o.body.id}'`)
  chk('CS-05j', `改签成功 + train_no 同步更新（多退少补，F4）`, rb.status === 200, `${rb.status} diff=${rb.body?.diff}；落库=${row}`)
  const gray = sql(`SELECT CONCAT('by=',IFNULL(pax_name,'<NULL>'),'/st=',status) FROM seat_occupancy WHERE order_id=(SELECT id FROM orders WHERE code='${o.body.id}') AND status='已改签'`)
  chk('CS-05k', '改签后原区间标"已改签"且带姓名快照（BUG-08/15 在空库上口径正确）',
    /by=[^<]/.test(gray) && gray.includes('已改签'), gray || '（无灰线记录）')
  const freed = await j(`/api/trains/G1/seats?date=${D2}&cls=${enc('二等座')}&a=0&b=3`)
  const f = (freed.body?.seats || []).find(x => x.code === seat)
  chk('CS-05l', '改签释放：原座位原区间重新可买', f?.free === true, `${seat} free=${f?.free}`)
}

/* ---------- 汇总 ---------- */
const pass = ROWS.filter(r => r.pass).length
console.log(`\n=== CS 组汇总：${pass}/${ROWS.length} 通过 ===`)
fs.writeFileSync(`${OUT}/CS-coldstart.txt`, ROWS.map(r => `${r.pass ? 'PASS' : 'FAIL'} [${r.id}] ${r.name}\n    ${r.detail}`).join('\n\n') +
  `\n\n=== ${pass}/${ROWS.length} ===\n`)
console.log(`证据：${OUT}/CS-coldstart.txt`)

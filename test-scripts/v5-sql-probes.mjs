#!/usr/bin/env node
/* =====================================================================
   v5 SQL 窗口专项（测试岗产出）：
   L4 支付超时窗口：SQL 把 expire_at 拨到过去 → 立刻支付 → 应 ORDER_EXPIRED
      + 自动取消 + 区间释放可再买（BUG-16 双路径之"未巡检"路径回归）
   L5 已发车拒退（Q1 拍板）：SQL 把 depart_at 拨到过去 → 报价/退票均应 409
      "列车已发车，不能退票。" → 测完还原 depart_at
   前提：在 backend/ 下 source .env 后运行（DB_USER/DB_PASSWORD/DB_NAME 在环境里）
   用法：cd backend && set -a && . ./.env && set +a && cd .. && node test-scripts/v5-sql-probes.mjs
   ===================================================================== */
import { execSync } from 'node:child_process'
const BASE = process.env.BASE || 'http://127.0.0.1:8080'
const j = async (p, o = {}, t) => {
  const r = await fetch(BASE + p, { method: o.method || 'GET', headers: { 'content-type': 'application/json', ...(t ? { authorization: 'Bearer ' + t } : {}) }, body: o.body ? JSON.stringify(o.body) : undefined })
  let b = null; try { b = await r.json() } catch { }
  return { status: r.status, body: b }
}
const sql = (s) => execSync(`MYSQL_PWD="${process.env.DB_PASSWORD}" mysql -u${process.env.DB_USER} ${process.env.DB_NAME} -N -e "${s}"`, { env: process.env }).toString().trim()
const TK = (await j('/api/auth/login', { method: 'POST', body: { username: 'passenger', password: '123456' } })).body.token
const pax = (await j('/api/passengers', {}, TK)).body[0].id
const D = process.env.PROBE_DATE || '2026-12-13'
const mk = (seat) => j('/api/orders', { method: 'POST', body: { trainNo: 'G1', date: D, a: 0, b: 3, cls: '二等座', seats: [seat], paxIds: [pax] } }, TK)

/* ---------- L4 超时窗口 ---------- */
const o = await mk('06A')
const id = o.body.id
console.log('L4 造单:', id, o.status)
sql(`UPDATE orders SET expire_at=UNIX_TIMESTAMP(NOW(3))*1000-60000 WHERE code='${id}'`)
const pay = await j(`/api/orders/${id}/pay`, { method: 'POST' }, TK)
console.log('L4 过期窗口内支付 →', pay.status, pay.body.code, 'fulfilled=' + JSON.stringify(pay.body.data && pay.body.data.fulfilled))
console.log('L4 订单自动转:', sql(`SELECT status FROM orders WHERE code='${id}'`))
const re = await mk('06A')
console.log('L4 超时释放后同座再买 →', re.status, (re.body && re.body.id) || re.body.code)
if (re.status === 200) { await j(`/api/orders/${re.body.id}/cancel`, { method: 'POST' }, TK); console.log('L4 再买单已取消清理') }

/* ---------- L5 已发车拒退（Q1） ---------- */
const o2 = await mk('07A')
const id2 = o2.body.id
await j(`/api/orders/${id2}/pay`, { method: 'POST' }, TK)
const origDep = sql(`SELECT depart_at FROM orders WHERE code='${id2}'`)
sql(`UPDATE orders SET depart_at=UNIX_TIMESTAMP(NOW(3))*1000-3600000 WHERE code='${id2}'`)
const q = await j(`/api/orders/${id2}/refund-quote`, {}, TK)
const rf = await j(`/api/orders/${id2}/refund`, { method: 'POST' }, TK)
sql(`UPDATE orders SET depart_at=${origDep} WHERE code='${id2}'`)
console.log('L5 已发车报价 →', q.status, q.body.code, q.body.message)
console.log('L5 已发车退票 →', rf.status, rf.body.code, rf.body.message)
console.log('L5 depart_at 已还原:', sql(`SELECT depart_at FROM orders WHERE code='${id2}'`) === origDep)
console.log('L5 订单保持已支付:', sql(`SELECT status FROM orders WHERE code='${id2}'`))
console.log('L5 测试订单:', id2, '（已支付，保留为演示数据；depart_at 已还原）')

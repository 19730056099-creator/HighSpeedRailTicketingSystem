#!/usr/bin/env node
/* =====================================================================
   A4 性能取证（测试岗产出，只读接口，不改数据）
   用法：node test-scripts/v3-bench.mjs   （N=100 CONC=20 可覆盖）
   测：search / seats / availability —— 串行 50 次取 P50/P95/max，再 20 并发压 30 秒窗口
   ===================================================================== */
const BASE = process.env.BASE || 'http://localhost:8080'
const DATE = process.env.DATE || new Date(Date.now() + 86400000).toISOString().slice(0, 10)
const enc = encodeURIComponent
const targets = {
  'search 北京→上海': `/api/trains/search?from=${enc('北京')}&to=${enc('上海')}&date=${DATE}`,
  'seats 二等座[0,3)': `/api/trains/G1/seats?date=${DATE}&cls=${enc('二等座')}&a=0&b=3`,
  'availability [0,2)': `/api/trains/G1/availability?date=${DATE}&a=0&b=2`,
}
const stat = a => { const s = [...a].sort((x, y) => x - y); return { p50: s[Math.floor(s.length * .5)], p95: s[Math.floor(s.length * .95)], p99: s[Math.floor(s.length * .99)], max: s[s.length - 1], min: s[0], n: s.length } }
const one = async p => { const t = process.hrtime.bigint(); const r = await fetch(BASE + p); await r.text(); return Number(process.hrtime.bigint() - t) / 1e6 }

console.log(`目标 ${BASE} ｜ 日期 ${DATE} ｜ 预热 5 次\n`)
for (const [name, p] of Object.entries(targets)) {
  if (!p) continue
  for (let i = 0; i < 5; i++) await one(p)
  const ts = []
  for (let i = 0; i < 50; i++) ts.push(await one(p))
  const s = stat(ts)
  console.log(`串行 ${name.padEnd(22)} P50=${s.p50.toFixed(1)}ms P95=${s.p95.toFixed(1)}ms P99=${s.p99.toFixed(1)}ms max=${s.max.toFixed(1)}ms min=${s.min.toFixed(1)}ms (n=${s.n})  ${s.p95 < 500 ? '✅ <500ms' : '❌ 超 500ms'}`)
}
/* 并发：20 个同时打 search，跑 5 轮 */
const p = targets['search 北京→上海']
for (let i = 0; i < 5; i++) await one(p)
const ct = []
for (let round = 0; round < 5; round++) {
  const t = process.hrtime.bigint()
  await Promise.all(Array.from({ length: 20 }, () => fetch(BASE + p).then(r => r.text())))
  ct.push(Number(process.hrtime.bigint() - t) / 1e6)
}
const cs = stat(ct)
const med = cs.p50
console.log(`\n并发 20×search（5 轮，每轮 20 个请求全部返回）  单轮耗时 P50=${med.toFixed(0)}ms max=${cs.max.toFixed(0)}ms  → 20 并发下最慢请求 ${cs.max.toFixed(0)}ms ${cs.max < 500 ? '✅ <500ms' : '❌ 超 500ms'}`)
console.log(`吞吐 ≈ ${(20 / (med / 1000)).toFixed(0)} req/s`)

#!/usr/bin/env node
/* =====================================================================
   v8 / CS-09：候补号撞种子号 → 500 的确定性复现（v8-hb-collision.mjs）
   用法：node test-scripts/v8-hb-collision.mjs
        BASE=http://127.0.0.1:8081 SOCK=/tmp/hsr-cs-v8/mysql.sock node test-scripts/v8-hb-collision.mjs
   根因：SeedService 硬编码插入候补号 'HB21'/'HB22'（自增 id=1/2），
        而 WaitlistService 用 code = "HB" + %02d(id) 回填 → id 到 21/22 时撞 uk_code → 500 INTERNAL。
   证明方式：在全新空库冷启动实例上连续登记，观察恰好在第 21、22 号处失败、之后恢复。
   ===================================================================== */
import { execFileSync } from 'node:child_process'
const BASE = process.env.BASE || 'http://127.0.0.1:8080'
const SOCK = process.env.SOCK || ''
const N = Number(process.env.N || 26)
const stamp = Math.floor(Date.now() / 1000)
const enc = encodeURIComponent
const sql = q => SOCK
  ? execFileSync('mysql', ['-S', SOCK, '-u', 'root', '-N', '-D', 'hsr_ticketing', '-e', q], { encoding: 'utf8' }).trim()
  : execFileSync('mysql', ['-h', '127.0.0.1', '-u', 'hsr_app', `-p${process.env.DBP || '1Nt5JjRAVSCSZ8VM1C7x'}`, '-N', '-D', 'hsr_ticketing', '-e', q], { encoding: 'utf8' }).trim()
const j = async (p, opt = {}, token) => {
  const res = await fetch(BASE + p, {
    method: opt.method || 'GET',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
    body: opt.body ? JSON.stringify(opt.body) : undefined,
  }).catch(e => ({ status: 0, json: async () => ({ _err: e.message }) }))
  let body = null; try { body = await res.json() } catch (e) { body = null }
  return { status: res.status, body, code: body && body.code, message: body && body.message }
}

const before = sql('select ifnull(max(id),0) from waitlist')
console.log(`目标 ${BASE}${SOCK ? ' (临时冷启动库)' : ' (本地库)'} ｜ 当前 waitlist 最大 id=${before} ｜ 计划登记 ${N} 次\n`)
const li = await j('/api/auth/login', { method: 'POST', body: { username: 'passenger', password: '123456' } })
const tk = li.body.token
const rows = []
for (let i = 1; i <= N; i++) {
  const date = '2027-01-' + String(10 + (i % 15)).padStart(2, '0')     // 每天一条，互不干扰
  const r = await j('/api/waitlist', { method: 'POST', body: { from: '北京', to: '上海', date, cls: '二等座', deadline: date } }, tk)
  rows.push({ i, status: r.status, id: r.body && r.body.id, code: r.code, msg: r.message })
  console.log(`#${String(i).padStart(2)} → HTTP ${r.status}  ${r.code || 'OK'}  ${r.body && r.body.id || ''}  「${r.message || ''}」`)
  if (r.status === 200 && r.body && r.body.id) await j(`/api/waitlist/${r.body.id}/cancel`, { method: 'POST' }, tk)
}
const after = sql('select ifnull(max(id),0) from waitlist')
const five = rows.filter(r => r.status >= 500)
console.log(`\n---- 结论 ----`)
console.log(`登记尝试 ${rows.length} 次，成功 ${rows.filter(r => r.status === 200).length}，500 ${five.length} 次（第 ${five.map(f => '#' + f.i).join(' / #')} 次）`)
console.log(`自增 id 从 ${before} 涨到 ${after}（失败的两次也把 id 烧掉了）`)
console.log(`库里候补号（前 30）：${sql('select group_concat(code order by id) from (select code,id from waitlist order by id limit 30) x')}`)
console.log(`种子占用的号（id<=2）：${sql("select group_concat(concat(id,'=',code)) from waitlist where id<=2")}`)
console.log(`撞号判定：${five.length ? 'FAIL —— 复现成功，500 出现在 id=' + five.map(f => f.i).join(',') : 'PASS —— 本轮未出现 500'}`)

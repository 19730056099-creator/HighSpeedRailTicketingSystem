#!/usr/bin/env node
/* =====================================================================
   v6 CS-08 · 真页面 × 空库冷启动（测试岗产出）
   场景还原：老师拿到源码 → 自己建空库 → 后端自动建表播种 → 打开前端 dist
   做法：前端用 VITE_API_BASE=http://127.0.0.1:8081/api 单独构建到 /tmp/hsr-cs-v6/dist，
        由 python http.server 在 5178 静态托管；后端 8081 连我的临时 MySQL（3307）。
        全程不改项目内任何文件（frontend/dist 保持原样）。
   用法：node test-scripts/v6-cold-ui.mjs
   ===================================================================== */
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { chromium } = require('/home/mengzhouyi/node_modules/playwright/index.js')
import fs from 'node:fs'

const OUT = '/home/mengzhouyi/HighSpeedRailTicketingSystem/test-artifacts/v6/cold-ui'
fs.mkdirSync(OUT, { recursive: true })
const BASE = 'http://127.0.0.1:5178/'
const ROWS = []
const errs = []
const chk = (id, name, pass, detail) => {
  ROWS.push({ id, name, pass: !!pass, detail })
  console.log(`${pass ? '✓' : '✗'} [${id}] ${name}\n    ${detail}`)
}
const wait = ms => new Promise(r => setTimeout(r, ms))

const ctx = await chromium.launchPersistentContext('/home/mengzhouyi/HighSpeedRailTicketingSystem/test-scripts/.profile-v6', {
  viewport: { width: 1440, height: 900 }, headless: true,
})
const page = ctx.pages()[0] || (await ctx.newPage())
page.on('console', m => { if (m.type() === 'error') errs.push('CONSOLE: ' + m.text().slice(0, 200)) })
page.on('pageerror', e => errs.push('PAGEERROR: ' + String(e).slice(0, 200)))
page.on('requestfailed', r => errs.push('REQFAIL: ' + r.url().slice(0, 120) + ' ' + (r.failure()?.errorText || '')))
const T = async () => await page.evaluate(() => document.body.innerText)
const shot = f => page.screenshot({ path: `${OUT}/${f}.png`, fullPage: true })

/* ---------- 1. 登录（种子账号，冷启动库里的哈希）---------- */
await page.goto(BASE + '?r=' + Math.random() + '#/login', { waitUntil: 'networkidle' })
await page.evaluate(() => localStorage.clear())
await page.reload({ waitUntil: 'networkidle' })
await page.waitForSelector('input[placeholder="请输入账号"]', { timeout: 20000 })
await page.locator('input[placeholder="请输入账号"]').fill('passenger')
await page.locator('input[placeholder="请输入密码"]').fill('123456')
await page.locator('button.btn.primary').last().click()
for (let i = 0; i < 25; i++) { await wait(400); if (!/\/login/.test(page.url())) break }
chk('CS-08a', '冷启动库 → 前端 dist 页面登录成功（BCrypt 校验走真库）', !/\/login/.test(page.url()), page.url())
await shot('01-login')

/* ---------- 2. 查票：种子占用日 ---------- */
await page.goto(BASE + '#/search', { waitUntil: 'networkidle' })
await wait(1200)
const dt = await page.$('input[type="date"]')
if (dt) { await dt.fill('2026-12-08'); await wait(200) }
const qbtn = await page.$('button.btn.primary')
if (qbtn) { await qbtn.click(); await wait(2500) }
let t = await T()
chk('CS-08b', '查票页出真数据（G1/G9/D3 + 区间票价）', /G1/.test(t) && /¥|662|443/.test(t),
  (t.match(/G1|G9|D3/g) || []).join(',') + ' ｜ 文本长度=' + t.length)
await shot('02-search')

/* ---------- 3. 座位图：分段复用在页面上的直接体现 ---------- */
const link = await page.$('text=选座购票') || await page.$('a:has-text("座")') || await page.$('button:has-text("选座")')
if (link) { await link.click(); await wait(2500) }
t = await T()
chk('CS-08c', '座位图渲染（24 座 + 占用/可售状态）', /05A|3车/.test(t), '文本片段=' + t.slice(0, 120).replace(/\n/g, ' / '))
await shot('03-seats')

/* ---------- 4. 管理端：座位区间占用表（答辩核心证据）---------- */
await page.evaluate(() => localStorage.removeItem('hsr-session'))
await page.goto(BASE + '?r=' + Math.random() + '#/login', { waitUntil: 'networkidle' })
await page.waitForSelector('input[placeholder="请输入账号"]', { timeout: 20000 })
await page.locator('input[placeholder="请输入账号"]').fill('admin')
await page.locator('input[placeholder="请输入密码"]').fill('123456')
await page.locator('button.btn.primary').last().click()
for (let i = 0; i < 25; i++) { await wait(400); if (!/\/login/.test(page.url())) break }
await page.goto(BASE + '#/admin/seats', { waitUntil: 'networkidle' })
await wait(2200)
await page.locator('select').nth(0).selectOption({ label: 'G1' }).catch(() => {})
await page.locator('input[type=date]').first().fill('2026-12-08').catch(() => {})
await page.locator('button:has-text("查询")').click().catch(() => {})
await wait(2600)
t = await T()
const occRows = await page.locator('table tbody tr').allInnerTexts()
const row05 = occRows.find(r => /05A/.test(r)) || ''
const segs = (row05.match(/张\*|李\*|王\*|孙\*/g) || []).length
chk('CS-08d', '⭐管理端占用表在冷启动库上显示“同座不同区间分卖”（05A 多段不同人）',
  /05A/.test(row05) && segs >= 2, `05A 行脱敏姓名命中 ${segs} 处：` + row05.replace(/\n/g, ' ').slice(0, 160))
await shot('04-occupancy')

/* ---------- 5. 看板 ---------- */
await page.goto(BASE + '#/admin/dashboard', { waitUntil: 'networkidle' })
await wait(2500)
t = await T()
chk('CS-08e', '运营看板出数（销售额/订单数/上座率/兑现率）',
  /销售额/.test(t) && /上座率|候补/.test(t), t.slice(0, 150).replace(/\n/g, ' / '))
await shot('05-dashboard')

/* ---------- 6. 乘客越权 403 ---------- */
await page.evaluate(() => localStorage.removeItem('hsr-session'))
await page.goto(BASE + '?r=' + Math.random() + '#/login', { waitUntil: 'networkidle' })
await page.waitForSelector('input[placeholder="请输入账号"]', { timeout: 20000 })
await page.locator('input[placeholder="请输入账号"]').fill('passenger')
await page.locator('input[placeholder="请输入密码"]').fill('123456')
await page.locator('button.btn.primary').last().click()
for (let i = 0; i < 25; i++) { await wait(400); if (!/\/login/.test(page.url())) break }
await page.goto(BASE + '#/admin/trains', { waitUntil: 'networkidle' })
await wait(2000)
t = await T()
chk('CS-08f', '乘客进管理端 → 403 无权限页（F1/A8）', /403|无权限|没有访问权限/.test(t) && /返回|切换账号/.test(t), t.slice(0, 110).replace(/\n/g, ' / '))
await shot('06-403')

chk('CS-08g', '全程 0 JS 运行时/请求错误', errs.length === 0, `${errs.length} 条${errs.length ? '\n' + errs.slice(0, 5).join('\n') : ''}`)

const pass = ROWS.filter(r => r.pass).length
console.log(`\n=== CS-08 冷启动库真页面：${pass}/${ROWS.length} 通过，JS 错误 ${errs.length} 条 ===`)
fs.writeFileSync('/home/mengzhouyi/HighSpeedRailTicketingSystem/test-artifacts/v6/CS-08-cold-ui.txt',
  ROWS.map(r => `${r.pass ? 'PASS' : 'FAIL'} [${r.id}] ${r.name}\n    ${r.detail}`).join('\n\n') +
  `\n\n=== ${pass}/${ROWS.length} ｜ JS错误 ${errs.length} ===\n` + (errs.join('\n') || ''))
await ctx.close()

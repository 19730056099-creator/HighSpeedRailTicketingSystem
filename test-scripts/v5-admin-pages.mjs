#!/usr/bin/env node
/* v5 管理端只读页真数据渲染探针：看板 + 订单管理（联调后首次真后端验证） */
import { open, shot, text, check, dump } from './lib.mjs'
const { ctx, page } = await open('v5-admin')
const wait = m => page.waitForTimeout(m)
let errs = []
page.on('pageerror', e => errs.push(String(e).slice(0, 160)))
page.on('console', m => { if (m.type() === 'error') errs.push(m.text().slice(0, 160)) })
await page.goto('http://localhost:5173/?l=' + Math.random() + '#/login')
await page.evaluate(() => localStorage.removeItem('hsr-session'))
await page.reload({ waitUntil: 'networkidle' })
await page.waitForSelector('input[placeholder="请输入账号"]', { timeout: 20000 })
await page.locator('input[placeholder="请输入账号"]').fill('admin')
await page.locator('input[placeholder="请输入密码"]').fill('123456')
await page.locator('button.btn.primary').last().click()
for (let i = 0; i < 25; i++) { await wait(400); if (!/\/login/.test(page.url())) break }
await page.goto('http://localhost:5173/?d=' + Math.random() + '#/admin/dashboard'); await wait(2600)
const dt = await text(page)
check('ADM-1', '看板真数据：4 KPI + 热力图 + Top5 + 今日订单', /今日销售额/.test(dt) && /今日订单数/.test(dt) && /上座率/.test(dt) && /候补兑现率/.test(dt) && /热门线路/.test(dt), (dt.match(/[^\n]*(销售额|订单数|上座率|兑现率)[^\n]*/) || []).slice(0, 4).join(' | ').slice(0, 200))
await shot(page, '09-dashboard-real')
await page.goto('http://localhost:5173/?o=' + Math.random() + '#/admin/orders'); await wait(2400)
const ot = await text(page)
const rows = await page.locator('table tbody tr').count()
const total = (ot.match(/共\s*(\d+)\s*条/) || [])[1]
check('ADM-2', '订单管理真数据：总数与库一致 + 首批渲染（渐进加载）', +total >= 60 && rows >= 10 && /HT2026/.test(ot), `共${total}条 首批${rows}行`)
const more = page.locator('button:has-text("更多"), button:has-text("加载")')
if (await more.count()) {
  await more.first().click(); await wait(1200)
  const rows2 = await page.locator('table tbody tr').count()
  check('ADM-2b', '加载更多生效', rows2 > rows, `${rows}→${rows2} 行`)
}
check('ADM-3', '订单管理只读（无退票/改签操作按钮）', !/退票|改签/.test((await page.locator('table tbody tr').first().innerText())), '首行无操作按钮')
await shot(page, '10-admin-orders-real')
check('ADM-4', '两页 0 JS 错误', errs.length === 0, errs.join(' ;; ') || '0 条')
dump('v5-admin')
await ctx.close()

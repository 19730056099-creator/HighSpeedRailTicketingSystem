/* INT-01 浏览器级验证：node scripts/ui-check.mjs（需 dev server 5173 + 后端 8080 已启动）
   真实 UI 走真后端全链路：登录→查票→选座下单→支付→退票→Q1 已发车入口→改签→候补→管理端占用表/看板。
   截图与结论输出到 test-artifacts/int-ui/；跑完输出 CLEANUP 清单供 SQL 清理。 */
import { createRequire } from 'node:module'
import fs from 'node:fs'
import path from 'node:path'
const require = createRequire(import.meta.url)
const { chromium } = require('/home/mengzhouyi/node_modules/playwright/index.js')

const ROOT = path.resolve(new URL('.', import.meta.url).pathname, '../..')
const OUT = path.join(ROOT, 'test-artifacts', 'int-ui')
fs.mkdirSync(OUT, { recursive: true })
const plus = d => new Date(Date.now() + d * 86400000 - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10)
const today = plus(0), yesterday = plus(-1)
const errs = []
const created = []
let pass = 0, fail = 0
const check = (id, title, cond, actual = '') => {
  console.log(`${cond ? '✓' : '✗'} [${id}] ${title}${actual ? '\n    实际：' + actual : ''}`)
  cond ? pass++ : fail++
}

const ctx = await chromium.launchPersistentContext(path.join(ROOT, 'frontend', 'scripts', '.ui-profile'), { viewport: { width: 1440, height: 900 }, headless: true })
const page = ctx.pages()[0] || await ctx.newPage()
page.on('pageerror', e => errs.push(String(e).slice(0, 160)))
page.on('console', m => { if (m.type() === 'error') errs.push('CONSOLE: ' + m.text().slice(0, 160)) })
const wait = ms => page.waitForTimeout(ms)
const shot = name => page.screenshot({ path: path.join(OUT, name + '.png'), fullPage: true })
const T = () => page.evaluate(() => document.body.innerText)
const go = async hash => { await page.goto('http://localhost:5173/?r=' + Math.random() + '#' + hash, { waitUntil: 'networkidle' }); await wait(1200) }
async function loginAs(u) {
  await go('/login')
  await page.evaluate(() => localStorage.removeItem('hsr-session'))
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForSelector('input[placeholder="请输入账号"]', { timeout: 15000 })
  await page.locator('input[placeholder="请输入账号"]').fill(u)
  await page.locator('input[placeholder="请输入密码"]').fill('123456')
  await page.locator('button.btn.primary').last().click()
  for (let i = 0; i < 20; i++) { await wait(400); if (!/\/login/.test(page.url())) break }
}
/* 查票→选座→下单→支付，返回订单号 */
async function bookAndPay(train, date, a, b) {
  await go(`/confirm?train=${train}&date=${date}&a=${a}&b=${b}`)
  await page.waitForSelector('.seat', { timeout: 15000 })
  const s = (await page.locator('.seat:not(.off)').allInnerTexts())[0]
  await page.locator('.seat').filter({ hasText: new RegExp('^' + s + '$') }).first().click(); await wait(300)
  await page.locator('label.check:has-text("我已阅读") input').check(); await wait(300)
  await page.locator('button.btn.primary').last().click(); await wait(2500)
  const id = (page.url().match(/\/pay\/(.+)$/) || [])[1]
  if (!id) throw new Error('下单失败：' + (await T()).slice(0, 120))
  created.push(id)
  await page.locator('button.btn.primary').last().click(); await wait(2500) // 确认支付
  return { id, seat: s }
}

/* 1. 乘客登录 + 查票（per-item 站序渲染） */
await loginAs('passenger')
await go('/search')
await page.locator('select').nth(0).selectOption({ label: '北京' })
await page.locator('select').nth(1).selectOption({ label: '上海' })
await page.locator('input[type=date]').first().fill(plus(2))
await page.locator('button:has-text("查询")').click(); await wait(1800)
const rows = await page.locator('table tbody tr').allInnerTexts()
check('UI-SEARCH', '查票列表渲染（真后端）', rows.length >= 3 && /G1/.test(rows[0]) && /5小时28分/.test(rows[0]), rows.map(r => r.replace(/\n/g, ' ').slice(0, 60)).join(' || ').slice(0, 200))
await shot('01-search')

/* 2. 下单→支付→订单高亮 */
const b1 = await bookAndPay('G1', plus(2), 0, 1)
await go('/orders?highlight=' + b1.id)
const t1 = await T()
check('UI-BOOK-PAY', '下单支付成功，订单列表可见已支付', /已支付/.test(t1) && t1.includes(b1.id), b1.id)
await shot('02-orders-paid')

/* 3. 退票弹窗（分档明示）→ 确认 */
await page.locator(`tr:has-text("${b1.id}") button:has-text("退票")`).click(); await wait(1500)
const modalTxt = await page.locator('.modal').innerText()
check('UI-REFUND-MODAL', '退票弹窗含命中规则/手续费/实退', /命中规则/.test(modalTxt) && /手续费/.test(modalTxt) && /实退金额/.test(modalTxt), modalTxt.replace(/\n/g, ' ').slice(0, 120))
await shot('03-refund-modal')
await page.locator('.modal button:has-text("确认退票")').click(); await wait(2500)
check('UI-REFUND', '退票成功横幅', /退票成功/.test(await T()))

/* 4. Q1：已发车订单无退票入口（兼容巡检已转已乘车的竞态） */
const bY = await bookAndPay('G1', yesterday, 0, 1)
await go('/orders')
const rowY = await page.locator(`tr:has-text("${bY.id}")`).innerText()
const refundBtns = await page.locator(`tr:has-text("${bY.id}") button:has-text("退票")`).count()
check('UI-Q1', '已发车订单无退票按钮（显示已发车不可退或已乘车）', refundBtns === 0 && (/已发车，不可退票/.test(rowY) || /已乘车/.test(rowY)), rowY.replace(/\n/g, ' ').slice(0, 100))
await shot('04-departed-no-refund')

/* 5. 改签：候选→重新选座→确认弹窗→成功 */
const b2 = await bookAndPay('G9', plus(2), 0, 3)
await go('/rebook/' + b2.id)
const altCount = await page.locator('button:has-text("改签此车次")').count()
check('UI-REBOOK-LIST', '改签候选列出（覆盖过滤后仍有车）', altCount >= 1, '候选=' + altCount)
await page.locator('button:has-text("改签此车次")').first().click(); await wait(2000)
const s2 = (await page.locator('.seat:not(.off)').allInnerTexts())[0]
await page.locator('.seat').filter({ hasText: new RegExp('^' + s2 + '$') }).first().click(); await wait(300)
await page.locator('label.check:has-text("我已阅读") input').check(); await wait(300)
await page.locator('button:has-text("提交改签")').click(); await wait(1500)
await page.locator('.modal button.btn.primary').last().click(); await wait(2500)
check('UI-REBOOK', '改签成功回订单列表', /改签成功/.test(await T()))
await shot('05-rebook-done')

/* 6. 候补：登记→排队中→取消→已作废（停留页面状态及时更新） */
await go('/waitlist')
await page.locator('select').nth(0).selectOption({ label: '北京' })
await page.locator('select').nth(1).selectOption({ label: '济南' })
await page.locator('button:has-text("登记候补")').first().click(); await wait(2000)
const wlTxt = await T()
check('UI-WAITLIST', '候补登记成功显示排队中', /排队中/.test(wlTxt))
await page.locator('table tbody tr').first().locator('button:has-text("取消")').click(); await wait(2000)
check('UI-WAITLIST-CANCEL', '取消后已作废', /已作废/.test(await T()))
await shot('06-waitlist')

/* 7. 管理端：占用表（分段复用证据 + 已改签图例）→ 看板 */
/* 种子占用按部署日写入，动态探测（公开座位图接口） */
let seedDate = today
for (const d of [0, -1, -2, -3]) {
  const dStr = plus(d)
  const sm = await (await fetch(`http://localhost:8080/api/trains/G1/seats?date=${dStr}&cls=二等座&a=0&b=2`)).json()
  if (!sm.seats.find(x => x.code === '05A').free) { seedDate = dStr; break }
}
await loginAs('admin')
await go('/admin/seats')
await page.locator('select').nth(0).selectOption({ label: 'G1' })
await page.locator('input[type=date]').first().fill(seedDate)
await page.locator('button:has-text("查询")').click(); await wait(2000)
const occTxt = await T()
const row05A = await page.locator('tr:has-text("3车05A")').first().innerText().catch(() => '')
check('UI-OCC', '占用表 05A 三段分卖 + 图例含已改签', /张\*/.test(row05A) && /李\*/.test(row05A) && /王\*/.test(row05A) && /已退\/已取消\/已改签/.test(occTxt), row05A.replace(/\n/g, ' ').slice(0, 120))
await shot('07-admin-occ')
await go('/admin/dashboard')
const dashTxt = await T()
check('UI-DASH', '看板 4 KPI + 热力图 + Top5', /今日销售额/.test(dashTxt) && /候补兑现率/.test(dashTxt) && /热门线路/.test(dashTxt))
await shot('08-admin-dashboard')

/* 8. 管理员订单详情抽屉（INT-01 补齐的只读路径） */
await go('/admin/orders')
await page.locator('table tbody tr').first().locator('button:has-text("详情")').click(); await wait(1800)
const drawerTxt = await page.locator('.drawer').innerText().catch(() => '')
check('UI-ADMIN-DETAIL', '管理员可打开他人订单详情（只读）', /行程信息/.test(drawerTxt) && /操作记录/.test(drawerTxt) && !/申请退票/.test(drawerTxt), drawerTxt.replace(/\n/g, ' ').slice(0, 80))
await shot('09-admin-order-detail')

check('UI-JS', '全程无 JS 运行时错误', errs.length === 0, errs.slice(0, 3).join(' ;; ') || '0 条')
console.log(`\n--- 汇总：${pass}/${pass + fail} 通过 ---`)
console.log('CLEANUP=' + JSON.stringify({ orders: created }))
fs.writeFileSync(path.join(OUT, 'summary.txt'), `pass=${pass} fail=${fail}\nerrs=${errs.join('\n')}\nCLEANUP=${JSON.stringify({ orders: created })}\n`)
await ctx.close()
process.exit(fail ? 1 : 0)

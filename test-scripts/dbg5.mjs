/* 定点：退票弹窗文本结构 + 改签按钮序列 */
import { open, shot, text, BASE } from './lib.mjs'
const { ctx, page } = await open('dbg5')
const wait = m => page.waitForTimeout(m)
const today = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10)

await page.goto(BASE + '/login', { waitUntil: 'networkidle' })
await page.evaluate(() => localStorage.removeItem('hsr-session'))
await page.reload({ waitUntil: 'networkidle' })
await page.locator('input[placeholder="请输入账号"]').fill('passenger')
await page.locator('input[placeholder="请输入密码"]').fill('123456')
await page.locator('button.btn.primary').last().click(); await wait(2000)

/* 造一笔「未来日期」的已支付订单，保证距开车时间落在可核对的档位里 */
const future = new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10)
await page.goto(BASE + '/search', { waitUntil: 'networkidle' }); await wait(500)
await page.locator('select').nth(0).selectOption({ label: '北京' })
await page.locator('select').nth(1).selectOption({ label: '上海' })
await page.locator('input[type=date]').first().fill(future)
await page.locator('button:has-text("查询")').click(); await wait(2200)
await page.locator('table tbody tr').filter({ hasText: 'G1' }).first().locator('button:has-text("选座购票")').click()
await wait(2000)
const s = (await page.locator('.seat:not(.off)').allInnerTexts())[0]
await page.locator('.seat').filter({ hasText: new RegExp('^' + s + '$') }).first().click(); await wait(300)
await page.locator('label.check:has-text("我已阅读") input').check(); await wait(300)
await page.locator('button.btn.primary').last().click(); await wait(2800)
const oid = (page.url().match(/\/pay\/(.+)$/) || [])[1]
await page.locator('button.btn.primary').last().click(); await wait(2600)
console.log('已支付订单', oid, page.url())

/* 打开退票弹窗，只看弹窗内文本 */
await page.goto(BASE + '/orders', { waitUntil: 'networkidle' }); await wait(1800)
await page.locator('tr').filter({ hasText: oid }).first().locator('button:has-text("退票")').click()
await wait(1600)
const modal = page.locator('.modal, [class*=modal]').filter({ hasText: '退票' }).first()
console.log('=== 弹窗内文本 ===')
console.log(await modal.innerText())
await shot(page, 'dbg-refund-modal')
await page.locator('button:has-text("确认退票")').click(); await wait(2400)

/* 改签：再来一笔 */
await page.goto(BASE + '/search', { waitUntil: 'networkidle' }); await wait(500)
await page.locator('input[type=date]').first().fill(future)
await page.locator('button:has-text("查询")').click(); await wait(2000)
await page.locator('table tbody tr').filter({ hasText: 'G9' }).first().locator('button:has-text("选座购票")').click()
await wait(2000)
const s2 = (await page.locator('.seat:not(.off)').allInnerTexts())[0]
await page.locator('.seat').filter({ hasText: new RegExp('^' + s2 + '$') }).first().click(); await wait(300)
await page.locator('label.check:has-text("我已阅读") input').check(); await wait(300)
await page.locator('button.btn.primary').last().click(); await wait(2800)
const oid2 = (page.url().match(/\/pay\/(.+)$/) || [])[1]
await page.locator('button.btn.primary').last().click(); await wait(2600)
await page.goto(`${BASE}/rebook/${oid2}`, { waitUntil: 'networkidle' }); await wait(2000)
console.log('改签页按钮：', await page.locator('button').allInnerTexts())
await page.locator('button:has-text("改签此车次")').first().click(); await wait(2200)
console.log('进入选座 URL：', page.url())
console.log('选座页按钮：', await page.locator('button.btn.primary').allInnerTexts())
const s3 = (await page.locator('.seat:not(.off)').allInnerTexts())[0]
await page.locator('.seat').filter({ hasText: new RegExp('^' + s3 + '$') }).first().click().catch(() => {}); await wait(400)
await page.locator('button:has-text("提交改签")').click(); await wait(1500)
console.log('=== 改签确认弹窗 ===')
console.log(await page.locator('.modal').first().innerText().catch(() => 'no modal'))
await shot(page, 'dbg-rebook-modal')
await page.locator('.modal button.btn.primary, button:has-text("确认改签")').last().click(); await wait(2600)
console.log('改签后 URL:', page.url())
console.log('改签后文本片段:', (await text(page)).replace(/\n+/g, ' | ').slice(0, 500))
await ctx.close()

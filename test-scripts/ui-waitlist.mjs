/* F7 候补专项：登记 → 位次 → 退票自动兑现 → 去支付 → 取消 → 超时作废 */
import { open, shot, text, BASE, check, dump } from './lib.mjs'
const { ctx, page } = await open('ui-waitlist')
const wait = m => page.waitForTimeout(m)
const T = async () => text(page)
const plus = d => new Date(Date.now() + d * 86400000 - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10)

await page.goto(BASE + '/login', { waitUntil: 'networkidle' })
await page.evaluate(() => localStorage.removeItem('hsr-session'))
await page.reload({ waitUntil: 'networkidle' })
await page.locator('input[placeholder="请输入账号"]').fill('passenger')
await page.locator('input[placeholder="请输入密码"]').fill('123456')
await page.locator('button.btn.primary').last().click(); await wait(2000)

await page.goto(BASE + '/waitlist', { waitUntil: 'networkidle' }); await wait(2000)
const DL = plus(6)
await page.locator('select').nth(0).selectOption({ label: '北京' })
await page.locator('select').nth(1).selectOption({ label: '上海' })
await page.locator('select').nth(2).selectOption({ label: '二等座' }).catch(() => {})
await page.locator('input[type=date]').last().fill(DL)          // 截止时间
const inp = await page.locator('input[type=date]').evaluateAll(es => es.map(e => e.value))
await page.locator('button:has-text("登记候补")').first().click(); await wait(2500)
let t = await T()
const rows = await page.locator('table tbody tr').allInnerTexts()
console.log('候补列表行：\n  ' + rows.map(r => r.replace(/\n/g, ' ')).join('\n  '))
const mine = rows.find(r => /排队中/.test(r) && new RegExp(DL).test(r))
check('G3-6a', '登记候补成功，列表出现「排队中」并带位次', !!mine && /第\s*\d+|\d+\s*位|pos/i.test(mine + t), (mine || '').replace(/\n/g, ' ').slice(0, 120))
await shot(page, 'w1-registered')

/* 兑现（演示开关走的是真实 refundOrder 链路） */
await page.locator('button:has-text("演示开关（开发模式）")').click().catch(() => {})
await wait(800)
await page.locator('button:has-text("模拟有人退票 → 候补兑现")').click(); await wait(3000)
await page.goto(BASE + '/waitlist', { waitUntil: 'networkidle' }); await wait(2000)
const rows2 = await page.locator('table tbody tr').allInnerTexts()
const done = rows2.find(r => /已兑现/.test(r) && new RegExp(DL).test(r))
check('G3-6b', '⭐有人退票 → 队首候补自动兑现，并生成待支付订单号', !!done && /HT\d+/.test(done), (done || rows2.join(' ;; ')).replace(/\n/g, ' ').slice(0, 160))
await shot(page, 'w2-fulfilled')
/* 去支付入口 */
const goPay = page.locator('tr').filter({ hasText: DL }).locator('button:has-text("去支付")').first()
if (await goPay.count()) { await goPay.click(); await wait(2000) }
check('G3-6c', '已兑现候补「去支付」进入支付页（30 分钟窗口）', /#\/pay\//.test(page.url()), page.url())
const pt = (await T()).match(/剩余时间\s*\d{2}:\d{2}/)
check('G3-6d', '兑现订单同样是 30 分钟支付窗口', !!pt, pt ? pt[0] : '未见倒计时')
await page.goBack(); await wait(1200)

/* 取消候补 */
await page.goto(BASE + '/waitlist', { waitUntil: 'networkidle' }); await wait(1800)
const cancelBtn = page.locator('button:has-text("取消")').first()
if (await cancelBtn.count()) {
  await cancelBtn.click(); await wait(1200)
  await page.locator('.modal button:has-text("确认")').first().click().catch(() => {})
  await wait(2000)
  const rows3 = await page.locator('table tbody tr').allInnerTexts()
  check('G3-6e', '取消候补 → 状态变「已作废」', rows3.some(r => /已作废/.test(r)), rows3.map(r => r.replace(/\n/g, ' ').slice(0, 60)).join(' ;; ').slice(0, 220))
} else check('G3-6e', '取消候补按钮存在', false, '未找到取消按钮')

/* 超时作废：把截止时间改到过去，等全局巡检 */
await page.evaluate(() => {
  const K = 'hsr-demo-db-v1'; const db = JSON.parse(localStorage.getItem(K))
  const w = db.wl.find(x => x.status === '排队中'); if (w) { w.deadline = Date.now() - 5000; localStorage.setItem(K, JSON.stringify(db)) }
})
await page.reload({ waitUntil: 'networkidle' }); await wait(4000)
const db1 = await page.evaluate(() => { const K = 'hsr-demo-db-v1'; const db = JSON.parse(localStorage.getItem(K)); return db.wl.map(w => ({ id: w.id, st: w.status, dl: w.deadline })) })
check('G3-6f', '候补到截止时间自动作废（巡检，不需用户点）', db1.some(w => w.st === '已作废' && w.dl < Date.now()), JSON.stringify(db1.slice(0, 5)))
await shot(page, 'w3-expired')
dump('ui-waitlist')
await ctx.close()

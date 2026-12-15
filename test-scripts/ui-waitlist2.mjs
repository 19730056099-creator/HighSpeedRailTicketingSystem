/* F7 候补专项 v2：登记（含位次）→ 取消 → 超时作废 → 退票自动兑现 → 去支付 */
import { open, shot, text, BASE, check, dump } from './lib.mjs'
const { ctx, page } = await open('ui-waitlist2')
const wait = m => page.waitForTimeout(m)
const T = async () => text(page)
const plus = d => new Date(Date.now() + d * 86400000 - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10)

await page.goto(BASE + '/login', { waitUntil: 'networkidle' })
await page.evaluate(() => { localStorage.removeItem('hsr-session') })
await page.reload({ waitUntil: 'networkidle' })
await page.locator('input[placeholder="请输入账号"]').fill('passenger')
await page.locator('input[placeholder="请输入密码"]').fill('123456')
await page.locator('button.btn.primary').last().click(); await wait(2000)

const wlRows = async () => (await page.locator('table tbody tr').allInnerTexts()).map(r => r.replace(/\s*\t\s*/g, ' | ').replace(/\n/g, ' '))
async function register(travelDate, deadlineDate) {
  await page.goto(BASE + '/waitlist', { waitUntil: 'networkidle' }); await wait(1800)
  await page.locator('select').nth(0).selectOption({ label: '北京' })
  await page.locator('select').nth(1).selectOption({ label: '上海' })
  await page.locator('select').nth(2).selectOption({ label: '一等座' })
  const di = page.locator('input[type=date]')
  await di.nth(0).fill(travelDate)
  await di.nth(1).fill(deadlineDate)
  await page.locator('button:has-text("登记候补")').first().click(); await wait(2200)
}

/* 1) 登记两条同区间候补，看位次是否按登记顺序排 */
await register(plus(4), plus(9))
let rows = await wlRows()
const A = rows.find(r => /排队中/.test(r) && new RegExp(plus(4)).test(r))
check('W-1', '登记候补成功：状态「排队中」+ 显示当前位次', !!A && /第\s*\d+\s*位/.test(A), (A || rows[0] || '').slice(0, 140))
await register(plus(4), plus(9))
rows = await wlRows()
const pend = rows.filter(r => /排队中/.test(r) && new RegExp(plus(4)).test(r))
const posOf = s => +((s.match(/第\s*(\d+)\s*位/) || [])[1] || NaN)
check('W-2', '⭐按登记顺序排队：两条同区间候补位次递增（1 → 2）', pend.length >= 2 && posOf(pend[pend.length - 1]) < posOf(pend[0]), pend.map(r => r.match(/HB\d+/)?.[0] + '→第' + posOf(r) + '位').join(' ，'))
await shot(page, 'w-1-two-queued')

/* 2) 取消最后一条 */
const lastId = (pend[pend.length - 1].match(/HB\d+/) || [])[0]
await page.locator('tr').filter({ hasText: lastId }).locator('button:has-text("取消")').click(); await wait(1200)
await page.locator('.modal button').filter({ hasText: /确认|取消候补/ }).last().click().catch(() => {})
await wait(2200)
rows = await wlRows()
const canceled = rows.find(r => r.includes(lastId))
check('W-3', '取消候补 → 状态「已作废」', /已作废/.test(canceled || ''), (canceled || '').slice(0, 140))

/* 3) 超时作废：把剩余排队中的截止时间改到过去，等前端 2 秒巡检 + 后端语义一致 */
await page.evaluate(() => {
  const K = 'hsr-demo-db-v1'; const db = JSON.parse(localStorage.getItem(K))
  const w = db.wl.filter(x => x.status === '排队中').sort((a, b) => a.created - b.created)[0]
  if (w) { w.__t = w.id; w.deadline = Date.now() - 5000; localStorage.setItem(K, JSON.stringify(db)) }
  return w && w.id
}).then(id => console.log('  已把候补', id, '的截止时间改到过去'))
await page.reload({ waitUntil: 'networkidle' }); await wait(4500)
const stAfter = await page.evaluate(() => JSON.parse(localStorage.getItem('hsr-demo-db-v1')).wl.filter(w => w.__t).map(w => ({ id: w.id, st: w.status })))
check('W-4', '⭐候补到截止时间自动「已作废」（系统巡检，不需用户操作）', /已作废/.test(JSON.stringify(stAfter)), JSON.stringify(stAfter))
rows = await wlRows()
check('W-4b', '作废在界面上可见', /已作废/.test(rows.join('\n')), (rows.find(r => /已作废/.test(r)) || '').slice(0, 120))

/* 4) 兑现：还剩一条排队中 → 触发有人退票 */
rows = await wlRows()
const stillQ = rows.filter(r => /排队中/.test(r))
console.log('  仍在排队的候补：', stillQ.map(r => (r.match(/HB\d+/) || [])[0]).join(','))
await page.locator('button:has-text("演示开关（开发模式）")').click().catch(() => {})
await wait(800)
await page.locator('button:has-text("模拟有人退票 → 候补兑现")').click(); await wait(3200)
rows = await wlRows()
const ful = rows.find(r => /已兑现/.test(r) && new RegExp(plus(4)).test(r))
check('W-5', '⭐有人退票 → 队首候补自动兑现，行内带出待支付订单号', !!ful && /HT\d+/.test(ful), (ful || rows[0] || '').slice(0, 170))
await shot(page, 'w-2-fulfilled')
/* 兑现生成的订单可支付 */
if (ful) {
  const id = (ful.match(/HB\d+/) || [])[0]
  await page.locator('tr').filter({ hasText: id }).locator('button:has-text("去支付")').click(); await wait(2200)
  check('W-6', '「去支付」进入支付页且带 30 分钟倒计时', /#\/pay\//.test(page.url()) && /剩余时间\s*\d{2}:\d{2}/.test(await T()), page.url())
}
/* 5) 无票时的候补出口（P2 已售完 → 登记候补） */
await page.goto(BASE + '/search', { waitUntil: 'networkidle' }); await wait(1800)
const soldOutBtn = await page.locator('button:has-text("登记候补")').count()
console.log('  查票页「登记候补」按钮数（有票时为 0，属正常）=', soldOutBtn)
dump('ui-waitlist2')
await ctx.close()

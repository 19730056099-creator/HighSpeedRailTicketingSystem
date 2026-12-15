/* 定点取证：候补过截止时间后，界面状态多久才更新 / 会不会长期停留在「排队中」 */
import { open, shot, text, BASE, check, dump } from './lib.mjs'
const { ctx, page } = await open('dbg7')
const wait = m => page.waitForTimeout(m)
const T = async () => text(page)

await page.goto(BASE + '/login', { waitUntil: 'networkidle' })
await page.evaluate(() => localStorage.removeItem('hsr-session'))
await page.reload({ waitUntil: 'networkidle' })
await page.locator('input[placeholder="请输入账号"]').fill('passenger')
await page.locator('input[placeholder="请输入密码"]').fill('123456')
await page.locator('button.btn.primary').last().click(); await wait(2000)

/* 登记一条正常候补 */
await page.goto(BASE + '/waitlist', { waitUntil: 'networkidle' }); await wait(1800)
await page.locator('select').nth(0).selectOption({ label: '北京' })
await page.locator('select').nth(1).selectOption({ label: '上海' })
await page.locator('select').nth(2).selectOption({ label: '商务座' })
await page.locator('button:has-text("登记候补")').first().click(); await wait(2200)
const rec = await page.evaluate(() => {
  const db = JSON.parse(localStorage.getItem('hsr-demo-db-v1'))
  const w = db.wl.filter(x => x.status === '排队中').sort((a, b) => b.created - a.created)[0]
  if (!w) return null
  w.deadline = Date.now() - 60000            // 模拟「已过截止时间」
  db.__target = w.id
  localStorage.setItem('hsr-demo-db-v1', JSON.stringify(db))
  return { id: w.id, dl: new Date(w.deadline).toLocaleString() }
})
console.log('已把候补', rec.id, '的截止时间改到过去：', rec.dl)

async function rowState() {
  const rows = (await page.locator('table tbody tr').allInnerTexts()).map(r => r.replace(/\s*\t\s*/g, ' | ').replace(/\n/g, ' '))
  const r = rows.find(x => x.includes(rec.id)) || '(行未找到)'
  const st = await page.evaluate(id => { const db = JSON.parse(localStorage.getItem('hsr-demo-db-v1')); const w = db.wl.find(x => x.id === id); return w && w.status }, rec.id)
  return { ui: r.slice(0, 110), store: st }
}
const t0 = await rowState(); console.log('立刻（改数据后，未刷新）:', t0)
await page.reload({ waitUntil: 'networkidle' })
let at10 = null
for (const ms of [1200, 3000, 6000, 10000]) {
  await wait(ms === 1200 ? 1200 : ms - 1200)
  const s = await rowState()
  at10 = s
  console.log(`刷新后 ~${ms}ms：界面「${(/排队中|已兑现|已作废/.exec(s.ui) || [])[0]}」 数据层=${s.store}   行=${s.ui}`)
}
await shot(page, 'dbg-waitlist-stale')
/* 再手动重新进入页面（模拟用户点别的页再回来） */
await page.goto(BASE + '/search', { waitUntil: 'networkidle' }); await wait(800)
await page.goto(BASE + '/waitlist', { waitUntil: 'networkidle' }); await wait(2000)
const s2 = await rowState(); console.log('重新进入候补页：', s2)
check('W-STALE', '过截止时间的候补，页面停留 10 秒内自动变「已作废」（2 秒兜底巡检应生效）',
  /已作废/.test(at10.ui), `停留 10s 后界面=${(/排队中|已兑现|已作废/.exec(at10.ui) || [])[0]}，数据层=${at10.store}；重新进入页面后界面=${(/排队中|已兑现|已作废/.exec(s2.ui) || [])[0]}`)
dump('dbg7')
await ctx.close()

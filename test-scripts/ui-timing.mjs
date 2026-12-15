/* 骨架屏时序（>300ms 才出现）+ 倒计时颜色分级（>5min 灰 / ≤5min 琥珀 / ≤1min 红） */
import { open, shot, text, BASE, check, dump, loginAs } from './lib.mjs'
const { ctx, page } = await open('ui-timing')
const wait = m => page.waitForTimeout(m)
const T = async () => text(page)

await loginAs(page, 'passenger', '123456'); await wait(1500)

/* --- 骨架屏 --- */
await page.goto('http://localhost:5173/?d=' + Math.random() + '#/search'); await wait(2000)
await page.locator('button:has-text("演示开关（开发模式）")').click(); await wait(700)
await page.locator('button:text-is("加载中（骨架屏）")').click(); await wait(300)
await page.locator('button:has-text("查询")').click()
await wait(150)
const at150 = await page.locator('.sk-row, .sk').count()
await wait(600)
const at750 = await page.locator('.sk-row, .sk').count()
check('G4-1c', '骨架屏时序：请求刚开始不闪屏，>300ms 后出现骨架屏（.sk-row）', at150 === 0 && at750 > 0,
  `150ms=${at150} 个，750ms=${at750} 个（design-spec §7.8：超过 300ms 才出现）`)
await shot(page, 't1-skeleton')
await page.locator('button:has-text("演示开关（开发模式）")').click().catch(() => {})
await wait(500)
await page.locator('button:text-is("恢复正常")').click().catch(() => {})
await wait(2000)

/* --- 倒计时颜色分级 --- */
const today = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10)
async function newOrder(minsLeft) {
  await page.goto('http://localhost:5173/?n=' + Math.random() + '#/search'); await wait(2000)
  await page.goto(BASE + '/confirm?train=G1&date=' + today + '&a=0&b=2'); await wait(2200)
  const s = (await page.locator('.seat:not(.off)').allInnerTexts())[0]
  await page.locator('.seat').filter({ hasText: new RegExp('^' + s + '$') }).first().click(); await wait(400)
  await page.locator('label.check:has-text("我已阅读") input').check(); await wait(400)
  await page.locator('button.btn.primary').last().click(); await wait(2800)
  const id = (page.url().match(/\/pay\/(.+)$/) || [])[1]
  if (minsLeft != null) {
    await page.evaluate(([oid, mm]) => {
      const K = 'hsr-demo-db-v1'; const db = JSON.parse(localStorage.getItem(K))
      const o = db.orders.find(x => x.id === oid); if (o) { o.expireAt = Date.now() + mm * 60000; localStorage.setItem(K, JSON.stringify(db)) }
    }, [id, minsLeft])
    await page.reload({ waitUntil: 'networkidle' }); await wait(1500)
  }
  return id
}
const colorOf = async () => page.evaluate(() => {
  const e = document.querySelector('span.cd')
  return e ? { cls: e.className, color: getComputedStyle(e).color, txt: e.textContent.trim() } : null
})
let r = []
for (const [mm, tag] of [[20, '>5 分钟'], [4, '≤5 分钟'], [0.5, '≤1 分钟']]) {
  const id = await newOrder(mm)
  const c = await colorOf()
  r.push({ tag, txt: c?.txt, color: c?.color, cls: c?.cls })
  console.log(`  ${tag}（剩余 ${mm} 分钟）→`, c)
  await shot(page, 't2-cd-' + tag.replace(/\s/g, ''))
}
const colors = r.map(x => x.color)
check('G4-8a', '倒计时三档颜色各不相同（>5min 灰黑 / ≤5min 琥珀 / ≤1min 红）',
  new Set(colors.filter(Boolean)).size === 3,
  r.map(x => `${x.tag}:${x.color}`).join(' → '))

dump('ui-timing')
await ctx.close()

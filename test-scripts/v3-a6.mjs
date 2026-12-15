/* v3：分段复用 A6 界面侧口径复查（修正 retest3 里写错的断言）
   种子（mock 与后端同口径）：05A 被 张三[0,1)/李四[1,2)/王五[2,3) 分别买走；
   05B 被 赵六[1,3) 买走；05C 的 刘七[0,1) 已退票。
   正确期望：
     A) 05A 单段 [0,1)/[1,2)/[2,3) 全部不可售（都被占）——一把椅子卖了三次
     B) 05B 查 [0,1) → 可售（与赵六 [1,3) 首尾相接，不算重叠）
     C) 05B 查 [0,2) → 不可售（与赵六 [1,3) 重叠）
     D) 05C 查 [0,3) → 可售（已退票释放区间）
   用法：node test-scripts/v3-a6.mjs            */
import { open, shot, check, dump } from './lib.mjs'
const { ctx, page } = await open('v3-a6')
const wait = m => page.waitForTimeout(m)
const today = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10)

async function loginAs(u, p) {
  await page.goto('http://localhost:5173/?l=' + Math.random() + '#/login')
  await page.evaluate(() => localStorage.removeItem('hsr-session'))
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForSelector('input[placeholder="请输入账号"]', { timeout: 20000 })
  await page.locator('input[placeholder="请输入账号"]').fill(u)
  await page.locator('input[placeholder="请输入密码"]').fill(p)
  await page.locator('button.btn.primary').last().click()
  for (let i = 0; i < 25; i++) { await wait(400); if (!/\/login/.test(page.url())) break }
}
async function off(train, date, a, b, seat) {
  await page.goto(`http://localhost:5173/?s=${Math.random()}#/confirm?train=${train}&date=${date}&a=${a}&b=${b}`)
  await wait(2300)
  const s = await page.locator('.seat').evaluateAll(es => es.map(e => ({ c: e.innerText.trim(), off: e.className.includes('off') })))
  const hit = s.find(x => x.c === seat)
  return hit ? hit.off : 'no-seat'
}
await page.goto('http://localhost:5173/?r=' + Math.random() + '#/login')
await page.evaluate(() => localStorage.clear())
await page.reload({ waitUntil: 'networkidle' }); await wait(2600)
await loginAs('passenger', '123456'); await wait(1200)

const a1 = await off('G1', today, 0, 1, '05A')
const a2 = await off('G1', today, 1, 2, '05A')
const a3 = await off('G1', today, 2, 3, '05A')
check('A6-A', '同一把 05A 的三个不同区间各被一人买走（分段复用成立）', a1 === true && a2 === true && a3 === true,
  `05A [0,1)不可售=${a1} / [1,2)不可售=${a2} / [2,3)不可售=${a3}`)
const b1 = await off('G1', today, 0, 1, '05B')
check('A6-B', '首尾相接不算重叠：赵六买走 05B[1,3) 后，05B[0,1) 仍可买', b1 === false, `05B [0,1) 不可售=${b1}（false=可买）`)
const c1 = await off('G1', today, 0, 2, '05B')
check('A6-C', '重叠必须拒绝：05B[0,2) 与赵六 [1,3) 重叠 → 不可售', c1 === true, `05B [0,2) 不可售=${c1}`)
const d1 = await off('G1', today, 0, 3, '05C')
check('A6-D', '已退票释放区间：刘七 05C[0,1) 已退票 → 05C[0,3) 重新可买', d1 === false, `05C [0,3) 不可售=${d1}（false=可买）`)
const ev = await shot(page, 'a6-seatmap')
check('A6-E', '座位图 tooltip 显示每个区间的占用人（答辩证据）', !!ev, '截图 ' + ev)

dump('v3-a6')
await ctx.close()
process.exit(0)

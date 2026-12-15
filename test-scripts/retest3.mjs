/* 复测定稿：BUG-10（改签页被短途车次打挂）确定性复现 + A6/超时回归（干净库、顺序正确） */
import { open, shot, text, BASE, check, dump } from './lib.mjs'
const { ctx, page } = await open('retest3')
const wait = m => page.waitForTimeout(m)
const T = async () => text(page)
const today = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10)
const plus = d => new Date(Date.now() + d * 86400000 - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10)
let errs = []
page.on('pageerror', e => errs.push(String(e).slice(0, 140)))
async function loginAs(u, p) {
  await page.goto('http://localhost:5173/?l=' + Math.random() + '#/login')
  await page.evaluate(() => localStorage.removeItem('hsr-session'))
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForSelector('input[placeholder="请输入账号"]', { timeout: 20000 })
  await page.locator('input[placeholder="请输入账号"]').fill(u)
  await page.locator('input[placeholder="请输入密码"]').fill(p)
  await page.locator('button.btn.primary').last().click()
  for (let i = 0; i < 25; i++) { await wait(400); if (!/\/login/.test(page.url())) break }
  return page.url()
}
async function reset() {
  await page.goto('http://localhost:5173/?r=' + Math.random() + '#/login')
  await page.evaluate(() => localStorage.clear())
  await page.reload({ waitUntil: 'networkidle' }); await wait(2600)
}
async function seatState(train, date, a, b) {
  await page.goto('http://localhost:5173/?s=' + Math.random() + `#/confirm?train=${train}&date=${date}&a=${a}&b=${b}`); await wait(2200)
  return page.locator('.seat').evaluateAll(es => es.map(e => ({ c: e.innerText.trim(), off: e.className.includes('off') })))
}
async function addShortTrain(no, stops) {
  await loginAs('admin', '123456'); await wait(1500)
  await page.goto('http://localhost:5173/?n=' + Math.random() + '#/admin/trains'); await wait(2000)
  await page.locator('button:has-text("新增车次")').first().click(); await wait(1800)
  await page.locator('input[placeholder="如 G1"]').fill(no)
  for (let i = 0; i < stops.length; i++) await page.locator('input[placeholder="站名"]').nth(i).fill(stops[i][0])
  const tm = page.locator('input[type=time]:not([disabled])')
  const tn = await tm.count()
  const vals = []
  if (tn === 2) vals.push(stops[0][1], stops[1][1])
  else if (tn === 3) vals.push(stops[0][1], stops[1][1], stops[1][1])
  else vals.push(...Array(tn).fill('09:10'))
  for (let i = 0; i < tn; i++) await tm.nth(i).fill(vals[i])
  const nums = page.locator('input[type=number]')
  for (let i = 0; i < await nums.count(); i++) await nums.nth(i).fill(String(90 + i * 10))
  await page.locator('button:has-text("保存新车次")').click(); await wait(2400)
}

/* ============ 1) 干净库回归：A6 三口径 ============ */
await reset()
await loginAs('passenger', '123456'); await wait(1500)
/* 断言修正（v3）：种子里 05A 的 [1,2) 本就卖给李四，不能期望它「可买」。
   首尾相接的可买证据要看在 05B（赵六只买 [1,3)）上看 [0,1)。完整 A6 见 v3-a6.mjs / ui-a6.mjs。*/
const A = (await seatState('G1', today, 0, 1)).find(x => x.c === '05A')
const B = (await seatState('G1', today, 0, 1)).find(x => x.c === '05B')
const C = (await seatState('G1', today, 0, 2)).find(x => x.c === '05B')
const D = (await seatState('G1', today, 0, 3)).find(x => x.c === '05C')
check('REG-A6', '分段复用口径未被修坏（05A[0,1)占 / 05B[0,1)可买=与赵六[1,3)首尾相接 / 05B[0,2)拒 / 已退票 05C 可售）',
  A.off && !B.off && C.off && !D.off, `05A[0,1)off=${A.off} 05B[0,1)off=${B.off} 05B[0,2)off=${C.off} 05C[0,3)off=${D.off}`)

/* ============ 2) BUG-10 确定性复现：加了短途车次后，改签页白屏 ============ */
console.log('\n--- 先造一笔已支付订单（G9，全程）并确认改签页正常 ---')
await page.goto('http://localhost:5173/?b1=' + Math.random() + '#/confirm?train=G9&date=' + plus(4) + '&a=0&b=3'); await wait(2200)
const s1 = (await page.locator('.seat:not(.off)').allInnerTexts())[0]
await page.locator('.seat').filter({ hasText: new RegExp('^' + s1 + '$') }).first().click(); await wait(400)
await page.locator('label.check:has-text("我已阅读") input').check(); await wait(400)
await page.locator('button.btn.primary').last().click(); await wait(3000)
const id1 = (page.url().match(/\/pay\/(.+)$/) || [])[1]
await page.locator('button.btn.primary').last().click(); await wait(2800)
await page.goto('http://localhost:5173/?r1=' + Math.random() + `#/rebook/${id1}`); await wait(2600)
const before = await page.locator('button:has-text("改签此车次")').count()
console.log('  无短途车次时：候选按钮 =', before, '，JS 错误 =', errs.length)
/* 加一个只停 2 站的车次（和 BUG-02 完全一样的合法操作） */
await addShortTrain('G95', [['北京', '07:30'], ['济南', '09:10']])
await loginAs('passenger', '123456'); await wait(1500)
errs = []
await page.goto('http://localhost:5173/?r2=' + Math.random() + `#/rebook/${id1}`); await wait(2800)
const afterTxt = await T()
const after = await page.locator('button:has-text("改签此车次")').count()
const hasState = (await page.locator('.empty, [class*=err]').count()) > 0
check('BUG-10', '⭐新增短途车次后改签页：候选列出或给空/错误态，不能白屏（首轮无此问题）',
  after > 0 || hasState, `候选按钮 ${before} → ${after}；空/错误块=${hasState}；页面文本长度=${afterTxt.length}；JS 错误 ${errs.length} 条：${errs[0] || ''}`)
await shot(page, 'r12-rebook-blank')
console.log('  改签页文本：', afterTxt.replace(/\n+/g, ' | ').slice(0, 260))
/* 顺带看改签列表里是否混进了不到上海的车 */
const altNos = await page.locator('table tbody tr').allInnerTexts()
check('BUG-10b', '改签候选列表不应出现"跑不到该区间"的车次', !altNos.some(r => /G95/.test(r)), altNos.map(r => (r.match(/G\d+|D\d/) || [''])[0]).join(','))

/* ============ 3) 超时回归（用未支付订单）============ */
await loginAs('passenger', '123456'); await wait(1500)
await page.goto('http://localhost:5173/?b2=' + Math.random() + '#/confirm?train=D3&date=' + plus(1) + '&a=0&b=3'); await wait(2200)
const s2 = (await page.locator('.seat:not(.off)').allInnerTexts())[0]
await page.locator('.seat').filter({ hasText: new RegExp('^' + s2 + '$') }).first().click(); await wait(400)
await page.locator('label.check:has-text("我已阅读") input').check(); await wait(400)
await page.locator('button.btn.primary').last().click(); await wait(3000)
const id2 = (page.url().match(/\/pay\/(.+)$/) || [])[1]
await page.evaluate(([id, ms]) => { const K = 'hsr-demo-db-v1'; const db = JSON.parse(localStorage.getItem(K)); const o = db.orders.find(x => x.id === id); if (o) { o.expireAt = Date.now() + ms; localStorage.setItem(K, JSON.stringify(db)) } }, [id2, 5000])
await page.reload({ waitUntil: 'networkidle' }); await wait(12000)
const tt = await T()
check('REG-TIMEOUT', '支付超时自动取消 + 重新下单出口（未支付单）',
  /已超时取消|已超过 30 分钟|已取消/.test(tt) && /重新下单/.test(tt), (tt.match(/[^\n]*(超时|已取消)[^\n]*/) || [''])[0].slice(0, 90))
await page.goto('http://localhost:5173/?s9=' + Math.random() + '#/confirm?train=D3&date=' + plus(1) + '&a=0&b=3'); await wait(2200)
const free = await page.locator('.seat').filter({ hasText: new RegExp('^' + s2 + '$') }).first().evaluate(e => !e.className.includes('off'))
check('REG-RELEASE', '超时后区间释放：' + s2 + ' 重新可买', free === true, 'free=' + free)
dump('retest3')
await ctx.close()

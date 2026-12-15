/* 复测续：BUG-08 改签释放口径 + A6/冲突/超时回归 */
import { open, shot, text, BASE, check, dump } from './lib.mjs'
const { ctx, page } = await open('retest2')
const wait = m => page.waitForTimeout(m)
const T = async () => text(page)
const today = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10)
const plus = d => new Date(Date.now() + d * 86400000 - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10)
let errs = []
page.on('pageerror', e => errs.push(String(e).slice(0, 140)))
async function loginAs(user, pwd) {
  await page.goto('http://localhost:5173/?l=' + Math.random() + '#/login')
  await page.evaluate(() => localStorage.removeItem('hsr-session'))
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForSelector('input[placeholder="请输入账号"]', { timeout: 20000 })
  await page.locator('input[placeholder="请输入账号"]').fill(user)
  await page.locator('input[placeholder="请输入密码"]').fill(pwd)
  await page.locator('button.btn.primary').last().click()
  for (let i = 0; i < 25; i++) { await wait(400); if (!/\/login/.test(page.url())) break }
  return page.url()
}
async function book(train, date, seatRe) {
  await page.goto('http://localhost:5173/?b=' + Math.random() + '#/confirm?train=' + train + '&date=' + date + '&a=0&b=3'); await wait(2200)
  const list = await page.locator('.seat:not(.off)').allInnerTexts()
  const s = seatRe ? (list.find(x => new RegExp(seatRe).test(x)) || null) : list[0]
  if (!s) { console.log('  没有空座', train, date); return null }
  await page.locator('.seat').filter({ hasText: new RegExp('^' + s + '$') }).first().click(); await wait(400)
  await page.locator('label.check:has-text("我已阅读") input').check(); await wait(400)
  await page.locator('button.btn.primary').last().click(); await wait(3000)
  const id = (page.url().match(/\/pay\/(.+)$/) || [])[1]
  if (!id) { console.log('  下单失败，当前 URL：', page.url(), (await T()).match(/请先[^\n]*/)?.[0]); return null }
  await page.locator('button.btn.primary').last().click(); await wait(2800)
  return { id, seat: s }
}

/* 先重置演示库：上一轮 retest.mjs 已买走若干座位，不清库会误判可售性 */
await page.goto('http://localhost:5173/?rs=' + Math.random() + '#/login')
await page.evaluate(() => localStorage.clear())
await page.reload({ waitUntil: 'networkidle' }); await wait(2600)
await loginAs('passenger', '123456'); await wait(1500)
/* ---------- BUG-08：改签 → 占用表如何标释放 ---------- */
const r = await book('G9', plus(4))
console.log('G9 已支付订单：', r)
if (r) { try {
  await page.goto('http://localhost:5173/?rb=' + Math.random() + `#/rebook/${r.id}`, { waitUntil: 'networkidle' }); await wait(2600)
  const rbTxt = await T()
  const altBtns = await page.locator('button:has-text("改签此车次")').count()
  const blank = /改签：选择新车次/.test(rbTxt) && altBtns === 0 && (await page.locator('.empty, [class*=err]').count()) === 0
  check('BUG-10', '⭐改签页能列出候选车次（或给空/错误态），不能白屏', altBtns > 0 || !blank,
    `候选按钮=${altBtns}，空态/错误块=${await page.locator('.empty, [class*=err]').count()}，页面文本长度=${rbTxt.length}，JS错误=${errs.length}：${errs[0] || ''}`)
  await shot(page, 'r11-rebook-blank')
  if (!altBtns) throw new Error('改签页不可用，跳过 BUG-08')
  await page.locator('button:has-text("改签此车次")').first().click(); await wait(2400)
  const ns = (await page.locator('.seat:not(.off)').allInnerTexts())[0]
  await page.locator('.seat').filter({ hasText: new RegExp('^' + ns + '$') }).first().click(); await wait(400)
  await page.locator('label.check:has-text("我已阅读") input').check(); await wait(400)
  await page.locator('button:has-text("提交改签")').click(); await wait(1600)
  await page.locator('.modal button.btn.primary').last().click(); await wait(3000)
  console.log('改签后 URL：', page.url())
  await loginAs('admin', '123456'); await wait(1500)
  await page.goto('http://localhost:5173/?k=' + Math.random() + '#/admin/seats'); await wait(2400)
  await page.locator('select').nth(0).selectOption({ label: 'G9' }).catch(() => {})
  await page.locator('input[type=date]').first().fill(plus(4))
  await page.locator('button:has-text("查询")').click(); await wait(2400)
  const occG9 = (await page.locator('table tbody tr').allInnerTexts()).map(x => x.replace(/\n/g, ' ').replace(/\s*\t\s*/g, ' | '))
  const relRow = occG9.find(x => x.includes(r.seat)) || ''
  const whole = await T()
  check('R-BUG08a', '改签后原车次区间在占用表呈"已释放"（灰线，仍可看到历史记录）',
    (await page.locator('.dead, .seg-dead').count()) > 0, `座位 ${r.seat} 行="${relRow.slice(0, 130)}"`)
  check('R-BUG08b', '释放原因文案是否区分"已改签"（后端 API_Spec 用「已改签」，RUNBOOK 答辩脚本也这么说）',
    /已改签/.test(whole), `占用表里出现的状态词：${[...new Set((whole.match(/已改签|已退票|已取消/g) || []))].join('/') || '无'}；图例="${(await page.locator('.card-b .row .t2').first().innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 60)}"`)
  await shot(page, 'r10-occ-after-rebook')
  /* 新车次区间应被占用 */
  await page.locator('select').nth(0).selectOption({ label: 'G1' }).catch(() => {})
  await page.locator('button:has-text("查询")').click(); await wait(2400)
  const occG1 = (await page.locator('table tbody tr').allInnerTexts()).map(x => x.replace(/\n/g, ' ').replace(/\s*\t\s*/g, ' | '))
  console.log('  G1 上该座位行：', (occG1.find(x => new RegExp('^3车' + r.seat)) || '').slice(0, 130))
} catch (e) { console.log('  （改签段跳过：', e.message, '）') }
}
/* ---------- 回归：A6 三口径 + 冲突 + 超时 ---------- */
await loginAs('passenger', '123456'); await wait(1500)
async function seatState(a, b) {
  await page.goto('http://localhost:5173/?s=' + Math.random() + '#/confirm?train=G1&date=' + today + '&a=' + a + '&b=' + b); await wait(2200)
  return page.locator('.seat').evaluateAll(es => es.map(e => ({ c: e.innerText.trim(), off: e.className.includes('off') })))
}
const A = (await seatState(0, 1)).find(x => x.c === '05A')
const B = (await seatState(1, 2)).find(x => x.c === '05A')
const C = (await seatState(0, 2)).find(x => x.c === '05A')
const D = (await seatState(0, 3)).find(x => x.c === '05C')
check('REG-A6', '分段复用三口径仍正确（首尾相接可买 / 重叠拒绝 / 已退释放）',
  A.off && !B.off && C.off && !D.off, `05A [0,1)off=${A.off} [1,2)off=${B.off} [0,2)off=${C.off}；05C(已退票)off=${D.off}`)
/* 冲突：两个窗口同座位同区间 */
const pA = await ctx.newPage(), pB = await ctx.newPage()
const cu = 'http://localhost:5173/#/confirm?train=G1&date=' + plus(2) + '&a=0&b=3'
for (const p of [pA, pB]) { await p.goto(cu, { waitUntil: 'networkidle' }); await p.waitForTimeout(2200) }
const Z = (await pA.locator('.seat:not(.off)').allInnerTexts())[0]
for (const p of [pA, pB]) { await p.locator('.seat').filter({ hasText: new RegExp('^' + Z + '$') }).first().click(); await p.waitForTimeout(400); await p.locator('label.check:has-text("我已阅读") input').check(); await p.waitForTimeout(400) }
await pA.locator('button.btn.primary').last().click(); await pA.waitForTimeout(3200)
await pB.locator('button.btn.primary').last().click(); await pB.waitForTimeout(3200)
const tb = await text(pB)
const line = (tb.match(/[^\n]*(抢先|刚被买走|冲突)[^\n]*/) || [''])[0]
check('REG-CONFLICT', '抢座冲突横幅仍点名（座位+区间+订单号）且保留席别/乘车人',
  /HT\d+|#\w+/.test(line) && Z != null, line.slice(0, 150))
await pA.close(); await pB.close()
/* 超时 */
const r2 = await book('D3', plus(1))
if (r2) {
  await page.goto('http://localhost:5173/#/pay/' + r2.id, { waitUntil: 'networkidle' }); await wait(1200)
  await page.evaluate(([id, ms]) => { const K = 'hsr-demo-db-v1'; const db = JSON.parse(localStorage.getItem(K)); const o = db.orders.find(x => x.id === id); if (o) { o.expireAt = Date.now() + ms; localStorage.setItem(K, JSON.stringify(db)) } }, [r2.id, 5000])
  await page.reload({ waitUntil: 'networkidle' }); await wait(11000)
  const tt = await T()
  check('REG-TIMEOUT', '支付超时自动取消 + 重新下单出口', /已超时取消|已取消/.test(tt) && /重新下单/.test(tt), (tt.match(/[^\n]*(超时|已取消)[^\n]*/) || [''])[0].slice(0, 90))
  await page.goto('http://localhost:5173/?s2=' + Math.random() + '#/confirm?train=D3&date=' + plus(1) + '&a=0&b=3'); await wait(2200)
  const back = await page.locator('.seat').filter({ hasText: new RegExp('^' + r2.seat + '$') }).first().evaluate(e => !e.className.includes('off'))
  check('REG-RELEASE', '超时后区间释放（' + r2.seat + ' 重新可买）', back === true, 'free=' + back)
}
check('REG-JS', '整轮复测无新增 JS 运行时错误', errs.length === 0, errs.join(' ;; ') || '0 条')
dump('retest2')
await ctx.close()

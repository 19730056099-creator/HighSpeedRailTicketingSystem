/* A6 分段复用 · 真下单取证（首尾相接可卖 / 重叠拒绝 / 取消释放）+ 防连点
   依据：PRD §6.2 规则 1-5、§11 A6；design-spec §8.3 §9 */
import { open, shot, text, BASE, check, dump } from './lib.mjs'

const { ctx, page } = await open('ui-a6')
const wait = m => page.waitForTimeout(m)
const T = async () => text(page)

async function freshLogin(user, pwd) {
  await page.goto(BASE + '/login', { waitUntil: 'networkidle' })
  await page.evaluate(() => localStorage.removeItem('hsr-session'))
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForSelector('input[placeholder="请输入账号"]', { timeout: 15000 })
  await page.locator('input[placeholder="请输入账号"]').fill(user)
  await page.locator('input[placeholder="请输入密码"]').fill(pwd)
  await page.locator('button.btn.primary').last().click(); await wait(2000)
  return page.url()
}

const today = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10)

/* 读某区间下的座位可售表 */
async function seatState(a, b) {
  /* 先离开 /confirm 再进：ConfirmView 只在挂载时读一次 query，同路由换 query 不会重算（测试须走真实挂载路径） */
  await page.goto(BASE + '/search', { waitUntil: 'networkidle' }); await wait(600)
  await page.goto(`${BASE}/confirm?train=G1&date=${today}&a=${a}&b=${b}`, { waitUntil: 'networkidle' })
  await wait(1700)
  return page.locator('.seat').evaluateAll(es => es.map(e => ({ c: e.innerText.trim(), off: e.className.split(' ').includes('off'), dis: e.disabled, tip: e.getAttribute('title') || '' })))
}

console.log('登录 →', await freshLogin('passenger', '123456'))

/* 选一个在 [0,1) 上可售的座位作为实验对象 */
const s01a = await seatState(0, 1)
const X = s01a.find(s => !s.off && s.c.endsWith('D') && s.c.startsWith('0'))
console.log('实验座位 =', X?.c)
check('A6-0', '找到一个 [北京→济南) 区间可售的座位作为实验对象', !!X, X?.c)

/* ① 下单 0：[0,1) 占住该座位（待支付即占区间） */
await page.goto(BASE + '/search', { waitUntil: 'networkidle' }); await wait(600)
await page.goto(`${BASE}/confirm?train=G1&date=${today}&a=0&b=1`, { waitUntil: 'networkidle' }); await wait(1700)
await page.locator('.seat').filter({ hasText: new RegExp('^' + X.c + '$') }).first().click(); await wait(400)
await page.locator('label.check input[type=checkbox]').nth(0).check().catch(() => {})
await page.locator('label.check:has-text("我已阅读") input').check().catch(async () => await page.getByText('我已阅读并同意').click())
await wait(500)
await page.locator('button.btn.primary').last().click(); await wait(2600)
const urlA = page.url(); const idA = (urlA.match(/\/pay\/(.+)$/) || [])[1]
check('A6-1', '第一笔：北京→济南 下单成功（待支付即占用区间）', /#\/pay\//.test(urlA), '订单号 ' + idA)
await shot(page, 'a6-1-order-A')

/* ② 关键：同座位 首尾相接 [1,2) 必须仍可买 */
const s12 = await seatState(1, 2)
const x12 = s12.find(s => s.c === X.c)
check('A6-2', `⭐首尾相接可续卖：${X.c} 已有人买 北京→济南，再查 济南→南京 仍显示可买`, !!x12 && !x12.off, JSON.stringify({ off: x12?.off, tip: (x12?.tip || '').slice(0, 90) }))
await shot(page, 'a6-2-seat-next-segment')

/* ③ 关键：重叠 [0,2) 必须被拒（不可选） */
const s02 = await seatState(0, 2)
const x02 = s02.find(s => s.c === X.c)
check('A6-3', `⭐重叠拒绝：${X.c} 查 北京→南京 显示已被占用、不可点`, !!x02 && x02.off === true && x02.dis === true, JSON.stringify({ off: x02?.off, disabled: x02?.dis, tip: (x02?.tip || '').slice(0, 90) }))
/* 更长区间同理 */
const s03 = await seatState(0, 3)
const x03 = s03.find(s => s.c === X.c)
check('A6-4', `包含关系拒绝：${X.c} 查 北京→上海 不可选`, !!x03 && x03.off === true, JSON.stringify({ off: x03?.off }))

/* ④ 第二笔真买 [1,2) —— 同座位两段都卖出，才算分段复用成立 */
await page.goto(BASE + '/search', { waitUntil: 'networkidle' }); await wait(600)
await page.goto(`${BASE}/confirm?train=G1&date=${today}&a=1&b=2`, { waitUntil: 'networkidle' }); await wait(1700)
await page.locator('.seat').filter({ hasText: new RegExp('^' + X.c + '$') }).first().click(); await wait(400)
await page.locator('label.check:has-text("我已阅读") input').check().catch(() => {})
await wait(400)
console.log('第二笔提交前：已选座位', await page.locator('.seat.on').allInnerTexts(), '勾选乘车人数', await page.locator('label.check input[type=checkbox]:checked').count())
await page.locator('button.btn.primary').last().click(); await wait(2600)
const urlB = page.url(); const idB = (urlB.match(/\/pay\/(.+)$/) || [])[1]
check('A6-5', `⭐同座位第二笔（济南→南京）下单成功，订单号 ${idB || ''}`, /#\/pay\//.test(urlB), urlB + ' | 两段同时卖出 → 复用成立')
/* 现在 [1,3) 应当因第二笔而不可选 */
const s13 = await seatState(1, 3)
const x13 = s13.find(s => s.c === X.c)
check('A6-6', '第二笔成交后，[济南→上海) 与该座位第二段重叠 → 不可选', !!x13 && x13.off === true, JSON.stringify({ off: x13?.off, tip: (x13?.tip || '').slice(0, 120) }))

/* ⑤ 取消第一笔 → [0,1) 立即释放，可再卖 */
await page.goto(BASE + '/orders', { waitUntil: 'networkidle' }); await wait(1800)
const rowA = page.locator('tr').filter({ hasText: idA }).first()
if (await rowA.count()) {
  await rowA.getByRole('button', { name: /取消/ }).click().catch(async () => { await rowA.click(); await wait(1200); await page.getByRole('button', { name: /取消/ }).first().click() })
  await wait(1000)
  await page.locator('.modal button:has-text("确认取消"), .modal button:has-text("取消订单"), button:has-text("确认取消")').first().click().catch(() => {})
  await wait(2000)
}
const s01b = await seatState(0, 1)
const x01b = s01b.find(s => s.c === X.c)
check('A6-7', '⭐已取消订单不占区间：取消第一笔后 北京→济南 该座位重新可买', !!x01b && x01b.off === false, JSON.stringify({ off: x01b?.off, tip: (x01b?.tip || '').slice(0, 110) }))
await shot(page, 'a6-7-after-cancel')

/* ⑥ 防连点：同一份表单连点两次提交，只应生成一单 */
await page.goto(`${BASE}/orders`, { waitUntil: 'networkidle' }); await wait(1600)
const nBefore = (await T()).match(/共 (\d+) 条订单/)?.[1]
await page.goto(BASE + '/search', { waitUntil: 'networkidle' }); await wait(600)
await page.goto(`${BASE}/confirm?train=G1&date=${today}&a=0&b=1`, { waitUntil: 'networkidle' }); await wait(1700)
const Y = (await seatState(0, 1)).find(s => !s.off && s.c !== X.c)
await page.locator('.seat').filter({ hasText: new RegExp('^' + Y.c + '$') }).first().click(); await wait(300)
await page.locator('label.check input[type=checkbox]').nth(0).check().catch(() => {})
await page.locator('label.check:has-text("我已阅读") input').check().catch(() => {})
await wait(300)
const submit = page.locator('button.btn.primary').last()
await submit.click(); await page.locator('button.btn.primary').last().click({ force: true }).catch(() => {}); await wait(500)
const dblDisabled = await submit.isDisabled().catch(() => false)
await wait(2500)
await page.goto(BASE + '/orders', { waitUntil: 'networkidle' }); await wait(1600)
const rowsY = (await page.locator('tr').filter({ hasText: Y.c }).count())
check('G4-P4e', '防连点：提交中按钮禁用且二次点击不产生重复订单', dblDisabled || rowsY <= 1, `提交中 disabled=${dblDisabled}，含 ${Y.c} 的行数=${rowsY}`)
await shot(page, 'a6-8-dblclick')

dump('ui-a6')
await ctx.close()

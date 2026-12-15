/* 定点取证：查票页主按钮数量 / 反向查询空状态 / 座位图三态口径 */
import { open, shot, text, BASE, check, dump } from './lib.mjs'

const { ctx, page } = await open('dbg2')
const wait = m => page.waitForTimeout(m)

async function freshLogin(user, pwd) {
  await page.goto(BASE + '/login', { waitUntil: 'networkidle' })
  await page.evaluate(() => localStorage.removeItem('hsr-session'))
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForSelector('input[placeholder="请输入账号"]', { timeout: 15000 })
  await page.locator('input[placeholder="请输入账号"]').fill(user)
  await page.locator('input[placeholder="请输入密码"]').fill(pwd)
  await page.locator('button.btn.primary').last().click()
  await wait(2000)
  return page.url()
}

console.log('登录 →', await freshLogin('passenger', '123456'))
await page.goto(BASE + '/search'); await wait(1800)

const bs = await page.locator('button.btn.primary').evaluateAll(es => es.map(e => ({ txt: e.innerText.trim().slice(0, 14), cls: e.className, bg: getComputedStyle(e).backgroundColor })))
console.log('查票页 .btn.primary 清单：')
console.table(bs)

await page.locator('select').nth(0).selectOption({ label: '上海' })
await page.locator('select').nth(1).selectOption({ label: '北京' })
await page.getByRole('button', { name: '查询', exact: true }).click(); await wait(2200)
const t = await text(page)
console.log('--- 上海→北京 查询结果文本 ---')
console.log(t.replace(/\n+/g, ' | ').slice(0, 700))
console.log('empty 节点数 =', await page.locator('.empty').count(), '按钮 =', await page.locator('.empty button').allInnerTexts())
await shot(page, 'dbg-reverse-search')

/* 有票方向：检查「已售完」行 + 无票时按钮变登记候补（把某区间买满不容易，先看现有文案） */
await page.locator('select').nth(0).selectOption({ label: '北京' })
await page.locator('select').nth(1).selectOption({ label: '上海' })
await page.getByRole('button', { name: '查询', exact: true }).click(); await wait(2200)
const rowsTxt = await page.locator('table tbody tr').allInnerTexts()
console.log('--- 三行车次文本 ---')
rowsTxt.forEach(r => console.log('  ', r.replace(/\n/g, ' ')))
await shot(page, 'dbg-search-rows')

dump('dbg2')
await ctx.close()

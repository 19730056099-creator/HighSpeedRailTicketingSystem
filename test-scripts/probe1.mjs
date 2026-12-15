/* G4-A 第一轮探路：登录 → 查票页 → 订单确认页，抓结构 + 截图（不断言，先看真相） */
import { open, shot, text, BASE, dump } from './lib.mjs'

const { ctx, page } = await open('probe')
await page.goto(BASE + '/login', { waitUntil: 'networkidle' })
console.log('登录页 input 结构：')
console.log(await page.evaluate(() => [...document.querySelectorAll('input')].map(i => `${i.type}|${i.placeholder || i.name || '非名称'}`).join('\n')))

await page.locator('input').nth(0).fill('passenger')
await page.locator('input').nth(1).fill('123456')
await page.locator("button.btn.primary").last().click()
await page.waitForTimeout(2000)
console.log('登录后 URL:', page.url())
await shot(page, '01-login-after')
console.log('--- 查票页文本 ---')
console.log((await text(page)).slice(0, 1800))
console.log('--- 查票页 input/select 结构 ---')
console.log(await page.evaluate(() => [...document.querySelectorAll('input,select,button')].slice(0, 40).map(e => `${e.tagName}:${e.type || ''}:${e.value || ''}:${(e.innerText || '').slice(0, 12)}`).join('\n')))
await shot(page, '02-search')

/* 点第一行「选座购票」 */
const btn = page.getByRole('button', { name: /选座购票|登记候补/ }).first()
if (await btn.count()) { await btn.click(); await page.waitForTimeout(1800) }
console.log('进确认页 URL:', page.url())
console.log('--- 订单确认页文本 ---')
console.log((await text(page)).slice(0, 2500))
console.log('--- 座位格子 class 样例 ---')
console.log(await page.evaluate(() => [...document.querySelectorAll('[class*=seat]')].slice(0, 12).map(e => e.className + '|' + (e.title || '').slice(0, 60) + '|' + e.innerText.replace(/\n/g, '/')).join('\n')))
await shot(page, '03-confirm')
dump('probe')
await ctx.close()

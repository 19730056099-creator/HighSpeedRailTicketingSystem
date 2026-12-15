/* 占用表专项取证（干净库）+ 座位区间口径 + 图例 */
import { open, shot, text, BASE, check, dump } from './lib.mjs'
const { ctx, page } = await open('occ')
const wait = m => page.waitForTimeout(m)
const T = async () => text(page)
const today = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10)
const errs = []
page.on('pageerror', e => errs.push(String(e).slice(0, 140)))

await page.goto('http://localhost:5173/?z=' + Math.random() + '#/login')
await page.evaluate(() => localStorage.clear())
await page.reload({ waitUntil: 'networkidle' }); await wait(2500)
await page.waitForSelector('input[placeholder="请输入账号"]', { timeout: 20000 })
await page.locator('input[placeholder="请输入账号"]').fill('admin')
await page.locator('input[placeholder="请输入密码"]').fill('123456')
await page.locator('button.btn.primary').last().click(); await wait(2500)
console.log('登录 →', page.url())
await page.goto('http://localhost:5173/?o=' + Math.random() + '#/admin/seats'); await wait(2600)
console.log('默认筛选：车次=', await page.locator('select').nth(0).inputValue(), '日期=', await page.locator('input[type=date]').inputValue(), '席别=', await page.locator('select').nth(1).inputValue())
await page.locator('button:has-text("查询")').click(); await wait(2400)
let occ = (await page.locator('table tbody tr').allInnerTexts()).map(r => r.replace(/\s*\t\s*/g, ' | ').replace(/\n/g, ' '))
console.log('查询后行数 =', occ.length, '| JS 错误 =', errs.length, errs.slice(0, 2))
console.log('前 3 行：\n  ' + occ.slice(0, 3).join('\n  ').slice(0, 700))
const row05A = occ.find(r => /05A/.test(r)) || ''
check('G3-2e', '⭐答辩核心证据：3车05A 一行内三段互不重叠占用（张*/李*/王*）',
  /张\*/.test(row05A) && /李\*/.test(row05A) && /王\*/.test(row05A), row05A.slice(0, 200) || ('行数=' + occ.length))
check('G4-A4e', '同一座位不同区间可售数（状态列）', /有占用|—/.test(occ.join(' ')), '状态列样例：' + (occ[0] || '').slice(-40))
check('G3-3c', '已退票记录以灰线呈现（区间已释放）', (await page.locator('.dead, .seg-dead').count()) > 0, '灰线节点=' + await page.locator('.dead, .seg-dead').count())
check('G4-A4f', '列头 = 相邻区段（北京→济南 / 济南→南京 / 南京→上海）',
  /北京 \| 济南|北京 → 济南/.test((await page.locator('table thead tr').innerText().catch(() => '')).replace(/\s*\t\s*/g, ' | ')),
  (await page.locator('table thead tr').innerText().catch(() => '')).replace(/\s*\t\s*/g, ' | '))
await shot(page, 'occ-clean')
/* 换到别的日期（种子只写今天）看看是否空态 */
await page.locator('input[type=date]').fill(today); await wait(200)
dump('occ')
await ctx.close()

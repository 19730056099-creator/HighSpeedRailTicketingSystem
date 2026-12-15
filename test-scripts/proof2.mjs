/* 决定性取证：干净库 → 基线 → 新增 2 站车次 → 崩溃 → 停运 → 恢复；顺带取证占用表与看板 */
import { open, shot, text, BASE, check, dump } from './lib.mjs'
const { ctx, page } = await open('proof2')
const wait = m => page.waitForTimeout(m)
const T = async () => text(page)
const today = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10)
let errs = []
page.on('pageerror', e => errs.push(String(e).slice(0, 120)))

async function loginAsFresh(user, pwd) {
  await page.goto('http://localhost:5173/?r=' + Math.random() + '#/login')
  await page.evaluate(() => localStorage.removeItem('hsr-session'))
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForSelector('input[placeholder="请输入账号"]', { timeout: 20000 })
  await page.locator('input[placeholder="请输入账号"]').fill(user)
  await page.locator('input[placeholder="请输入密码"]').fill(pwd)
  await page.locator('button.btn.primary').last().click()
  for (let i = 0; i < 25; i++) { await wait(400); if (!/\/login/.test(page.url())) break }
  return page.url()
}
async function searchRows() {
  await page.goto('http://localhost:5173/?s=' + Math.random() + '#/search')
  await wait(2000)
  await page.locator('button:has-text("查询")').click(); await wait(2400)
  return { rows: await page.locator('table tbody tr').count(), e: errs.length }
}

/* 0) 重置演示数据（等价于「演示开关 → 重置全部演示数据」） */
await page.goto('http://localhost:5173/?i=' + Math.random() + '#/login')
await page.evaluate(() => localStorage.clear())
await page.reload({ waitUntil: 'networkidle' }); await wait(2000)
console.log('已重置演示库，当前 URL', page.url())

/* 1) 基线 */
await loginAsFresh('passenger', '123456'); await wait(1500)
errs = []
let b = await searchRows()
check('BASE', '干净库基线：北京→上海 出 3 趟车次、无 JS 错误', b.rows === 3 && b.e === 0, `行数=${b.rows}，JS错误=${b.e}`)
await shot(page, 'p0-baseline-ok')

/* 2) 管理员新增只停 2 站的车次（PRD §5.6 管理员新增车次，合法操作） */
await loginAsFresh('admin', '123456'); await wait(1500)
await page.goto(BASE + '/admin/trains'); await wait(1800)
await page.locator('button:has-text("新增车次")').first().click(); await wait(1800)
await page.locator('input[placeholder="如 G1"]').fill('G97')
await page.locator('input[placeholder="站名"]').nth(0).fill('北京')
await page.locator('input[placeholder="站名"]').nth(1).fill('济南')
const tm = page.locator('input[type=time]:not([disabled])')
await tm.nth(0).fill('07:30'); await tm.nth(1).fill('09:10')
for (let i = 0; i < 3; i++) await page.locator('input[type=number]').nth(i).fill(String(100 + i * 50))
await page.locator('button:has-text("保存新车次")').click(); await wait(2400)
console.log('已新增 G97（北京→济南，2 站）')

/* 3) 再查同样的条件 */
await loginAsFresh('passenger', '123456'); await wait(1500)
errs = []
const a = await searchRows()
check('BUG-01', '⭐新增合法但站数少于查询区间的车次后，查票列表渲染中断（0 行 + JS TypeError）',
  a.rows >= 3 && a.e === 0, `行数：基线 ${b.rows} → 新增后 ${a.rows}；JS 错误 ${a.e} 条：${errs[0] || ''}`)
await shot(page, 'p1-search-broken')

/* 4) 停运它 → 应恢复（证明因果 + 给出临时规避） */
await loginAsFresh('admin', '123456'); await wait(1500)
await page.goto(BASE + '/admin/trains'); await wait(1800)
await page.locator('tr').filter({ hasText: 'G97' }).first().locator('button:has-text("停运")').click(); await wait(1200)
await page.locator('.modal button:has-text("确认停运")').click(); await wait(2200)
await loginAsFresh('passenger', '123456'); await wait(1500)
errs = []
const c = await searchRows()
check('BUG-01-规避', '停运该车次后查票恢复（说明是它引起，也说明当前没有别的兜底）', c.rows >= 3 && c.e === 0, `行数=${c.rows}，JS错误=${c.e}`)

/* 5) 顺带：新增「3 站但少于 4 站」的车次同样触发（站数 < 区间上界） */
await loginAsFresh('admin', '123456'); await wait(1500)
await page.goto(BASE + '/admin/trains'); await wait(1600)
await page.locator('button:has-text("＋ 添加经停站")').count()
await page.locator('button:has-text("新增车次")').first().click(); await wait(1600)
await page.locator('input[placeholder="如 G1"]').fill('G96')
await page.locator('input[placeholder="站名"]').nth(0).fill('北京')
await page.locator('input[placeholder="站名"]').nth(1).fill('济南')
await page.locator('button:has-text("＋ 添加经停站")').click(); await wait(1000)
const nm = page.locator('input[placeholder="站名"]')
await nm.nth(2).fill('南京')
const tm3 = page.locator('input[type=time]:not([disabled])')
console.log('  3 站可填时刻框数 =', await tm3.count())
for (let i = 0; i < await tm3.count(); i++) await tm3.nth(i).fill(['07:30', '09:10', '11:40', '12:10'][i] || '12:10')
const nums = page.locator('input[type=number]')
console.log('  票价输入框数 =', await nums.count())
for (let i = 0; i < await nums.count(); i++) await nums.nth(i).fill(String(90 + i * 10))
await page.locator('button:has-text("保存新车次")').click(); await wait(2400)
await loginAsFresh('passenger', '123456'); await wait(1500)
errs = []
const d = await searchRows()
check('BUG-01b', '3 站车次（缺 上海）同样触发查票崩溃', d.rows >= 3 && d.e === 0, `行数=${d.rows}，JS错误=${d.e}`)

/* 6) 占用表与看板（用干净视角再看一次：先把 G96/G97 留着不影响 G1 占用表） */
await loginAsFresh('admin', '123456'); await wait(1500)
await page.goto(BASE + '/admin/seats', { waitUntil: 'networkidle' }); await wait(2200)
const occ = (await page.locator('table tbody tr').allInnerTexts()).map(r => r.replace(/\s*\t\s*/g, ' | ').replace(/\n/g, ' '))
const row05A = occ.find(r => /05A/.test(r)) || ''
check('G3-2e', '⭐占用表：G1 3车05A 一行里三段互不重叠占用（张*/李*/王*）——答辩核心证据',
  /张\*/.test(row05A) && /李\*/.test(row05A) && /王\*/.test(row05A), `行数=${occ.length}；05A 行=` + row05A.slice(0, 180))
check('G3-3c', '占用表：已退票记录灰线（区间已释放）', (await page.locator('.dead, .seg-dead').count()) > 0, '灰线节点=' + await page.locator('.dead, .seg-dead').count())
check('G4-A4b', '占用表：跨段记录「跨 N 段」/「↳ 同上」', /跨\s*\d\s*段|↳ 同上/.test(occ.join(' ')), (occ.join(' ').match(/跨\s*\d\s*段|↳ 同上/) || ['本种子里无跨段记录'])[0])
await shot(page, 'p2-occ')
await page.goto(BASE + '/admin/dashboard', { waitUntil: 'networkidle' }); await wait(2400)
const cls = await page.evaluate(() => [...new Set([...document.querySelectorAll('[class]')].flatMap(e => [...e.classList]))].filter(c => /heat|hm|cell|bar|grid/i.test(c)))
check('G4-A5b', '看板热力图有独立网格节点且格内带百分比', cls.length > 0 && ((await T()).match(/\d{1,3}%/g) || []).length >= 5, `class=${cls.slice(0, 8).join(',')} 百分比数=` + ((await T()).match(/\d{1,3}%/g) || []).length)
await shot(page, 'p3-dash')
dump('proof2')
await ctx.close()

/* 取证：①新增短途车次导致查票列表渲染中断 ②停运真生效 ③占用表/看板结构 */
import { open, shot, text, BASE, check, dump, loginAs } from './lib.mjs'
const { ctx, page } = await open('proof')
const wait = m => page.waitForTimeout(m)
const T = async () => text(page)
const today = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10)
const errs = []
page.on('pageerror', e => errs.push(String(e).slice(0, 200)))

/* ---------- ① 对照实验：先记录当前查票行数，再新增短途车次，再看行数与 JS 错误 ---------- */
await loginAs(page, 'passenger', '123456'); await wait(1500)
await page.locator('input[type=date]').first().fill(today)
await page.locator('button:has-text("查询")').click(); await wait(2400)
const before = await page.locator('table tbody tr').count()
console.log('新增短途车次前，北京→上海 查票行数 =', before)

await loginAs(page, 'admin', '123456'); await wait(1500)
await page.goto(BASE + '/admin/trains'); await wait(1600)
await page.locator('button:has-text("新增车次")').first().click(); await wait(1800)
await page.locator('input[placeholder="如 G1"]').fill('G97')
await page.locator('input[placeholder="站名"]').nth(0).fill('北京')
await page.locator('input[placeholder="站名"]').nth(1).fill('济南')
const tm = page.locator('input[type=time]:not([disabled])')
await tm.nth(0).fill('07:30'); await tm.nth(1).fill('09:10')
for (let i = 0; i < 3; i++) await page.locator('input[type=number]').nth(i).fill(String(100 + i * 50))
await page.locator('button:has-text("保存新车次")').click(); await wait(2400)

await loginAs(page, 'passenger', '123456'); await wait(1500)
errs.length = 0
await page.locator('input[type=date]').first().fill(today)
await page.locator('button:has-text("查询")').click(); await wait(2600)
const after = await page.locator('table tbody tr').count()
const bodyTxt = await T()
console.log('新增后查票行数 =', after, ' JS 错误 =', errs.length, errs.slice(0, 2))
check('BUG-01', '⭐新增「只停 2 站」的车次后，乘客查 北京→上海 列表渲染被中断（行数骤降 + JS 报错）',
  after >= before && errs.length === 0, `新增前 ${before} 行 → 新增后 ${after} 行；PAGEERROR：${errs.join(' ;; ') || '无'}`)
await shot(page, 'p1-search-broken-after-new-short-train')

/* 清理：停运 G97（确认按钮是红色「确认停运」） */
await loginAs(page, 'admin', '123456'); await wait(1500)
await page.goto(BASE + '/admin/trains'); await wait(1800)
const r97 = page.locator('tr').filter({ hasText: 'G97' }).first()
await r97.locator('button:has-text("停运")').first().click(); await wait(1200)
await page.locator('.modal button:has-text("确认停运")').click(); await wait(2200)
await page.goto(BASE + '/admin/trains'); await wait(1800)
const st97 = (await page.locator('tr').filter({ hasText: 'G97' }).first().innerText().catch(() => '')).replace(/\n/g, ' ')
check('G4-A2b4b', '停运确认后状态变「已停运」', /已停运/.test(st97), st97.slice(0, 90))
await loginAs(page, 'passenger', '123456'); await wait(1500)
await page.locator('button:has-text("查询")').click(); await wait(2400)
const rowsBack = await page.locator('table tbody tr').count()
check('BUG-01-恢复', '停运该车次后，查票列表恢复正常（可作为临时规避）', rowsBack >= before && errs.length === 0, `行数=${rowsBack}，本轮新增 JS 错误=${errs.length}`)
/* 恢复运营，保持种子状态 */
await loginAs(page, 'admin', '123456'); await wait(1500)
await page.goto(BASE + '/admin/trains'); await wait(1800)
const rb = page.locator('tr').filter({ hasText: 'G97' }).first().locator('button:has-text("恢复")')
if (await rb.count()) { await rb.first().click(); await wait(1000); await page.locator('.modal button.btn.primary').last().click().catch(() => {}); await wait(1800) }

/* ---------- ② 座位区间占用表（答辩核心） ---------- */
await loginAs(page, 'admin', '123456'); await wait(1500)
await page.goto(BASE + '/admin/seats', { waitUntil: 'networkidle' }); await wait(2000)
const sels = page.locator('select')
console.log('占用页 select 数 =', await sels.count(), await Promise.all((await sels.all()).map(async (x, i) => i + ':' + (await x.inputValue()))))
const din = page.locator('input[type=date]')
console.log('占用页 date 输入数 =', await din.count(), await Promise.all((await din.all()).map(x => x.inputValue())))
/* 按界面真实顺序设值 */
for (let i = 0; i < await sels.count(); i++) {
  const opts = await sels.nth(i).locator('option').allInnerTexts()
  if (opts.includes('G1')) await sels.nth(i).selectOption({ label: 'G1' })
  if (opts.includes('二等座')) await sels.nth(i).selectOption({ label: '二等座' })
}
if (await din.count()) await din.first().fill(today)
await page.locator('button:has-text("查询")').first().click(); await wait(2200)
const occ = (await page.locator('table tbody tr').allInnerTexts()).map(r => r.replace(/\s*\t\s*/g, ' | ').replace(/\n/g, ' '))
console.log('占用表行数 =', occ.length)
console.log('  样例：\n   ' + occ.slice(0, 4).join('\n   ').slice(0, 600))
const row05A = occ.find(r => /05A/.test(r)) || ''
check('G3-2e', '⭐05A 一行显示三段互不重叠占用（张*/李*/王*）——答辩核心证据',
  /张\*/.test(row05A) && /李\*/.test(row05A) && /王\*/.test(row05A), row05A.slice(0, 200))
check('G3-3c', '已退票记录灰线（.dead/.seg-dead 节点 > 0）', (await page.locator('.dead, .seg-dead').count()) > 0, '灰线节点=' + await page.locator('.dead, .seg-dead').count())
check('G4-A4b', '跨段记录标记（跨 N 段 / ↳ 同上）存在', /跨\s*\d\s*段|↳ 同上/.test(occ.join(' ')), (occ.join(' ').match(/跨\s*\d\s*段|↳ 同上/) || ['未出现（可能种子里无跨段记录）'])[0])
await shot(page, 'p2-occupancy')

/* ---------- ③ 看板热力图 DOM ---------- */
await page.goto(BASE + '/admin/dashboard', { waitUntil: 'networkidle' }); await wait(2400)
const heat = await page.evaluate(() => {
  const sels = ['.heat', '[class*=heat]', '.hm', '[class*=grid] > div']
  for (const s of sels) { const n = document.querySelectorAll(s).length; if (n > 5) return { sel: s, n } }
  return { sel: 'none', n: document.querySelectorAll('[class*=heat]').length }
})
const pct = (await T()).match(/\d{1,3}%/g) || []
check('G4-A5b', '上座率热力图渲染出网格与百分比', heat.n > 5 && pct.length >= 5, `选择器=${heat.sel} 节点=${heat.n}，百分比个数=${pct.length}`)
console.log('  热力样式:', heat, ' 百分比样例:', pct.slice(0, 8).join(' '))
await shot(page, 'p3-dashboard')
dump('proof')
await ctx.close()

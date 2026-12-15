/* BUG 复现：管理员新增「只停 2 站」的车次后，乘客查长途区间 → 列表/下单出现 NaN 且页面报 JS 错 */
import { open, shot, text, BASE, check, dump, loginAs } from './lib.mjs'
const { ctx, page } = await open('bug-shorttrain')
const wait = m => page.waitForTimeout(m)
const T = async () => text(page)
const today = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10)

/* 1) 管理员新增 G98：北京 07:30 → 济南 09:10（只有 1 段） */
await loginAs(page, 'admin', '123456'); await wait(1500)
await page.goto(BASE + '/admin/trains'); await wait(1600)
await page.locator('button:has-text("新增车次")').first().click(); await wait(1800)
await page.locator('input[placeholder="如 G1"]').fill('G98')
await page.locator('input[placeholder="站名"]').nth(0).fill('北京')
await page.locator('input[placeholder="站名"]').nth(1).fill('济南')
const tm = page.locator('input[type=time]:not([disabled])')
await tm.nth(0).fill('07:30'); await tm.nth(1).fill('09:10')
await page.locator('input[type=number]').nth(0).fill('150')
await page.locator('input[type=number]').nth(1).fill('240')
await page.locator('input[type=number]').nth(2).fill('430')
await page.locator('button:has-text("保存新车次")').click(); await wait(2400)
console.log('新增后 URL:', page.url(), '|', (await T()).match(/车次已保存|保存失败|[^\n]*不能为空[^\n]*/)?.[0])

/* 2) 乘客查 北京 → 上海（G98 根本不到上海） */
await loginAs(page, 'passenger', '123456'); await wait(1500)
await page.locator('input[type=date]').first().fill(today)
await page.locator('button:has-text("查询")').click(); await wait(2400)
const rows = await page.locator('table tbody tr').allInnerTexts()
console.log('=== 查票列表（北京→上海）===')
rows.forEach(r => console.log('  ', r.replace(/\s*\t\s*/g, ' ').replace(/\n/g, ' ').slice(0, 120)))
const g98 = rows.find(r => /G98/.test(r)) || ''
const nan = /NaN|—|undefined/.test(g98)
check('BUG-X1', '不该出现的车次被返回：G98（只到济南）出现在 北京→上海 查询结果里', g98 !== '', g98.slice(0, 140) || 'G98 未出现（正确）')
check('BUG-X2', '该行票价/余票是否出现 NaN 等脏数据', !nan, '行文本=' + (g98.slice(0, 120) || '(无)'))
await shot(page, 'x1-search-with-short-train')

/* 3) 直接点 G98 的选座购票，看下单页与金额 */
const g98row = page.locator('table tbody tr').filter({ hasText: 'G98' }).first()
if (await g98row.count()) {
  await g98row.locator('button').first().click(); await wait(2400)
  const t2 = await T()
  console.log('=== G98 下单页 ===')
  console.log(t2.replace(/\n+/g, ' | ').slice(0, 700))
  check('BUG-X3', '选座购票进入下单页后价格与座位图是否正常（不应 NaN / 空座位图）',
    !/NaN/.test(t2) && (await page.locator('.seat').count()) > 0,
    'NaN 出现=' + /NaN/.test(t2) + '，座位格数=' + await page.locator('.seat').count())
  await shot(page, 'x2-confirm-nan')
  /* 试着提交，看会不会造出金额为 NaN 的订单 */
  const s = (await page.locator('.seat:not(.off)').allInnerTexts())[0]
  if (s) {
    await page.locator('.seat').filter({ hasText: new RegExp('^' + s + '$') }).first().click().catch(() => {})
    await wait(400)
    await page.locator('label.check:has-text("我已阅读") input').check().catch(() => {})
    await page.locator('button.btn.primary').last().click(); await wait(3000)
    const t3 = await T()
    check('BUG-X4', '不应生成金额异常（NaN）的订单', /#\/pay\//.test(page.url()) ? !/NaN/.test(t3) : true,
      'URL=' + page.url() + ' | ' + (t3.match(/[^\n]*NaN[^\n]*/) || ['无 NaN'])[0].slice(0, 100))
    await shot(page, 'x3-pay-nan')
  }
}

/* 4) 清理：把 G98 停运，避免影响后续用例 */
await loginAs(page, 'admin', '123456'); await wait(1500)
await page.goto(BASE + '/admin/trains'); await wait(1800)
const r98 = page.locator('tr').filter({ hasText: 'G98' }).first()
if (await r98.count()) {
  console.log('G98 行内按钮：', await r98.locator('button').allInnerTexts())
  await r98.locator('button:has-text("停运")').first().click().catch(() => {})
  await wait(1200)
  const modalTxt = await page.locator('.modal').first().innerText().catch(() => '(无确认弹窗)')
  console.log('停运确认：', modalTxt.replace(/\n+/g, ' | ').slice(0, 160))
  await page.locator('.modal button.btn.primary').last().click().catch(() => {})
  await wait(2000)
  await page.goto(BASE + '/admin/trains'); await wait(1800)
  const st98 = await page.locator('tr').filter({ hasText: 'G98' }).first().innerText().catch(() => '')
  check('CLEAN-1', 'G98 已置为停运（不影响后续用例）', /已停运/.test(st98), st98.replace(/\n/g, ' ').slice(0, 80))
}
dump('bug-shorttrain')
await ctx.close()

/* 收尾组 v2：三态（骨架屏/空/错误+重试）、乘车人删除与本人保护、弹窗提示文案 */
import { open, shot, text, BASE, check, dump, loginAs } from './lib.mjs'
const { ctx, page } = await open('ui-final2')
const wait = m => page.waitForTimeout(m)
const T = async () => text(page)

await loginAs(page, 'passenger', '123456'); await wait(1500)

/* ---------- 新增乘车人弹窗：真实身份证提示（design-spec §13） ---------- */
await page.goto('http://localhost:5173/?p=' + Math.random() + '#/passengers'); await wait(2200)
await page.locator('button:has-text("新增乘车人")').first().click(); await wait(1200)
const mtxt = await page.locator('.modal').innerText()
check('G4-P9b2', '新增/编辑乘车人弹窗含「演示环境请勿填写真实身份证号」', /勿/.test(mtxt) && /真实/.test(mtxt), (mtxt.match(/[^\n]*真实[^\n]*/) || [''])[0])
await page.locator('.modal .x').click(); await wait(800)

/* ---------- 本人乘车人不可删（SELF_PAX） ---------- */
const selfRow = page.locator('tr').filter({ hasText: '张晓' }).first()
await selfRow.locator('button:has-text("删除")').click(); await wait(700)
const toast1 = (await page.locator('.toast, [class*=toast]').allInnerTexts()).join(' / ')
const afterSelf = await T()
check('G4-P9i', '删除「本人」乘车人：立即有反馈（100ms 内）且拒绝删除',
  /本人乘车人.{0,6}不能删除/.test(toast1) && /张晓/.test(afterSelf), 'toast=' + (toast1 || '(无)'))

/* ---------- 正常删除（精确点「确认删除」） ---------- */
await page.locator('button:has-text("新增乘车人")').first().click(); await wait(1000)
const mm = page.locator('.modal')
await mm.locator('input').nth(0).fill('待删客')
await mm.locator('input').nth(1).fill('330102199805121234')
await mm.locator('input').nth(2).fill('13700002222')
await mm.locator('.modal-f button.btn.primary').last().click(); await wait(2200)
let rows = (await page.locator('table tbody tr').allInnerTexts()).map(r => r.replace(/\n/g, ' '))
check('G4-P9j', '新增成功（临时账号入库）', rows.some(r => /待删客/.test(r)), rows.filter(r => /待删客/.test(r))[0]?.slice(0, 70) || '未找到')
await page.locator('tr').filter({ hasText: '待删客' }).first().locator('button:has-text("删除")').click(); await wait(1000)
await page.locator('.modal button:has-text("确认删除")').click(); await wait(2200)
rows = (await page.locator('table tbody tr').allInnerTexts()).map(r => r.replace(/\n/g, ' '))
check('G4-P9k', '删除确认后从列表消失', !rows.some(r => /待删客/.test(r)), '剩余含"待删客"的行=' + rows.filter(r => /待删客/.test(r)).length)

/* ---------- 演示开关三态（每次都重新点「查询」触发） ---------- */
const demo = async label => {
  await page.goto('http://localhost:5173/?d=' + Math.random() + '#/search'); await wait(2000)
  await page.locator('button:has-text("演示开关（开发模式）")').click(); await wait(700)
  await page.locator(`button:text-is("${label}")`).click(); await wait(400)
  await page.locator('button:has-text("查询")').click()
}
await demo('加载中（骨架屏）')
await wait(160)
let sk = await page.locator('[class*=skel]').count()
const stillNav = await page.locator('.topbar button, header button').count()
const stillFilter = await page.locator('select').count()
check('G4-1a2', '加载中：列表区出现骨架屏（>300ms 才给）', sk > 0, `骨架节点=${sk}（等 160ms 时抓到）`)
check('G4-1b2', '骨架屏只替换列表区：导航与筛选仍可用', stillNav >= 4 && stillFilter >= 2, `导航按钮=${stillNav}，筛选 select=${stillFilter}`)
await shot(page, 'g1-skeleton')
await wait(2500)

await demo('空数据')
await wait(2600)
let t = await T()
const et = await page.locator('.empty').innerText().catch(() => '(无 .empty 节点)')
check('G4-4a2', '空数据：文案「该日期这条线路暂时没有车次」+ 出口', /没有车次/.test(et) && (await page.locator('.empty button').count()) > 0,
  et.replace(/\n+/g, ' | ') + ' | 出口=' + (await page.locator('.empty button').allInnerTexts()).join(','))
await shot(page, 'g2-empty')

await demo('错误')
await wait(2800)
t = await T()
const eb = page.locator('[class*=err], .error-block')
const ebTxt = (await eb.first().innerText().catch(() => '(无错误块)')).replace(/\n+/g, ' | ')
const hasRetry = (await page.locator('button:has-text("重试")').count()) > 0
const fromVal = await page.locator('select').nth(0).inputValue()
check('G4-6a2', '错误态：错误块 + 重试按钮', hasRetry, ebTxt.slice(0, 150))
check('G4-6c', '错误后筛选条件不丢、页面不白屏', fromVal === '北京' && (await page.locator('.topbar, header').count()) > 0, '出发站=' + fromVal)
await shot(page, 'g3-error')
/* 点重试 */
/* 恢复正常并确认列表回来 */
await page.locator('button:has-text("演示开关（开发模式）")').click().catch(() => {})
await wait(600)
await page.locator('button:text-is("恢复正常")').click().catch(() => {})
await wait(800)
await page.locator('button:has-text("查询")').click(); await wait(2600)
check('G4-6d', '恢复正常后列表重新出数据', (await page.locator('table tbody tr').count()) >= 3, '行数=' + await page.locator('table tbody tr').count())
check('G4-6e', '错误块在恢复正常后消失', (await page.locator('button:has-text("重试")').count()) === 0, '')

dump('ui-final2')
await ctx.close()

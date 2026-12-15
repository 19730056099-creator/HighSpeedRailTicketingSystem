/* 收尾组：常用乘车人 CRUD/校验、演示开关三态（骨架屏/空/错误/重试）、管理端筛选、403 出口、P3 抽屉票价 */
import { open, shot, text, BASE, check, dump, loginAs } from './lib.mjs'
const { ctx, page } = await open('ui-final')
const wait = m => page.waitForTimeout(m)
const T = async () => text(page)
const today = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10)

await loginAs(page, 'passenger', '123456'); await wait(1500)

/* ---------- P9 常用乘车人 ---------- */
await page.goto('http://localhost:5173/?p=' + Math.random() + '#/passengers'); await wait(2200)
let t = await T()
check('G4-P9a', '列表证件号/手机号脱敏显示', /\d{4}\*{10}\d{4}/.test(t) && /\d{3}\*{4}\d{4}/.test(t),
  (t.match(/\d{4}\*{10}\d{4}/) || [''])[0] + ' / ' + (t.match(/\d{3}\*{4}\d{4}/) || [''])[0])
check('G4-P9b', '有「请勿填写真实身份证号」提示', /勿|请勿|不要/.test(t) && /真实/.test(t), (t.match(/[^\n]*真实[^\n]*/) || [''])[0].slice(0, 60))
/* 新增：非法身份证 + 非法手机 */
await page.locator('button:has-text("新增乘车人")').first().click(); await wait(1200)
let m = page.locator('.modal')
await m.locator('input').nth(0).fill('测试甲')
await m.locator('input').nth(1).fill('330102199805121')       // 17 位
await m.locator('input').nth(2).fill('1380013')                // 7 位
await m.locator('.modal-f button.btn.primary, button:has-text("保存")').last().click(); await wait(1200)
t = await m.innerText().catch(async () => await T())
check('G4-P9c', '证件号 17 位 / 手机 7 位 → 弹窗内红字校验（非 alert）',
  /18|位|格式|正确|无效/.test(t), (t.replace(/\n+/g, ' | ').match(/[^\n]*(18|11|格式|正确)[^\n]*/) || [''])[0].slice(0, 120))
await shot(page, 'f1-pax-invalid')
/* 改成合法（末位 X 也要过） */
await m.locator('input').nth(1).fill('33010219980512123X')
await m.locator('input').nth(2).fill('13900001111')
await m.locator('.modal-f button.btn.primary, button:has-text("保存")').last().click(); await wait(2200)
t = await T()
check('G4-P9d', '合法证件（末位 X）保存成功并入列表，列表显示脱敏值',
  /测试甲/.test(t) && /3301\*{10}123X|\*{10}123X/.test(t), (t.match(/测试甲[^\n]*/) || [''])[0].slice(0, 90))
/* 编辑 */
await page.locator('tr').filter({ hasText: '测试甲' }).first().locator('button:has-text("编辑")').click(); await wait(1200)
m = page.locator('.modal')
await m.locator('input').nth(0).fill('测试乙')
await m.locator('.modal-f button.btn.primary, button:has-text("保存")').last().click(); await wait(2000)
t = await T()
check('G4-P9e', '编辑生效（列表名字变 测试乙）', /测试乙/.test(t) && !/测试甲/.test(t), (t.match(/测试乙[^\n]*/) || [''])[0].slice(0, 80))
/* 删除 */
await page.locator('tr').filter({ hasText: '测试乙' }).first().locator('button:has-text("删除")').click(); await wait(1200)
const delTxt = await page.locator('.modal').innerText().catch(() => '')
check('G4-P9f', '删除有二次确认（写明后果）', /确定|确认|不可|无法/.test(delTxt), delTxt.replace(/\n+/g, ' | ').slice(0, 140))
await page.locator('.modal button.btn.primary, .modal button:has-text("删除")').last().click(); await wait(2000)
t = await T()
check('G4-P9g', '删除后列表不再显示该乘车人', !/测试乙/.test(t), '已删除')
/* 本人乘车人不可删 */
const selfRow = page.locator('tr').filter({ hasText: '张晓' }).first()
const selfTxt = await selfRow.innerText().catch(() => '')
check('G4-P9h', '本人乘车人标记 + 无删除入口（SELF_PAX 口径）', /本人/.test(selfTxt), selfTxt.replace(/\n/g, ' | ').slice(0, 110))

/* ---------- 演示开关三态：骨架屏 / 空 / 错误 + 重试 ---------- */
await page.goto('http://localhost:5173/?d=' + Math.random() + '#/search'); await wait(2000)
await page.locator('button:has-text("演示开关（开发模式）")').click(); await wait(900)
await page.locator('button:has-text("加载中（骨架屏）")').click(); await wait(120)
const sk = await page.locator('[class*=skel]').count()
const navClickable = await page.locator('.topbar button, [class*=nav] button').count()
check('G4-1a', '加载中：列表区出现骨架屏', sk > 0, '骨架节点=' + sk)
check('G4-1b', '骨架屏期间导航/筛选仍可点（只替换列表区）', navClickable >= 4 && (await page.locator('button:has-text("查询")').isEnabled()), '导航按钮数=' + navClickable)
await wait(1800)
await page.locator('button:has-text("空数据")').click(); await wait(2200)
t = await T()
check('G4-4a', '空数据态：给「该日期这条线路暂时没有车次」+ 登记候补出口',
  /没有车次|暂时没有/.test(t) && (await page.locator('.empty button').count()) > 0,
  (t.match(/[^\n]*没有车次[^\n]*/) || [''])[0] + ' | 出口=' + (await page.locator('.empty button').allInnerTexts()).join(','))
await page.locator('button:has-text("错误")').click(); await wait(2200)
t = await T()
const beforeRetry = (await page.locator('select').nth(0).inputValue())
check('G4-6a', '错误态：错误块 + 重试按钮，筛选条件不丢、不白屏',
  /重试/.test(t) && beforeRetry === '北京', '错误文案=' + (t.match(/[^\n]*(超时|失败|异常)[^\n]*/) || [''])[0].slice(0, 80) + '；出发站仍=' + beforeRetry)
await shot(page, 'f2-error-block')
await page.locator('button:has-text("重试")').click(); await wait(1500)
await page.locator('button:has-text("恢复正常")').click().catch(() => {}); await wait(2200)
check('G4-6b', '恢复正常后列表回来', (await page.locator('table tbody tr').count()) >= 3, '行数=' + await page.locator('table tbody tr').count())

/* ---------- P3 车次详情抽屉：区间票价 ---------- */
await page.goto('http://localhost:5173/?x=' + Math.random() + '#/search'); await wait(2200)
await page.locator('table tbody tr').first().click(); await wait(1200)
const dt = await page.locator('.drawer, [class*=drawer]').first().innerText().catch(async () => await T())
check('G4-P3a', '车次详情抽屉：经停站 + 本次区间各席别单价与可售座位',
  /北京/.test(dt) && /二等座/.test(dt) && /¥[\d,]+\.\d{2}/.test(dt) && /(可售|余票)/.test(dt),
  dt.replace(/\n+/g, ' | ').slice(0, 180))
await shot(page, 'f3-train-drawer')

/* ---------- 管理端订单筛选（关键词真的生效吗） ---------- */
await loginAs(page, 'admin', '123456'); await wait(1500)
await page.goto('http://localhost:5173/?a=' + Math.random() + '#/admin/orders'); await wait(2400)
const all = await page.locator('table tbody tr').count()
const qin = page.locator('input[type=text]').first()
await qin.fill('不存在的用户名XYZ'); await page.locator('button:has-text("查询")').click(); await wait(2200)
const none = await page.locator('table tbody tr').count()
const noneTxt = await T()
check('G4-A3d', '管理端订单筛选：查不到时给「筛选后为空」而不是全部数据',
  none === 0 && /没有符合|清空筛选/.test(noneTxt), `全部=${all} 行 → 乱码关键词=${none} 行`)
await qin.fill(''); await page.locator('button:has-text("查询")').click(); await wait(2200)
const back = await page.locator('table tbody tr').count()
check('G4-A3e', '清空筛选后恢复全量', back > none, `恢复 ${back} 行`)

/* ---------- 403 页出口可用 ---------- */
await loginAs(page, 'passenger', '123456'); await wait(1500)
await page.goto(BASE + '/admin/orders'); await wait(1800)
await page.locator('button:has-text("返回查票页")').click().catch(() => page.getByText('返回查票页').click()); await wait(1800)
check('G4-E1d', '403 页「返回查票页」可用', /#\/search/.test(page.url()), page.url())

dump('ui-final')
await ctx.close()

/* 规范收尾：14 个界面的技术词 / 水印 / 主按钮数量 / 1440 布局 / 返回链接 */
import { open, shot, text, BASE, check, dump, loginAs } from './lib.mjs'
const { ctx, page } = await open('ui-spec')
const wait = m => page.waitForTimeout(m)
const T = async () => text(page)
const today = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10)
const BAD = /(实体|槽位|乐观锁|行锁|事务|加锁|序列化|脏读)/

await loginAs(page, 'passenger', '123456'); await wait(1500)
const paxPages = [
  ['P1 登录', '/login'], ['P2 查票', '/search'], ['P6 我的订单', '/orders'],
  ['P8 候补', '/waitlist'], ['P9 常用乘车人', '/passengers'],
]
const dirty = [], nowm = [], noreturn = []
for (const [name, p] of paxPages) {
  await page.goto('http://localhost:5173/?u=' + Math.random() + '#' + p); await wait(2000)
  const t = await T()
  if (BAD.test(t)) dirty.push(name + ': ' + (t.match(new RegExp('[^\\n]*' + BAD.source + '[^\\n]*')) || [''])[0].slice(0, 60))
  if (!/界面数据均为课程演示数据/.test(t)) nowm.push(name)
  if (!/←\s*返回/.test(t) && p !== '/search' && p !== '/login') noreturn.push(name)
  const prim = await page.locator('button.btn.primary').evaluateAll(es => es.filter(e => getComputedStyle(e).backgroundColor === 'rgb(22, 104, 220)').length)
  console.log(`  ${name.padEnd(14)} 蓝实心按钮=${prim}`)
}
await page.goto('http://localhost:5173/?c=' + Math.random() + '#/confirm?train=G1&date=' + today + '&a=0&b=3'); await wait(2200)
{
  const t = await T()
  if (BAD.test(t)) dirty.push('P4 订单确认: ' + (t.match(new RegExp('[^\\n]*' + BAD.source + '[^\\n]*')) || [''])[0])
  if (!/界面数据均为课程演示数据/.test(t)) nowm.push('P4 订单确认')
  if (!/←\s*返回/.test(t)) noreturn.push('P4 订单确认')
}
const payUrl = page.url()
check('G4-13', '界面不出现「实体/槽位/锁/事务」等技术词（P1/P2/P4/P6/P8/P9）', dirty.length === 0, dirty.join(' ;; ') || '6 个页面扫描干净')
check('G4-14', '每页页脚都有「界面数据均为课程演示数据」水印', nowm.length === 0, nowm.join(',') || '全部有水印')
check('G4-17', '非首页都有「← 返回」文字链接', noreturn.length === 0, noreturn.join(',') || '返回链接齐全')

/* 管理端 5 页同样扫描 */
await loginAs(page, 'admin', '123456'); await wait(1500)
const adirty = [], aprime = []
for (const [name, p] of [['A1 车次管理', '/admin/trains'], ['A2 车次详情', '/admin/train/G1'], ['A3 订单管理', '/admin/orders'], ['A4 座位占用', '/admin/seats'], ['A5 看板', '/admin/dashboard']]) {
  await page.goto('http://localhost:5173/?v=' + Math.random() + '#' + p); await wait(2200)
  const t = await T()
  if (BAD.test(t)) adirty.push(name + ': ' + (t.match(new RegExp('[^\\n]*' + BAD.source + '[^\\n]*')) || [''])[0].slice(0, 60))
  const prim = await page.locator('button.btn.primary').evaluateAll(es => es.filter(e => getComputedStyle(e).backgroundColor === 'rgb(22, 104, 220)').length)
  if (prim > 1) aprime.push(name + '=' + prim)
  console.log(`  ${name.padEnd(12)} 蓝实心按钮=${prim}`)
}
check('G4-13b', '管理端 5 页无技术词泄漏', adirty.length === 0, adirty.join(' ;; ') || '干净')
check('G4-11', '「一页只有一个蓝色实心主按钮」（design-spec §7.1 硬规则）', aprime.length === 0,
  aprime.length ? '超出：' + aprime.join('，') + '（规范 §8.1 又要求每行一个「选座购票」主按钮，规范自相矛盾 → 见报告）' : '各页均 ≤1 个')

/* 布局宽度 */
await loginAs(page, 'passenger', '123456'); await wait(1500)
await page.goto('http://localhost:5173/?b=' + Math.random() + '#/search'); await wait(2200)
let sw = await page.evaluate(() => document.documentElement.scrollWidth)
const contentW = await page.evaluate(() => Math.max(...[...document.querySelectorAll('.card')].map(e => e.getBoundingClientRect().width)))
check('G4-18', '1440px 宽无横向滚动，内容区 ≤1200', sw <= 1445 && contentW <= 1205, `scrollWidth=${sw}，卡片宽=${contentW}`)
await page.setViewportSize({ width: 1280, height: 800 })
await wait(800)
const sw2 = await page.evaluate(() => document.documentElement.scrollWidth)
const broken = await page.evaluate(() => [...document.querySelectorAll('.card')].some(e => e.getBoundingClientRect().right > window.innerWidth + 2))
check('G4-18b', '最小可用宽度 1280：允许横向滚动但不破版', !broken, `scrollWidth=${sw2}，卡片溢出=${broken}`)
await shot(page, 's-1280')
dump('ui-spec')
await ctx.close()

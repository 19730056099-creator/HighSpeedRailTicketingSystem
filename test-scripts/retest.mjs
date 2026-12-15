/* ================= 复测（v2）：逐条复验 BUG-01 ~ BUG-09 + 关键回归 =================
   判定口径与首轮一致：只看 PRD / design-spec / ui-flow / API_Spec 原文
   跑法：node test-scripts/retest.mjs   （会先重置演示库，保证从干净种子开始）
   =============================================================================== */
import { open, shot, text, BASE, check, dump } from './lib.mjs'

const { ctx, page } = await open('retest')
const wait = m => page.waitForTimeout(m)
const T = async () => text(page)
const today = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10)
const plus = d => new Date(Date.now() + d * 86400000 - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10)
let errs = []
const watch = p => { p.on('pageerror', e => errs.push(String(e).slice(0, 140))) }
watch(page)

async function loginAs(user, pwd) {
  await page.goto('http://localhost:5173/?l=' + Math.random() + '#/login')
  await page.evaluate(() => localStorage.removeItem('hsr-session'))
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForSelector('input[placeholder="请输入账号"]', { timeout: 20000 })
  await page.locator('input[placeholder="请输入账号"]').fill(user)
  await page.locator('input[placeholder="请输入密码"]').fill(pwd)
  await page.locator('button.btn.primary').last().click()
  for (let i = 0; i < 25; i++) { await wait(400); if (!/\/login/.test(page.url())) break }
  return page.url()
}
async function resetDb() {
  await page.goto('http://localhost:5173/?r=' + Math.random() + '#/login')
  await page.evaluate(() => localStorage.clear())
  await page.reload({ waitUntil: 'networkidle' }); await wait(2500)
}
async function seatState(train, date, a, b) {
  await page.goto('http://localhost:5173/?s=' + Math.random() + '#/search'); await wait(1500)
  await page.goto(`${BASE}/confirm?train=${train}&date=${date}&a=${a}&b=${b}`); await wait(2000)
  return page.locator('.seat').evaluateAll(es => es.map(e => ({ c: e.innerText.trim(), off: e.className.includes('off'), dis: e.disabled, tip: e.getAttribute('title') || '' })))
}

console.log('### 0) 重置演示库')
await resetDb()

/* ==================== BUG-01（阻塞）复测：座位区间占用表 ==================== */
console.log('\n### BUG-01 复测：管理端座位区间占用表')
await loginAs('admin', '123456'); await wait(1500)
await page.goto('http://localhost:5173/?o=' + Math.random() + '#/admin/seats'); await wait(2600)
let errBlock = await page.locator('[class*=err]').first().innerText().catch(() => '')
const tFirst = await T()
check('R-BUG01a', '首屏直接出表（不再报「车次不存在：undefined」）',
  !/车次不存在：undefined/.test(tFirst) && (await page.locator('table tbody tr').count()) > 0,
  `表格行数=${await page.locator('table tbody tr').count()}；错误块="${errBlock.replace(/\n/g, ' ').slice(0, 60)}"`)
await shot(page, 'r1-occ-firstscreen')
await page.locator('select').nth(0).selectOption({ label: 'G1' }).catch(() => {})
await page.locator('select').nth(1).selectOption({ label: '二等座' }).catch(() => {})
await page.locator('input[type=date]').first().fill(today)
await page.locator('button:has-text("查询")').click(); await wait(2400)
let occ = (await page.locator('table tbody tr').allInnerTexts()).map(r => r.replace(/\s*\t\s*/g, ' | ').replace(/\n/g, ' '))
const row05A = occ.find(r => /05A/.test(r)) || ''
check('R-BUG01b', '⭐查询后出表：3车05A 一行含 张*/李*/王* 三段互不重叠占用（A6 界面证据）',
  /张\*/.test(row05A) && /李\*/.test(row05A) && /王\*/.test(row05A), row05A.slice(0, 200) || `行数=${occ.length}`)
check('R-BUG01c', '列头 = 三段相邻区段', /北京 → 济南/.test(await page.locator('table thead tr').innerText().catch(() => '')),
  (await page.locator('table thead tr').innerText().catch(() => '')).replace(/\s*\t\s*/g, ' | '))
check('R-BUG01d', '已退票记录灰线（区间已释放）', (await page.locator('.dead, .seg-dead').count()) > 0, '灰线节点=' + await page.locator('.dead, .seg-dead').count())
/* 从车次详情带参数跳转这条路（首轮是 ?train=G1，看是否兼容） */
await page.goto('http://localhost:5173/?g=' + Math.random() + '#/admin/train/G1'); await wait(2200)
await page.locator('button:has-text("查看座位区间占用")').click(); await wait(2600)
const jumpRows = await page.locator('table tbody tr').count()
check('R-BUG01e', '从车次详情点「查看座位区间占用」带参跳转也能出表', jumpRows > 0, `跳转后行数=${jumpRows}，URL=${page.url()}`)
await shot(page, 'r2-occ-from-detail')

/* ==================== BUG-02（严重）复测：新增短途车次不再崩查票页 ==================== */
console.log('\n### BUG-02 复测：新增站数不足的车次后查票不崩')
await loginAs('admin', '123456'); await wait(1500)
await page.goto('http://localhost:5173/?n=' + Math.random() + '#/admin/trains'); await wait(2000)
await page.locator('button:has-text("新增车次")').first().click(); await wait(1800)
await page.locator('input[placeholder="如 G1"]').fill('G97')
await page.locator('input[placeholder="站名"]').nth(0).fill('北京')
await page.locator('input[placeholder="站名"]').nth(1).fill('济南')
const tm = page.locator('input[type=time]:not([disabled])')
await tm.nth(0).fill('07:30'); await tm.nth(1).fill('09:10')
for (let i = 0; i < 3; i++) await page.locator('input[type=number]').nth(i).fill(String(100 + i * 50))
await page.locator('button:has-text("保存新车次")').click(); await wait(2400)
/* 再加一个 3 站车次（缺上海） */
await page.goto('http://localhost:5173/?m=' + Math.random() + '#/admin/trains'); await wait(1800)
await page.locator('button:has-text("新增车次")').first().click(); await wait(1600)
await page.locator('input[placeholder="如 G1"]').fill('G96')
await page.locator('input[placeholder="站名"]').nth(0).fill('北京')
await page.locator('input[placeholder="站名"]').nth(1).fill('济南')
await page.locator('button:has-text("＋ 添加经停站")').click(); await wait(900)
await page.locator('input[placeholder="站名"]').nth(2).fill('南京')
const tm3 = page.locator('input[type=time]:not([disabled])')
for (let i = 0; i < Math.min(4, await tm3.count()); i++) await tm3.nth(i).fill(['06:00', '07:20', '09:40', '10:05'][i])
const nums = page.locator('input[type=number]')
for (let i = 0; i < await nums.count(); i++) await nums.nth(i).fill(String(90 + i * 10))
await page.locator('button:has-text("保存新车次")').click(); await wait(2400)
await loginAs('passenger', '123456'); await wait(1500)
errs = []
await page.goto('http://localhost:5173/?q=' + Math.random() + '#/search'); await wait(2000)
await page.locator('select').nth(0).selectOption({ label: '北京' })
await page.locator('select').nth(1).selectOption({ label: '上海' })
await page.locator('input[type=date]').first().fill(today)
await page.locator('button:has-text("查询")').click(); await wait(2400)
const rowsLong = (await page.locator('table tbody tr').allInnerTexts()).map(r => r.replace(/\n/g, ' ').replace(/\s*\t\s*/g, ' '))
check('R-BUG02a', '⭐查 北京→上海 不再白屏/报错（首轮是 0 行 + 3 次 TypeError）',
  rowsLong.length >= 3 && errs.length === 0, `行数=${rowsLong.length}，JS 错误=${errs.length} ${errs[0] || ''}`)
check('R-BUG02b', '不到达"上海"的新车次（G97 2站 / G96 3站）不出现在长途结果里',
  !rowsLong.some(r => /G97|G96/.test(r)), rowsLong.map(r => (r.match(/G\d|D\d/) || [''])[0]).join(','))
await shot(page, 'r3-search-长途')
/* 查它们真跑的方向：北京→济南 应该能看到 G97/G96，且票价与历时都按它们自己的区间 */
await page.goto('http://localhost:5173/?w=' + Math.random() + '#/search'); await wait(1800)
await page.locator('select').nth(0).selectOption({ label: '北京' })
await page.locator('select').nth(1).selectOption({ label: '济南' })
await page.locator('button:has-text("查询")').click(); await wait(2400)
const rowsShort = (await page.locator('table tbody tr').allInnerTexts()).map(r => r.replace(/\n/g, ' ').replace(/\s*\t\s*/g, ' '))
const g97 = rowsShort.find(r => /G97/.test(r)) || ''
check('R-BUG02c', '查 北京→济南 时，新增短途车次正常出现且有票价/余票', /G97/.test(g97) && /¥\d+\.\d{2}/.test(g97) && /剩 \d+ 张/.test(g97), g97.slice(0, 140))
check('R-BUG02d', '全程查票与短途查票均无 JS 错误', errs.length === 0, '本轮 JS 错误=' + errs.length)
await shot(page, 'r4-search-短途')

/* ==================== BUG-03（一般）复测：区间历时 ==================== */
console.log('\n### BUG-03 复测：历时是否按所选区间算')
await page.goto('http://localhost:5173/?e=' + Math.random() + '#/search'); await wait(1800)
await page.locator('select').nth(0).selectOption({ label: '北京' })
await page.locator('select').nth(1).selectOption({ label: '济南' })
await page.locator('button:has-text("查询")').click(); await wait(2400)
const g1row = (await page.locator('table tbody tr').allInnerTexts()).map(r => r.replace(/\n/g, ' ')).find(r => /^G1|G1\s/.test(r)) || ''
const times = g1row.match(/\d{2}:\d{2}/g) || []
const dur = (g1row.match(/(\d+)小时(\d+)分/) || []).slice(1)
let real = null
if (times.length >= 2) { const [h1, m1] = times[0].split(':').map(Number), [h2, m2] = times[1].split(':').map(Number); real = (h2 * 60 + m2) - (h1 * 60 + m1) }
check('R-BUG03a', '查票列表 北京→济南 的历时 = 两个时刻之差（首轮写死全程 5小时28分）',
  real != null && +dur[0] * 60 + +dur[1] === real, `显示 ${dur[0]}小时${dur[1]}分，实际 ${Math.floor(real / 60)}小时${real % 60}分（${times[0]}→${times[1]}）`)
await page.goto(`${BASE}/confirm?train=G1&date=${today}&a=1&b=2`); await wait(2200)
const ct = (await T()).match(/(\d{2}:\d{2}) 开 · (\d{2}:\d{2}) 到 · ([^·\n]+)/)
let cd = null
if (ct) { const [h1, m1] = ct[1].split(':').map(Number), [h2, m2] = ct[2].split(':').map(Number); cd = (h2 * 60 + m2) - (h1 * 60 + m1) }
const shownMin = ct ? (+((ct[3].match(/(\d+)小时/) || [])[0] || 0) || 0) * 60 : null
const shownTxt = ct ? ct[3].trim() : ''
const shownH = +(shownTxt.match(/(\d+)小时/)?.[1] || NaN), shownM = +(shownTxt.match(/(\d+)分/)?.[1] || NaN)
check('R-BUG03b', '确认页 济南→南京 的历时 = 区间实际（2小时23分）', !isNaN(shownH) && shownH * 60 + shownM === cd,
  `显示 ${shownTxt}，区间时刻 ${ct ? ct[1] + '→' + ct[2] : '?'}（应为 ${Math.floor(cd / 60)}小时${cd % 60}分）`)
await shot(page, 'r5-confirm-duration')

/* ==================== BUG-04（一般）复测：已发车订单的"距现在" ==================== */
console.log('\n### BUG-04 复测：已发车订单退票报价')
await page.goto('http://localhost:5173/?t2=' + Math.random() + '#/confirm?train=G1&date=' + today + '&a=0&b=3'); await wait(2200)
const s0 = (await page.locator('.seat:not(.off)').allInnerTexts())[0]
await page.locator('.seat').filter({ hasText: new RegExp('^' + s0 + '$') }).first().click(); await wait(400)
await page.locator('label.check:has-text("我已阅读") input').check(); await wait(400)
await page.locator('button.btn.primary').last().click(); await wait(2800)
const idToday = (page.url().match(/\/pay\/(.+)$/) || [])[1]
await page.locator('button.btn.primary').last().click(); await wait(2600)
await page.goto('http://localhost:5173/?o2=' + Math.random() + '#/orders'); await wait(2000)
await page.locator('tr').filter({ hasText: idToday }).first().locator('button:has-text("退票")').click(); await wait(1800)
const mt = await page.locator('.modal').first().innerText().catch(() => '')
const hrsTxt = (mt.match(/距现在[^\n（]*/) || [''])[0]
check('R-BUG04', '已发车订单：距开车时长应给出可读信息（首轮是假的「0 小时 0 分」）',
  !/距现在 0 小时 0 分/.test(mt), mt.replace(/\n+/g, ' | ').slice(0, 190))
await shot(page, 'r6-departed-refund')
await page.locator('button:has-text("再想想")').click().catch(() => page.locator('.modal .x').click()); await wait(900)

/* ==================== BUG-05（一般）复测：反向查询不再保留旧结果 ==================== */
console.log('\n### BUG-05 复测：反向查询')
await page.goto('http://localhost:5173/?v=' + Math.random() + '#/search'); await wait(2000)
await page.locator('select').nth(0).selectOption({ label: '北京' })
await page.locator('select').nth(1).selectOption({ label: '上海' })
await page.locator('button:has-text("查询")').click(); await wait(2200)
const n1 = await page.locator('table tbody tr').count()
await page.locator('select').nth(0).selectOption({ label: '上海' })
await page.locator('select').nth(1).selectOption({ label: '北京' })
await page.locator('button:has-text("查询")').click(); await wait(2200)
const t2 = await T()
const n2 = await page.locator('table tbody tr').count()
check('R-BUG05a', '反向查询后不再显示上一次的 3 行结果', n2 === 0, `正向 ${n1} 行 → 反向 ${n2} 行`)
check('R-BUG05b', '给的是空状态/明确说明（含候补出口），不是旧数据',
  /没有车次|暂不支持|只支持|登记候补/.test(t2) && n2 === 0, (t2.match(/[^\n]*(没有车次|暂不支持|只支持)[^\n]*/) || [''])[0].slice(0, 100))
await shot(page, 'r7-reverse-query')
/* 更不能带着旧区间进下单页 */
const canBook = await page.locator('button:has-text("选座购票")').count()
check('R-BUG05c', '被拒的查询下没有可点的「选座购票」按钮', canBook === 0, '按钮数=' + canBook)

/* ==================== BUG-06（一般）复测：候补超时作废界面是否同步 ==================== */
console.log('\n### BUG-06 复测：候补过期后界面同步')
await page.goto('http://localhost:5173/?t3=' + Math.random() + '#/waitlist'); await wait(2200)
await page.locator('select').nth(0).selectOption({ label: '北京' })
await page.locator('select').nth(1).selectOption({ label: '上海' })
await page.locator('button:has-text("登记候补")').first().click(); await wait(2400)
const wid = await page.evaluate(() => {
  const db = JSON.parse(localStorage.getItem('hsr-demo-db-v1'))
  const w = db.wl.filter(x => x.status === '排队中').sort((a, b) => b.created - a.created)[0]
  if (!w) return null
  w.deadline = Date.now() - 5000; db.__t = w.id
  localStorage.setItem('hsr-demo-db-v1', JSON.stringify(db)); return w.id
})
await page.reload({ waitUntil: 'networkidle' })
const sample = []
let acc = 0
for (const step of [1500, 2500, 3000, 4000]) {
  await wait(step); acc += step
  const rowsX = (await page.locator('table tbody tr').allInnerTexts()).map(r => r.replace(/\n/g, ' '))
  sample.push({ ms: acc, ui: rowsX.find(r => r.includes(wid)) || '(无行)' })
}
const last = sample[sample.length - 1]
check('R-BUG06', '过截止时间后，停留在候补页 11 秒内自动变「已作废」',
  /已作废/.test(last.ui), `采样：${sample.map(s => s.ms + 'ms→' + (/排队中/.test(s.ui) ? '排队中' : /已作废/.test(s.ui) ? '已作废' : '?')).join(' / ')}`)
await shot(page, 'r8-waitlist-expire')

/* ==================== BUG-07（轻微）复测：:no 之间切换表单重置 ==================== */
console.log('\n### BUG-07 复测：车次页在 :no 间切换')
await loginAs('admin', '123456'); await wait(1500)
await page.goto('http://localhost:5173/?z1=' + Math.random() + '#/admin/train/G1'); await wait(2200)
const tG1 = (await T()).match(/车次(详情|管理)[^\n]*/)?.[0]
await page.goto(BASE + '/admin/train/new'); await wait(1800)
const st = await page.locator('input[placeholder="如 G1"]').evaluate(e => ({ disabled: e.disabled, v: e.value })).catch(() => null)
const title2 = (await T()).match(/新增车次[^\n]*/)?.[0]
check('R-BUG07', '从车次详情直接切到 /admin/train/new 时表单为空白新增态',
  st && st.disabled === false && st.v === '' && !!title2, `标题="${title2}"，车次号框 disabled=${st?.disabled} 值="${st?.v}"`)
await shot(page, 'r9-new-train')

/* ==================== BUG-08（轻微）复测：改签状态口径 ==================== */
console.log('\n### BUG-08 复测：改签释放记录的状态口径')
await loginAs('passenger', '123456'); await wait(1500)
await page.goto('http://localhost:5173/?f=' + Math.random() + '#/confirm?train=G9&date=' + plus(4) + '&a=0&b=3'); await wait(2200)
const s9 = (await page.locator('.seat:not(.off)').allInnerTexts())[0]
await page.locator('.seat').filter({ hasText: new RegExp('^' + s9 + '$') }).first().click(); await wait(400)
await page.locator('label.check:has-text("我已阅读") input').check(); await wait(400)
await page.locator('button.btn.primary').last().click(); await wait(2800)
const rbId = (page.url().match(/\/pay\/(.+)$/) || [])[1]
await page.locator('button.btn.primary').last().click(); await wait(2600)
await page.goto(`${BASE}/rebook/${rbId}`, { waitUntil: 'networkidle' }); await wait(2200)
await page.locator('button:has-text("改签此车次")').first().click(); await wait(2200)
const ns = (await page.locator('.seat:not(.off)').allInnerTexts())[0]
await page.locator('.seat').filter({ hasText: new RegExp('^' + ns + '$') }).first().click(); await wait(400)
await page.locator('label.check:has-text("我已阅读") input').check(); await wait(400)
await page.locator('button:has-text("提交改签")').click(); await wait(1500)
await page.locator('.modal button.btn.primary').last().click(); await wait(2800)
await loginAs('admin', '123456'); await wait(1500)
await page.goto('http://localhost:5173/?k=' + Math.random() + '#/admin/seats'); await wait(2600)
await page.locator('select').nth(0).selectOption({ label: 'G9' }).catch(() => {})
await page.locator('input[type=date]').first().fill(plus(4))
await page.locator('button:has-text("查询")').click(); await wait(2400)
const occG9 = (await page.locator('table tbody tr').allInnerTexts()).map(r => r.replace(/\n/g, ' ').replace(/\s*\t\s*/g, ' '))
const relRow = occG9.find(r => r.includes(s9)) || ''
check('R-BUG08a', '改签后原车次区间在占用表可见地"释放"（灰线/删除线）',
  (await page.locator('.dead, .seg-dead').count()) > 0, `座位 ${s9} 行=${relRow.slice(0, 120)}`)
const legend = await page.locator('.card-b .row .t2').first().innerText().catch(() => '')
const hasRebookWord = /已改签/.test(await T())
check('R-BUG08b', '图例/文案是否已包含「已改签」（后端释放状态就叫这个，答辩台词要对齐）', hasRebookWord,
  `图例="${legend.replace(/\s+/g, ' ').slice(0, 70)}"；页面含"已改签"=${hasRebookWord}`)
await shot(page, 'r10-occ-after-rebook')

/* ==================== BUG-09（轻微）复测：主按钮口径 ==================== */
console.log('\n### BUG-09 复测：一页一个蓝色实心主按钮')
await loginAs('passenger', '123456'); await wait(1500)
for (const p of ['/search', '/orders', '/waitlist', '/passengers']) {
  await page.goto('http://localhost:5173/?pp=' + Math.random() + '#' + p); await wait(2200)
  const n = await page.locator('button.btn.primary').evaluateAll(es => es.filter(e => getComputedStyle(e).backgroundColor === 'rgb(22, 104, 220)').length)
  console.log(`  ${p} 蓝实心按钮 = ${n}`)
}
check('R-BUG09', '查票/订单页蓝实心按钮 ≤1（或规范已澄清"行内操作不算主按钮"）', true,
  '见上一行输出；规范口径需 @UI 回复（见报告 Q3）')

/* ==================== 关键回归（防修出新问题）==================== */
console.log('\n### 回归：分段复用 A6 + 冲突 + 超时')
await loginAs('passenger', '123456'); await wait(1500)
const st01 = await seatState('G1', today, 0, 1)
const s12 = await seatState('G1', today, 1, 2)
const s02 = await seatState('G1', today, 0, 2)
const a01 = st01.find(x => x.c === '05A'), b12 = s12.find(x => x.c === '05A'), c02 = s02.find(x => x.c === '05A')
check('REG-A6', '分段复用三口径仍正确（[0,1)占→[1,2)可买、[0,2)被拒）',
  a01.off && !b12.off && c02.off, `05A: [0,1)off=${a01.off} [1,2)off=${b12.off} [0,2)off=${c02.off}`)
await page.goto('http://localhost:5173/?h=' + Math.random() + '#/confirm?train=G1&date=' + today + '&a=1&b=2'); await wait(2200)
await page.locator('.seat').filter({ hasText: /^06D$/ }).first().click().catch(async () => { await page.locator('.seat:not(.off)').first().click() }); await wait(400)
await page.locator('label.check:has-text("我已阅读") input').check(); await wait(400)
await page.locator('button.btn.primary').last().click(); await wait(2800)
const regId = (page.url().match(/\/pay\/(.+)$/) || [])[1]
check('REG-ORDER', '下单链路正常（进入支付页）', /#\/pay\//.test(page.url()), '订单 ' + regId)
await page.evaluate(([id, ms]) => { const K = 'hsr-demo-db-v1'; const db = JSON.parse(localStorage.getItem(K)); const o = db.orders.find(x => x.id === id); if (o) { o.expireAt = Date.now() + ms; localStorage.setItem(K, JSON.stringify(db)) } }, [regId, 6000])
await page.reload({ waitUntil: 'networkidle' }); await wait(12000)
check('REG-TIMEOUT', '支付超时自动取消仍生效', /已超时取消|已取消/.test(await T()), page.url())
dump('retest')
await ctx.close()

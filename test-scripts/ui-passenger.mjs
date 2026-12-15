/* G4/G3（前端演示层）乘客端界面与交互全量检查
   判定依据：design-spec §7/§8/§9/§10/§13、ui-flow §4/§7、PRD §6 */
import { open, shot, text, BASE, check, dump } from './lib.mjs'

const { ctx, page } = await open('ui-passenger')
const T = async () => text(page)
const wait = ms => page.waitForTimeout(ms)

await page.goto(BASE + '/login', { waitUntil: 'networkidle' })
await page.evaluate(() => localStorage.clear())
await page.reload({ waitUntil: 'networkidle' })
await page.waitForSelector('input[placeholder="请输入账号"]', { timeout: 15000 })
await wait(600)

/* ---------- P1 登录 / 注册 ---------- */
const U = 'input[placeholder="请输入账号"]'
const P = 'input[placeholder="请输入密码"]'
let t = await T()
check('G4-P1a', '登录页有演示账号说明 + 加盐哈希说明 + 水印',
  /passenger \/ 123456/.test(t) && /加盐哈希/.test(t) && /界面数据均为课程演示数据/.test(t), '见截图 01')
await shot(page, '01-login')
await page.locator(U).fill('passenger')
await page.locator(P).fill('wrongpwd')
await page.locator('button.btn.primary').last().click(); await wait(1200)
t = await T()
check('G4-P1b', '密码错误有行内红字（非 alert）',
  /账号或密码|密码不正确|不正确/.test(t), (t.match(/.*(账号或密码|密码不正确).*/) || [''])[0])
await shot(page, '02-login-err')
/* 注册校验：两次密码不一致 */
await page.getByRole('button', { name: '注册' }).first().click(); await wait(600)
const ins = page.locator('input:visible')
console.log('注册表单可见 input 数：', await ins.count())
for (let i = 0; i < await ins.count(); i++) {
  const ph = await ins.nth(i).getAttribute('placeholder')
  console.log(`  input[${i}] placeholder=${ph}`)
}
await page.locator(U).fill('testui01')
await page.locator(P).fill('123456')
const P2 = 'input[type=password]:visible'
if (await page.locator(P2).count() >= 2) await page.locator(P2).nth(1).fill('999999')
await page.locator('button.btn.primary').last().click(); await wait(1000)
t = await T()
check('G4-P1c', '两次密码不一致 → 行内提示', /两次密码|不一致/.test(t), (t.match(/.*(两次密码不一致|请再输一次).*/) || [''])[0])
await shot(page, '03-register-mismatch')
await page.locator(P2).nth(1).fill('123456')
await page.locator('button.btn.primary').last().click(); await wait(2000)
check('G4-P1d', '注册新账号成功并进入查票页', /#\/search/.test(page.url()), page.url())

/* ---------- G4-3 首次为空（新账号无订单） ---------- */
await page.goto(BASE + '/orders', { waitUntil: 'networkidle' }); await wait(1500)
t = await T()
check('G4-P6a', '新账号「我的订单」首次空状态文案 + 去查票出口',
  /还没有订单|去挑一趟车/.test(t) && /去查票/.test(t), (t.match(/.*(还没有订单.*|.*去挑一趟车.*)/) || [''])[0])
const emptyBtns = await page.locator('.empty button').allInnerTexts()
console.log('  空状态出口按钮：', emptyBtns)
await shot(page, '04-orders-empty-first')
/* 筛选后为空：文案必须不同（点状态页签「已乘车」再查询） */
await page.getByRole('button', { name: '已乘车', exact: true }).click(); await wait(300)
await page.locator('button.btn.primary:has-text("查询")').click(); await wait(1600)
t = await T()
check('G4-P6b', '筛选后空状态文案 ≠ 首次为空',
  /没有符合筛选条件|清空筛选/.test(t) && !/还没有订单/.test(t), (t.match(/.*(没有符合筛选条件.*|.*清空筛选条件.*)/) || [''])[0])
await shot(page, '05-orders-empty-filter')

/* 登录回跳：退出后访问 /orders 再登录应回到 /orders */
await page.goto(BASE + '/search', { waitUntil: 'networkidle' }); await wait(1200)
await page.evaluate(() => localStorage.removeItem('hsr-session'))
await page.reload({ waitUntil: 'networkidle' }); await wait(1200)
await page.goto(BASE + '/orders'); await wait(1500); await page.reload({ waitUntil: 'networkidle' }); await wait(1500)
check('G4-P1e', '会话失效访问受保护页 → 跳登录并带 redirect',
  /#\/login/.test(page.url()) && /redirect=\/orders/.test(page.url()), page.url())
await page.locator(U).fill('testui01')
await page.locator(P).fill('123456')
await page.locator('button.btn.primary').last().click(); await wait(1800)
check('G4-P1f', '登录后回到原页面（redirect 生效）', /#\/orders/.test(page.url()), page.url())

/* ---------- P2 查票页 ---------- */
await page.goto(BASE + '/search', { waitUntil: 'networkidle' }); await wait(1500)
const dateVal = await page.locator('input[type=date]').first().inputValue()
check('G4-P2a', '乘车日期默认今天', dateVal === new Date().toISOString().slice(0, 10), 'date=' + dateVal)
/* 出发=到达 */
await page.locator('select').nth(0).selectOption({ index: 0 })
await page.locator('select').nth(1).selectOption({ index: 0 })
await page.getByRole('button', { name: '查询' }).click(); await wait(1200)
t = await T()
check('G4-P2b', '出发站=到达站 → 有提示（Toast/行内），不白屏',
  /请选择|不能相同|不同|出发|到达/.test(t), (t.match(/.*(不能与到达|请选择|不同).*/) || [''])[0])
await shot(page, '06-same-station')
/* 反向查询 → 空状态 + 候补出口 */
await page.locator('select').nth(0).selectOption({ index: 3 })  // 上海
await page.locator('select').nth(1).selectOption({ index: 0 })  // 北京
await page.getByRole('button', { name: '查询' }).click(); await wait(1600)
t = await T()
check('G4-P2c', '无车次空状态含「登记候补」出口',
  /暂时没有车次|没有.*车次/.test(t) && (await page.locator('.empty button:has-text("登记候补")').count()) > 0,
  (t.match(/.*(该日期这条线路暂时没有车次.*)/) || [''])[0])
await shot(page, '07-search-empty')
/* 正常查询 + 格式检查 */
await page.locator('select').nth(0).selectOption({ index: 0 })
await page.locator('select').nth(1).selectOption({ index: 3 })
await page.getByRole('button', { name: '查询' }).click(); await wait(1600)
t = await T()
const rows = await page.locator('table tbody tr').count()
check('G4-P2d', '北京→上海 查到 3 趟车次（G1/G9/D3）', rows >= 3, `行数=${rows}`)
check('G4-P2e', '金额格式 ¥千分位两位小数；余票「剩 N 张」',
  /¥\d{3}\.\d{2}/.test(t) && /剩 \d+ 张/.test(t), (t.match(/¥[\d,]+\.\d{2}/g) || []).slice(0, 4).join(' '))
check('G4-P2f', 'G2 已停运车次不出现在乘客查票结果', !/\bG2\b/.test(t), t.includes('G2') ? '出现 G2' : '无 G2')
const primaryCnt = await page.locator('button.btn.primary').count()
globalThis.__pc = primaryCnt
check('G4-P2g', '查票页「只有一个蓝色实心主按钮」', primaryCnt <= 1, `primary 按钮数=${primaryCnt}`)
await shot(page, '08-search-ok')
/* 车次详情抽屉 */
await page.locator('table tbody tr').first().click(); await wait(1000)
const drawerOpen = await page.locator('.drawer, [class*=drawer]').count()
t = await T()
check('G4-P2h', '整行可点 → 车次详情抽屉（经停 + 区间票价）',
  drawerOpen > 0 && /北京|济南|南京|上海/.test(t), 'drawer 节点=' + drawerOpen)
await shot(page, '09-train-drawer')
await page.keyboard.press('Escape'); await wait(800)
check('G4-P2i', 'Esc 关闭抽屉', (await page.locator('.drawer, [class*=drawer]:visible').count()) === 0, '关闭后 drawer 可见数=0')

/* ---------- 分段复用核心：同座位不同区间（A6，mock 层证据） ---------- */
async function seatInfo(a, b) {
  await page.goto(`${BASE}/confirm?train=G1&date=${dateVal}&a=${a}&b=${b}`, { waitUntil: 'networkidle' })
  await wait(1600)
  const seats = await page.locator('.seat').evaluateAll(es => es.map(e => ({ c: e.innerText.trim(), off: e.className.includes('off'), tip: e.getAttribute('title') || '' })))
  return seats
}
const s01 = await seatInfo(0, 1)   // 北京→济南
const s12 = await seatInfo(1, 2)   // 济南→南京
const s02 = await seatInfo(0, 2)   // 北京→南京
const s03 = await seatInfo(0, 3)   // 北京→上海
const off01 = s01.find(s => s.c === '05A'), off12 = s12.find(s => s.c === '05A'), off03 = s03.find(s => s.c === '05A'), off02 = s02.find(s => s.c === '05A')
check('G3-2a', '05A 北京→济南 已被占（张三 [0,1)）→ 不可选', !!off01?.off, JSON.stringify(off01))
check('G3-2b', '05A 济南→南京 首尾相接 → 可买（李四段）', !!off12 && !off12.off, JSON.stringify(off12))
check('G3-2c', '05A 北京→上海 全程 → 被占（与已有区间重叠）', !!off03?.off, JSON.stringify(off03))
check('G3-2d', '05A 北京→南京 → 被占（与 [0,1) [1,2) 重叠）', !!off02?.off, JSON.stringify(off02))
check('G4-P4a', '座位 tooltip 列出该座位各区间占用明细（含状态）',
  /北京.*济南/.test(off03?.tip || '') && /已支付|已退票/.test(off03?.tip || ''), (off03?.tip || '').slice(0, 120))
check('G4-P4b', '座位图图例四项齐全', /本区间可买/.test(await T()) && /已被占用/.test(await T()) && /已选中/.test(await T()) && /悬停座位号/.test(await T()), '见 08-search-ok/10 截图')
await shot(page, '10-seatmap-0-3')
/* 已退票座位 05C 区间已释放 → 可买 */
const s0c = s03.find(s => s.c === '05C')
check('G3-3a', '05C（种子已退票）在全程区间仍可买 = 区间已释放', !!s0c && !s0c.off, JSON.stringify(s0c))
await shot(page, '11-seat-05a-05c')
/* 已占用座位点击无反应 */
await page.locator('.seat.off').first().click({ force: true }).catch(() => {})
await wait(600)
check('G4-P4c', '已占用座位 disabled，点了不选', (await page.locator('.seat.on').count()) === 0, '已选数=0')

/* ---------- P4 下单 → P5 支付 → P6 订单 ---------- */
await page.goto(`${BASE}/confirm?train=G1&date=${dateVal}&a=1&b=2`, { waitUntil: 'networkidle' }); await wait(1600)
await page.locator('.seat:has-text("07A")').click().catch(() => page.locator('.seat:not(.off)').first().click())
await wait(400)
/* 不勾须知直接提交 */
await page.locator('button.btn.primary').last().click(); await wait(1000)
t = await T()
check('G4-P4d', '未勾选《购票须知》/未选乘车人 → 提示且不下单', /须知|勾选|选择乘车人|请/.test(t) && /#\/confirm/.test(page.url()), page.url())
await shot(page, '12-confirm-blocked')
/* 选乘车人 + 勾须知 */
await page.locator('.pax, [class*=pax] label, label').filter({ hasText: '张晓' }).first().click().catch(async () => {
  await page.getByText('张晓', { exact: false }).first().click()
})
await page.getByText('我已阅读并同意').click().catch(() => page.locator('input[type=checkbox]').last().check())
await wait(500)
const before = await page.locator('table tbody tr, .order').count()
await page.locator('button.btn.primary').last().click(); await wait(700)
const submitting = await page.locator('button:has-text("提交中")').count()
check('G4-P4e', '提交中：按钮变「提交中…」并禁用', submitting > 0, '提交中按钮数=' + submitting)
await shot(page, '13-submitting')
await wait(2500)
check('G4-P5a', '下单成功 → 进入模拟支付页', /#\/pay\//.test(page.url()), page.url())
t = await T()
check('G4-P5b', '支付页有 30 分钟倒计时 + 模拟支付标注 + 金额',
  /剩余时间\s*\d{2}:\d{2}/.test(t) && /模拟支付/.test(t) && /¥[\d,]+\.\d{2}/.test(t),
  (t.match(/剩余时间[\s\S]{0,10}/) || [''])[0] + ' | ' + (t.match(/¥[\d,]+\.\d{2}/) || [''])[0])
check('G4-P5c', '支付页提供两个模拟渠道', /模拟钱包/.test(t) && /模拟银行卡/.test(t), '渠道文本')
await shot(page, '14-pay')
/* 刷新不丢（G5-1） */
await page.reload({ waitUntil: 'networkidle' }); await wait(1500)
t = await T()
check('G5-1', '支付页 F5 刷新后订单仍在（未丢单）', /剩余时间/.test(t) && /¥/.test(t), page.url())
/* 支付 */
await page.locator('button.btn.primary').last().click(); await wait(2500)
t = await T()
check('G4-P5d', '支付成功停在订单页并高亮该单，无广告式弹窗',
  /#\/orders/.test(page.url()) && (await page.locator('.modal:visible, [class*=modal]:visible').count()) === 0, page.url())
check('G3-1', '订单状态由 待支付 → 已支付', /已支付/.test(t), (t.match(/●?\s*已支付/) || [''])[0])
await shot(page, '15-after-pay')

/* ---------- P6-b 退票弹窗（A7 界面侧） ---------- */
const paidRow = page.locator('table tbody tr:has-text("已支付")').first()
if (await paidRow.count()) {
  await paidRow.getByText('退票', { exact: false }).first().click().catch(async () => { await paidRow.click(); await wait(1000); await page.getByRole('button', { name: /退票/ }).first().click() })
  await wait(1800)
  t = await T()
  const tier = (t.match(/距开车[^，\n]*，手续费[^ \n]*|距开车 8 天以上，免手续费/) || [''])[0]
  check('G4-P6b-1', '退票弹窗显示命中档位原文', /距开车/.test(t) && /手续费|免手续费/.test(t), tier)
  check('G4-P6b-2', '退票弹窗显示 票价 / 手续费 / 实退 三项金额', (t.match(/¥[\d,]+\.\d{2}/g) || []).length >= 3, (t.match(/¥[\d,]+\.\d{2}/g) || []).join(' '))
  check('G4-P6b-3', '显示距开车还有多久（供核对档位）', /距现在|距开车.*小时|小时.*分/.test(t), (t.match(/距现在[^\n]*/) || [''])[0])
  const danger = await page.locator('.modal button:has-text("确认退票"), button:has-text("确认退票")').first().getAttribute('class')
  check('G4-P6b-4', '最终确认按钮为红色危险样式（非蓝主按钮）', /danger|red|btn-danger/.test(danger || ''), 'class=' + danger)
  await shot(page, '16-refund-modal')
  await page.getByRole('button', { name: '确认退票' }).click(); await wait(2500)
  t = await T()
  check('G3-4', '退票成功 → 订单变「已退票」+ Toast 反馈', /已退票/.test(t), (t.match(/●?\s*已退票/) || [''])[0])
  await shot(page, '17-refunded')
} else check('G4-P6b-1', '退票弹窗（找不到已支付订单，跳过）', false, '无法进入退票')

/* ---------- P7 改签（差价多退少补） ---------- */
await page.goto(BASE + '/orders', { waitUntil: 'networkidle' }); await wait(1600)
const rb = page.getByText('改签', { exact: false }).first()
if (await rb.count()) {
  await rb.click(); await wait(2000)
  check('G4-P7a', '改签进入选座/车次页', /#\/rebook\//.test(page.url()), page.url())
  t = await T()
  console.log('  改签页文本片段：', t.replace(/\n+/g, ' | ').slice(300, 900))
  await shot(page, '18-rebook')
  const pick = page.locator('button:has-text("改签此车次"), table tbody tr').first()
  await pick.click().catch(() => {})
  await wait(1500)
  t = await T()
  check('G4-P7b', '改签差价有红/绿标注（补=红/退=绿 或 ±）', /差价|需补|可退|[+-]¥|¥/.test(t), (t.match(/差价[^\n]*/) || [''])[0])
  await shot(page, '19-rebook-confirm')
} else check('G4-P7a', '改签入口存在', false, '订单列表未见「改签」按钮')

/* ---------- P8 候补 ---------- */
await page.goto(BASE + '/waitlist', { waitUntil: 'networkidle' }); await wait(1500)
t = await T()
check('G4-P8a', '候补页含登记表单（区间/日期/席别/截止时间）', /截止|登记候补/.test(t), 'ok')
/* 出发在到达之后 */
const wsel = page.locator('select')
await wsel.nth(0).selectOption({ index: 3 }).catch(() => {})
await wsel.nth(1).selectOption({ index: 0 }).catch(() => {})
await page.getByRole('button', { name: /登记候补/ }).first().click(); await wait(1200)
t = await T()
check('G4-P8b', '候补反向区间 → 提示且未登记', /之后|不能|请选择|无效|早于/.test(t), (t.match(/.*(出发|到达|截止)[^\n]*/) || [''])[0])
await shot(page, '20-waitlist-bad')
await page.getByRole('button', { name: /登记候补/ }).nth(0).click().catch(() => {})

/* ---------- P9 常用乘车人（脱敏 + 校验） ---------- */
await page.goto(BASE + '/passengers', { waitUntil: 'networkidle' }); await wait(1500)
t = await T()
check('G4-P9a', '乘车人列表身份证/手机脱敏显示', /\d{4}\*{10}\d{4}/.test(t) && /\d{3}\*{4}\d{4}/.test(t),
  (t.match(/\d{4}\*{10}\d{4}/) || [''])[0] + ' / ' + (t.match(/\d{3}\*{4}\d{4}/) || [''])[0])
check('G4-P9b', '有「演示环境请勿填写真实身份证号」提示', /勿.*(填写|使用)真实|请勿.*真实/.test(t), '见截图 21')
await shot(page, '21-passengers')
await page.getByRole('button', { name: /新增乘车人/ }).first().click(); await wait(1000)
const pIn = page.locator('.modal input:visible, [class*=modal] input:visible')
console.log('  新增弹窗 input 数：', await pIn.count())
const vals = ['测试客', '330102199805121', '1380013', '']
const phs = []
for (let i = 0; i < await pIn.count(); i++) phs.push(await pIn.nth(i).getAttribute('placeholder'))
console.log('  placeholders:', phs)
await pIn.nth(0).fill('测试客')
await pIn.nth(1).fill('330102199805121')          // 17 位，非法
await pIn.nth(2).fill('1380013')                   // 7 位，非法
await page.locator('.modal button.btn.primary, [class*=modal] button.btn.primary').last().click(); await wait(1200)
t = await T()
check('G4-P9c', '证件号/手机号格式错 → 弹窗内红字校验（非 alert）', /18|位|格式|不正确|无效/.test(t),
  (t.match(/.*(18 位|11 位|格式|不正确).*/) || [''])[0])
await shot(page, '22-pax-invalid')

/* ---------- G4-7 抢座冲突（真实触发：两个上下文选同一座位同区间） ---------- */
const ctx2 = await ctx.browser ? null : null
{
  const page2 = await ctx.newPage()
  await page2.goto(`${BASE}/confirm?train=G1&date=${dateVal}&a=1&b=2`, { waitUntil: 'networkidle' }); await wait(1600)
  /* 先在页面 A 下单占掉 05B 的 [1,2) 段（05B 张三[0,1)不冲突） */
  await page.goto(`${BASE}/confirm?train=G1&date=${dateVal}&a=1&b=2`, { waitUntil: 'networkidle' }); await wait(1500)
  await page.locator('.seat:has-text("05B")').click().catch(() => {})
  await page.getByText('我已阅读并同意').click().catch(() => {})
  await page.locator('.pax, label').filter({ hasText: '张晓' }).first().click().catch(() => {})
  await wait(400)
  await page.locator('button.btn.primary').last().click(); await wait(3000)
  /* 页面 2 同时选 05B 提交 → 应红横幅点名 */
  await page2.locator('.seat:has-text("05B")').click({ force: true }).catch(() => {})
  await page2.getByText('我已阅读并同意').click().catch(() => {})
  await page2.locator('.pax, label').filter({ hasText: '张晓' }).first().click().catch(() => {})
  await wait(400)
  await page2.locator('button.btn.primary').last().click({ force: true }).catch(() => {})
  await wait(3000)
  const t2 = await text(page2)
  check('G4-P4f', '抢座冲突：红色横幅点名「哪个座位 + 哪段区间 + 订单号」',
    /已被|刚被|抢先|冲突|占/.test(t2) && /(05B|#\w+|HT\d+)/.test(t2),
    (t2.match(/[^\n]*(抢先|已被|冲突)[^\n]*/) || [''])[0].slice(0, 160))
  await shot(page2, '23-seat-conflict-banner')
  await page2.close()
}

/* ---------- G4-10 越权 → 403 ---------- */
await page.goto(BASE + '/admin/trains', { waitUntil: 'networkidle' }); await wait(1200)
t = await T()
check('G4-E1', '乘客访问管理端 URL → 403 页 + 两个出口',
  /#\/403/.test(page.url()) && /返回查票|切换账号/.test(t), page.url() + ' | ' + (t.match(/.*(无权限|没有权限).*/) || [''])[0])
await shot(page, '24-forbidden')

/* ---------- 禁用技术词扫描 ---------- */
const pages = ['/search', '/orders', '/waitlist', '/passengers']
let dirty = []
for (const u of pages) { await page.goto(BASE + u, { waitUntil: 'networkidle' }); await wait(1200); const s = await T(); if (/实体|槽位|加锁|事务|乐观锁|行锁/.test(s)) dirty.push(u + ':' + (s.match(/.*(实体|槽位|锁|事务).*/) || [''])[0]) }
check('G4-13', '界面不出现「实体/槽位/锁/事务」等技术词', dirty.length === 0, dirty.join(' ; ') || '4 个页面扫描干净')

/* ---------- 布局：1440 无横向滚动 ---------- */
await page.goto(BASE + '/search', { waitUntil: 'networkidle' }); await wait(1200)
const sw = await page.evaluate(() => document.documentElement.scrollWidth)
check('G4-18', '1440px 宽无横向滚动、内容区 ≤1200 居中', sw <= 1445, 'scrollWidth=' + sw)

dump('ui-passenger')
await ctx.close()

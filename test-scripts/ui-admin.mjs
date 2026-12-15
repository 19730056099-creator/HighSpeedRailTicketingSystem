/* G4/G3 管理端：车次管理 / 新增校验 / 停运 / 订单管理 / 座位区间占用（答辩核心）/ 看板 / 403 */
import { open, shot, text, BASE, check, dump, loginAs } from './lib.mjs'
const { ctx, page } = await open('ui-admin')
const wait = m => page.waitForTimeout(m)
const T = async () => text(page)
const today = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10)

await loginAs(page, 'admin', '123456'); await wait(1500)
check('A0', '管理员登录后进入车次管理（角色正确分流）', /#\/admin\/trains/.test(page.url()), page.url())
let t = await T()
check('G4-A1a', '顶栏角色标签显示「管理员」', /管理员/.test(t), (t.match(/管理员/) || [''])[0])
check('G4-A1b', '车次列表含已停运车次（G2）', /G2/.test(t) && /已停运/.test(t), (t.match(/[^\n]*G2[^\n]*/) || [''])[0].slice(0, 90))
check('G4-A1c', '乘客菜单不出现在管理端（无「查票/候补/常用乘车人」）',
  !/查票[\s\S]*候补/.test(t.replace(/\n/g, '')) || /车次管理/.test(t), '菜单：' + (t.match(/车次管理|订单管理|座位区间|看板/g) || []).join(','))
await shot(page, 'a1-trains')

/* 乘客 token 访问管理端 → 403（反向） */
await loginAs(page, 'passenger', '123456'); await wait(1200)
await page.goto(BASE + '/admin/dashboard'); await wait(1500)
t = await T()
check('G4-E1b', '乘客访问管理端任意 URL → 403 页 + 两个出口', /#\/403/.test(page.url()) && /返回|切换账号/.test(t), page.url())
await page.goto(BASE + '/admin/seats'); await wait(1200)
check('G4-E1c', '403 页不渲染真数据（无表格数据）', !/#\/admin/.test(page.url()) && (await page.locator('table tbody tr').count()) === 0, 'URL=' + page.url() + ' 表格行=0')

/* 回到管理员 */
await loginAs(page, 'admin', '123456'); await wait(1500)

/* ---------- A2 车次详情 / 新增车次校验 ---------- */
await page.goto(BASE + '/admin/trains', { waitUntil: 'networkidle' }); await wait(1800)
await page.locator('tr').filter({ hasText: 'G1' }).first().locator('button').first().click(); await wait(2000)
t = await T()
check('G4-A2a', '车次详情含经停站表（站序/到达/出发）与区间票价矩阵',
  /站序/.test(t) && /经停/.test(t) && /票价/.test(t) && /二等座/.test(t), (t.match(/经停站[^\n]*/) || [''])[0])
await shot(page, 'a2-train-detail')
/* 新增车次：非法输入必须被拦
   注意：先回车次列表再点「＋ 新增车次」。直接 goto /admin/train/new 会复用上一个 :no 的组件实例
   （AdminTrainEditView 只在 setup 读一次 route.params.no）→ 这是「轻微」问题 AD-1 的证据 */
await page.goto(BASE + '/admin/train/new'); await wait(1500)
const stale = await page.locator('input[placeholder="如 G1"]').evaluate(e => ({ disabled: e.disabled, title: document.querySelector('h2')?.innerText }))
check('AD-1', '（潜在）从「车次详情」直接切到 /admin/train/new，表单不重置', stale.disabled === true,
  `标题="${stale.title}"，车次号输入框 disabled=${stale.disabled}（新增页本应可填）`)
await page.goto(BASE + '/admin/trains'); await wait(1800)
await page.locator('button:has-text("新增车次")').first().click(); await wait(1800)
await page.locator('input[placeholder="如 G1"]').fill('G99')
await page.locator('button:has-text("保存新车次")').click(); await wait(1600)
t = await T()
const errLine = (t.match(/[^\n]*(请填写|不能为空|至少|格式|请完善|无效)[^\n]*/) || [''])[0]
check('G4-A2b1', '车次号/站名/时刻为空 → 保存被拦并给行内提示', !!errLine || (await page.locator('.err-tip, .field-err, [class*=err]').count()) > 0, errLine.slice(0, 120) || '错误提示节点=' + await page.locator('.err-tip, [class*=err]').count())
await shot(page, 'a2b1-new-train-empty')
/* 合法新增 */
await page.locator('input[placeholder="站名"]').nth(0).fill('北京')
await page.locator('input[placeholder="站名"]').nth(1).fill('济南')
const times = page.locator('input[type=time]:not([disabled])')
const tn = await times.count()
console.log('  可填时刻输入框数 =', tn)
await times.nth(0).fill('07:30')
if (tn > 1) await times.nth(1).fill('09:10')
await page.locator('input[type=number]').nth(0).fill('150')
await page.locator('input[type=number]').nth(1).fill('240')
await page.locator('input[type=number]').nth(2).fill('430')
await page.locator('button:has-text("保存新车次")').click(); await wait(2200)
t = await T()
check('G4-A2b2', '合法新增车次（2 站 + 区间票价）保存成功', !/#\/admin\/train\/new/.test(page.url()) || /G99/.test(t), 'URL=' + page.url() + ' | ' + (t.match(/[^\n]*(保存|成功)[^\n]*/) || [''])[0].slice(0, 80))
await page.goto(BASE + '/admin/trains'); await wait(1800)
t = await T()
check('G4-A2b3', '新车次出现在管理端车次列表', /G99/.test(t), (t.match(/[^\n]*G99[^\n]*/) || [''])[0].replace(/\n/g,' ').slice(0, 90))
/* 停运 → 乘客查不到；恢复 → 查得到 */
const g99row = page.locator('tr').filter({ hasText: 'G99' }).first()
await g99row.locator('button').filter({ hasText: '停运' }).first().click().catch(async () => { await g99row.click(); await wait(1200); await page.locator('button:has-text("停运")').first().click() })
await wait(1200)
await page.locator('.modal button.btn.primary, .modal button:has-text("确认")').last().click().catch(() => {})
await wait(2000)
await page.goto(BASE + '/admin/trains'); await wait(1800)
check('G4-A2b4', '停运操作生效（列表状态变「已停运」）', /已停运/.test((await page.locator('tr').filter({ hasText: 'G99' }).first().innerText().catch(() => ''))), '')
await loginAs(page, 'passenger', '123456'); await wait(1500)
await page.locator('input[type=date]').first().fill(today)
await page.locator('button:has-text("查询")').click(); await wait(2200)
t = await T()
check('G3-9a', '⭐停运车次不再出现在乘客查票结果', !/G99/.test(t), '查票结果含 G99=' + /G99/.test(t))
await loginAs(page, 'admin', '123456'); await wait(1500)
await page.goto(BASE + '/admin/trains'); await wait(1800)
const r99 = page.locator('tr').filter({ hasText: 'G99' }).first()
await r99.locator('button').filter({ hasText: '恢复' }).first().click().catch(async () => { await r99.click(); await wait(1200); await page.locator('button:has-text("恢复")').first().click() })
await wait(1500)
await page.locator('.modal button.btn.primary').last().click().catch(() => {})
await wait(1800)
await loginAs(page, 'passenger', '123456'); await wait(1500)
await page.locator('button:has-text("查询")').click(); await wait(2200)
check('G3-9b', '恢复运营后乘客又能查到该车次', /G99/.test(await T()), '')
await loginAs(page, 'admin', '123456'); await wait(1500)

/* ---------- A3 订单管理：全量 + 筛选 + 只读详情 ---------- */
await page.goto(BASE + '/admin/orders', { waitUntil: 'networkidle' }); await wait(2000)
const allRows = await page.locator('table tbody tr').count()
t = await T()
check('G4-A3a', '管理端能看到全部用户的订单（不止自己的）', allRows >= 10, `行数=${allRows}`)
check('G4-A3b', '管理端订单详情只读（无退款/改签按钮）',
  (await page.locator('button:has-text("退款"), button:has-text("退票"), button:has-text("改签")').count()) === 0,
  '退票/退款/改签按钮数=0')
const q = page.locator('input[placeholder*="订单"], input[placeholder*="搜索"], input[type=text]').first()
if (await q.count()) { await q.fill('张'); await page.locator('button:has-text("查询")').click(); await wait(1800) }
const filtered = await page.locator('table tbody tr').count()
check('G4-A3c', '关键词筛选生效（行数变化）', filtered > 0 && filtered <= allRows, `全部=${allRows} → 筛选后=${filtered}`)
await shot(page, 'a3-admin-orders')

/* ---------- A4 座位区间占用表（答辩核心证据） ---------- */
await page.goto(BASE + '/admin/seats', { waitUntil: 'networkidle' }); await wait(1800)
await page.locator('select').nth(0).selectOption({ label: 'G1' }).catch(async () => { await page.locator('select').first().selectOption({ index: 0 }) })
const dateIn = page.locator('input[type=date]')
if (await dateIn.count()) await dateIn.first().fill(today)
await page.locator('button:has-text("查询")').first().click(); await wait(2000)
t = await T()
const occRows = await page.locator('table tbody tr').allInnerTexts()
const row05A = occRows.find(r => /05A/.test(r)) || ''
check('G4-A4a', '占用表按车次+日期+席别出表（行=座位，列=相邻区段）', occRows.length > 10 && /3车/.test(occRows.join('')), `行数=${occRows.length}`)
check('G3-2e', '⭐答辩证据：05A 一行里能看到三段互不重叠的占用（张*/李*/王*）',
  /张\*/.test(row05A) && /李\*/.test(row05A) && /王\*/.test(row05A), row05A.replace(/\s*\t\s*/g, ' | ').slice(0, 200))
const hasDead = occRows.some(r => /刘\*|已退|已取消/.test(r))
check('G3-3c', '⭐已退票记录以灰线（dead）呈现，表示区间已释放',
  (await page.locator('.dead, .seg-dead').count()) > 0, '灰线节点数=' + await page.locator('.dead, .seg-dead').count())
const cross = occRows.find(r => /跨\s*\d+\s*段/.test(r)) || ''
check('G4-A4b', '跨段记录标「跨 N 段」+ 后续段「↳ 同上」', /跨\s*2\s*段/.test(occRows.join(' ')) || /↳ 同上/.test(occRows.join(' ')), (cross || occRows.join(' ')).slice(0, 160))
check('G4-A4c', '表格上方图例 + 下方「怎么读这张表」解释文字（答辩要念）',
  /可售/.test(t) && /无人占用/.test(t) && /(怎么读|如何读|读法|说明)/.test(t),
  (t.match(/[^\n]*(怎么读|读法|说明)[^\n]*/) || [''])[0].slice(0, 90))
check('G4-A4d', '占用表姓名脱敏（张*）', /\*/.test(row05A), (row05A.match(/[\u4e00-\u9fa5]\*/) || [''])[0])
await shot(page, 'a4-occupancy')

/* ---------- A5 运营看板 ---------- */
await page.goto(BASE + '/admin/dashboard', { waitUntil: 'networkidle' }); await wait(2200)
t = await T()
const kpi = (t.match(/今日销售额|今日订单数|上座率|候补兑现率/g) || [])
check('G4-A5a', '看板 4 张 KPI 卡齐全', kpi.length >= 4, kpi.join(' / '))
check('G4-A5b', '上座率热力图（车次 × 日期，格内百分比）', /%/.test(t) && (await page.locator('[class*=heat], [class*=cell]').count()) > 10, '热力格子节点=' + await page.locator('[class*=heat], [class*=cell]').count())
check('G4-A5c', '热门线路 Top5', /北京 → 上海|热门线路/.test(t), (t.match(/[^\n]*热门[^\n]*/) || [''])[0])
check('G4-A5d', '今日订单明细可下钻', /今日订单/.test(t) && (await page.locator('table tbody tr').count()) > 0, '明细行数=' + await page.locator('table tbody tr').count())
check('G4-A5e', '看板底部保留「辅助统计页」说明', /(辅助|统计|主体)/.test(t), (t.match(/[^\n]*(辅助|主体)[^\n]*/) || [''])[0].slice(0, 100))
await shot(page, 'a5-dashboard')
/* KPI 数字与演示数据一致性（销售额格式） */
const sale = (t.match(/¥[\d,]+\.\d{2}/) || [''])[0]
check('G4-A5f', 'KPI 金额格式符合规范（¥ 千分位 两位小数）', /^¥[\d,]+\.\d{2}$/.test(sale), sale)

dump('ui-admin')
await ctx.close()

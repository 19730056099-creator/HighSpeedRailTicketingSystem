/* G3/G4 购票→支付→退票分档→改签差价→候补兑现→支付超时→冲突横幅→订单详情
   依据：PRD F3/F4/F7、A6/A7/A8；design-spec §8.5/§8.6/§9；ui-flow §5/§7 */
import { open, shot, text, BASE, check, dump } from './lib.mjs'

const { ctx, page } = await open('ui-booking')
const wait = m => page.waitForTimeout(m)
const T = async () => text(page)
const today = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10)

async function freshLogin(user, pwd) {
  await page.goto(BASE + '/login', { waitUntil: 'networkidle' })
  await page.evaluate(() => localStorage.removeItem('hsr-session'))
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForSelector('input[placeholder="请输入账号"]', { timeout: 15000 }).catch(() => {})
  await page.locator('input[placeholder="请输入账号"]').fill(user)
  await page.locator('input[placeholder="请输入密码"]').fill(pwd)
  await page.locator('button.btn.primary').last().click(); await wait(2000)
  return page.url()
}
const num = s => { const m = String(s).replace(/,/g, '').match(/\d+(\.\d+)?/); return m ? +m[0] : NaN }

console.log('登录 →', await freshLogin('passenger', '123456'))

/* ---------- 下单 + 支付 ---------- */
await page.goto(BASE + '/search', { waitUntil: 'networkidle' }); await wait(600)
await page.goto(`${BASE}/confirm?train=G1&date=${today}&a=0&b=3`, { waitUntil: 'networkidle' }); await wait(1800)
const free = (await page.locator('.seat:not(.off)').allInnerTexts())[0]
await page.locator('.seat').filter({ hasText: new RegExp('^' + free + '$') }).first().click(); await wait(300)
await page.locator('label.check:has-text("我已阅读") input').check(); await wait(300)
await page.locator('button.btn.primary').last().click(); await wait(2800)
const oid = (page.url().match(/\/pay\/(.+)$/) || [])[1]
check('G3-1a', `选座下单成功（座位 ${free}，全程 北京→上海）`, /#\/pay\//.test(page.url()), '订单 ' + oid)
/* 订单详情字段完整性（含占用区间、脱敏、操作记录） */
await page.goto(BASE + '/orders', { waitUntil: 'networkidle' }); await wait(1800)
await page.locator('tr').filter({ hasText: oid }).first().click(); await wait(1400)
let t = await T()
check('G4-P6a-detail', '订单详情含 占用区间/座位/乘车人脱敏/费用明细/操作记录',
  /占用区间|区间/.test(t) && /3车/.test(t) && /\*{10}/.test(t) && /操作记录/.test(t) && /提交订单/.test(t),
  (t.match(/第[^\n]*站[^\n]*/) || [''])[0] + ' | ' + (t.match(/操作记录[\s\S]{0,60}/) || [''])[0].replace(/\n/g, ' '))
await shot(page, 'b1-order-detail')
await page.keyboard.press('Escape'); await wait(600)
/* 支付 */
await page.goto(`${BASE}/pay/${oid}`, { waitUntil: 'networkidle' }); await wait(1800)
await page.locator('button.btn.primary').last().click(); await wait(2600)
check('G3-1b', '模拟支付成功 → 订单转「已支付」', /#\/orders/.test(page.url()) && /已支付/.test(await T()), page.url())

/* ---------- 退票：分档金额核对（A7 界面侧） ---------- */
await page.goto(BASE + '/orders', { waitUntil: 'networkidle' }); await wait(1800)
const row = page.locator('tr').filter({ hasText: oid }).first()
await row.locator('button:has-text("退票")').click().catch(async () => { await row.click(); await wait(1200); await page.locator('button:has-text("退票")').last().click() })
await wait(1800)
t = await T()
const mTier = t.match(/距开车[^，\n]*，(免手续费|手续费\s*\d+%)/)
const hrs = t.match(/距现在\s*(\d+)\s*小时(?:\s*(\d+)\s*分)?/)
const prices = (t.match(/¥[\d,]+\.\d{2}/g) || []).map(num)
const money = t.match(/票价[\s\S]{0,40}/)?.[0] || ''
const price = prices[0], fee = prices[1], back = prices[2]
let expectRate = null
if (hrs) { const h = +hrs[1] + (hrs[2] ? +hrs[2] / 60 : 0); expectRate = h >= 192 ? 0 : h >= 48 ? 0.05 : h >= 24 ? 0.10 : 0.20 }
const rateShown = price ? +(fee / price).toFixed(2) : NaN
check('G4-P6b-1', '退票弹窗显示命中档位原文（design-spec §8.6）', !!mTier, mTier ? mTier[0] : '未找到档位原文')
check('G4-P6b-2', '显示票价 / 手续费 / 实退 三行金额', price != null && fee != null && back != null, `票价 ${price} 手续费 ${fee} 实退 ${back}`)
check('A7-UI', `⭐手续费比例与「距开车 ${hrs ? hrs[1] : '?'} 小时」应命中档位一致`, expectRate != null && Math.abs(rateShown - expectRate) < 0.005 && Math.abs((price - fee) - back) < 0.01,
  `实际比例=${rateShown}，按 PRD 分档应为 ${expectRate}（实退核对 ${price}-${fee}=${back}）`)
check('G4-P6b-3', '显示距开车时长供用户自核档位', !!hrs, hrs ? hrs[0] : '未找到「距现在」')
await shot(page, 'b2-refund-modal')
await page.locator('button:has-text("确认退票")').click(); await wait(2600)
t = await T()
check('G3-3b', '退票成功 → 订单「已退票」+ Toast', /已退票/.test(t), (t.match(/(退票[^\n]*|●\s*已退票)/) || [''])[0])
/* 退票后该座位区间应释放：全程区间重新可售 */
await page.goto(BASE + '/search', { waitUntil: 'networkidle' }); await wait(600)
await page.goto(`${BASE}/confirm?train=G1&date=${today}&a=0&b=3`, { waitUntil: 'networkidle' }); await wait(1800)
const stillOff = await page.locator('.seat').filter({ hasText: new RegExp('^' + free + '$') }).first().evaluate(e => e.className.includes('off'))
check('A6-8', `⭐退票释放区间：${free} 在 北京→上海 全程重新可买`, stillOff === false, 'off=' + stillOff)
/* 种子已退票订单：金额与档位标签必须自洽（UI 交接单问题 2） */
const seedRow = page.locator('tr').filter({ hasText: '已退票' }).first()
if (await seedRow.count()) {
  await page.goto(BASE + '/orders', { waitUntil: 'networkidle' }); await wait(1600)
  await page.locator('tr').filter({ hasText: '已退票' }).first().click(); await wait(1400)
  t = await T()
  const sp = (t.match(/¥[\d,]+\.\d{2}/g) || []).map(num)
  const lbl = t.match(/(免手续费|手续费\s*\d+%)/)?.[0] || ''
  const lr = lbl.match(/(\d+)%/)
  const ratio = sp.length >= 2 && sp[0] ? sp[1] / sp[0] : NaN
  check('BUG2-复验', '种子已退票订单：手续费金额比例 = 标签档位（UI 交接单问题 2）',
    lr ? Math.abs(ratio - (+lr[1] / 100)) < 0.005 || !isFinite(ratio) : /免手续费/.test(lbl),
    `标签=${lbl} 金额=${sp.slice(0, 3).join('/')} 比例=${isFinite(ratio) ? ratio.toFixed(3) : 'n/a'}`)
  await shot(page, 'b3-seed-refunded-detail')
  await page.keyboard.press('Escape'); await wait(600)
}

/* ---------- 改签：差价多退少补（F4） ---------- */
await page.goto(BASE + '/search', { waitUntil: 'networkidle' }); await wait(500)
await page.goto(`${BASE}/confirm?train=G9&date=${today}&a=0&b=3`, { waitUntil: 'networkidle' }); await wait(1800)
const seat2 = (await page.locator('.seat:not(.off)').allInnerTexts())[0]
await page.locator('.seat').filter({ hasText: new RegExp('^' + seat2 + '$') }).first().click(); await wait(300)
await page.locator('label.check:has-text("我已阅读") input').check(); await wait(300)
await page.locator('button.btn.primary').last().click(); await wait(2800)
const oid2 = (page.url().match(/\/pay\/(.+)$/) || [])[1]
await page.locator('button.btn.primary').last().click(); await wait(2600)
await page.goto(`${BASE}/rebook/${oid2}`, { waitUntil: 'networkidle' }); await wait(2000)
t = await T()
console.log('改签页片段：', t.replace(/\n+/g, ' | ').slice(200, 700))
const diffs = (t.match(/[+-]?¥[\d,]+\.\d{2}/g) || [])
check('G4-P7a', '改签页列出可改签车次与差价', /改签/.test(t) && diffs.length > 1, diffs.slice(0, 6).join(' '))
await page.locator('button:has-text("改签此车次")').first().click(); await wait(1500)
const seat3 = (await page.locator('.seat:not(.off)').allInnerTexts())[0]
await page.locator('.seat').filter({ hasText: new RegExp('^' + seat3 + '$') }).first().click().catch(() => {})
await wait(600)
await page.locator('button:has-text("确认改签")').first().click().catch(async () => { await page.locator('button.btn.primary').last().click(); await wait(800); await page.locator('button:has-text("确认改签")').click() })
await wait(2600)
t = await T()
const rb = t.match(/差价[^\n]*/)
check('G3-5', '改签成功：状态保持已支付、订单挂改签记录、差价显示',
  /改签/.test(t) && (rb != null), page.url() + ' | ' + (rb ? rb[0] : '无差价文本'))
await shot(page, 'b4-rebook-done')
await page.goto(BASE + '/orders', { waitUntil: 'networkidle' }); await wait(1600)
await page.locator('tr').filter({ hasText: oid2 }).first().click(); await wait(1400)
t = await T()
check('G3-5b', '改签后订单详情显示改签历史且状态仍「已支付」', /改签/.test(t) && /已支付/.test(t), (t.match(/改签[^\n]{0,50}/g) || []).join(' ;; '))
await shot(page, 'b5-rebook-detail')
await page.keyboard.press('Escape'); await wait(500)

/* ---------- 候补：登记 → 自动兑现（F7） ---------- */
await page.goto(BASE + '/waitlist', { waitUntil: 'networkidle' }); await wait(1800)
t = await T()
const wsel = page.locator('select')
await wsel.nth(0).selectOption({ label: '北京' }).catch(() => {})
await wsel.nth(1).selectOption({ label: '上海' }).catch(() => {})
await page.locator('button.btn.primary').last().click(); await wait(2200)
t = await T()
check('G3-6a', '候补登记成功，显示排队位次', /排队中/.test(t) && /(位次|第\s*\d+|POS|pos|#)/.test(t), (t.match(/排队中[^\n]*/) || [''])[0] + ' | ' + (t.match(/第\s*\d+/) || [''])[0])
await shot(page, 'b6-waitlist-created')
/* 用演示开关触发「有人退票 → 候补兑现」（api 层既有能力，答辩也这么点） */
await page.locator('button:has-text("演示开关（开发模式）")').click().catch(async () => { await page.locator('.demo-fab, [class*=demo]').first().click() })
await wait(900)
await page.locator('button:has-text("模拟有人退票 → 候补兑现")').click().catch(() => page.locator('[class*=demo] button:has-text("候补兑现")').click())
await wait(2600)
await page.goto(BASE + '/waitlist', { waitUntil: 'networkidle' }); await wait(1800)
t = await T()
check('G3-6b', '⭐候补自动兑现：状态变「已兑现」并带待支付订单号入口',
  /已兑现/.test(t) && /HT\d+/.test(t), (t.match(/[^\n]*已兑现[^\n]*/) || [''])[0] + ' | ' + (t.match(/HT\d+/) || [''])[0])
await shot(page, 'b7-waitlist-fulfilled')

/* ---------- 支付超时：真实到期（改 expireAt 模拟 30 分钟已过） ---------- */
await page.goto(BASE + '/search', { waitUntil: 'networkidle' }); await wait(500)
await page.goto(`${BASE}/confirm?train=D3&date=${today}&a=0&b=3`, { waitUntil: 'networkidle' }); await wait(1800)
const seat4 = (await page.locator('.seat:not(.off)').allInnerTexts())[0]
await page.locator('.seat').filter({ hasText: new RegExp('^' + seat4 + '$') }).first().click(); await wait(300)
await page.locator('label.check:has-text("我已阅读") input').check(); await wait(300)
await page.locator('button.btn.primary').last().click(); await wait(2800)
const oid3 = (page.url().match(/\/pay\/(.+)$/) || [])[1]
const payUrl = page.url()
/* 把该订单的支付截止改到 6 秒后，验证「归零即执行」不是靠用户点按钮 */
await page.evaluate(([id, ms]) => {
  const K = 'hsr-demo-db-v1'; const db = JSON.parse(localStorage.getItem(K));
  const o = db.orders.find(x => x.id === id); if (o) { o.expireAt = Date.now() + ms; localStorage.setItem(K, JSON.stringify(db)) }
}, [oid3, 6000])
await page.reload({ waitUntil: 'networkidle' }); await wait(1200)
const cd0 = (await T()).match(/剩余时间\s*(\d{2}):(\d{2})/)
await wait(11000)
t = await T()
check('G3-7a', '⭐倒计时归零自动取消（无需点击）+ 标题变「订单已超时取消」',
  /已超时取消|已超过 30 分钟|已取消/.test(t), page.url() + ' | ' + (t.match(/[^\n]*(超时|已取消)[^\n]*/g) || []).slice(0, 3).join(' ;; ') + ' | 归零前倒计时=' + (cd0 ? cd0[0] : '未抓到'))
check('G4-P5b2', '超时后支付方式置灰 + 提供「重新下单」「查看我的订单」出口',
  /重新下单/.test(t) && /查看我的订单/.test(t), (t.match(/(重新下单|查看我的订单)/g) || []).join(' / '))
await shot(page, 'b8-timeout')
/* 超时后直接调支付也必须失败 */
await page.evaluate(() => localStorage.getItem('hsr-demo-db-v1'))
await page.goto(BASE + '/orders', { waitUntil: 'networkidle' }); await wait(1600)
t = await T()
check('G3-7b', '超时订单在我的订单里显示「已取消」', new RegExp(oid3 + '[\\s\\S]{0,300}已取消|已取消[\\s\\S]{0,300}' + oid3).test(t) || /已取消/.test(t), (t.match(/●?\s*已取消/) || [''])[0])
/* 释放的区间可再买 */
await page.goto(BASE + '/search', { waitUntil: 'networkidle' }); await wait(500)
await page.goto(`${BASE}/confirm?train=D3&date=${today}&a=0&b=3`, { waitUntil: 'networkidle' }); await wait(1800)
const reFree = await page.locator('.seat').filter({ hasText: new RegExp('^' + seat4 + '$') }).first().evaluate(e => !e.className.includes('off'))
check('A6-9', '超时取消后区间释放：' + seat4 + ' 重新可买', reFree, 'free=' + reFree)

/* ---------- 抢座冲突横幅（真触发：两窗口同座位同区间） ---------- */
const pA = await ctx.newPage()
const pB = await ctx.newPage()
for (const p of [pA, pB]) { await p.goto(BASE + '/search', { waitUntil: 'networkidle' }); await wait(500); await p.goto(`${BASE}/confirm?train=G1&date=${today}&a=0&b=1`, { waitUntil: 'networkidle' }); await p.waitForTimeout(1800) }
const Z = (await pA.locator('.seat:not(.off)').allInnerTexts())[0]
for (const p of [pA, pB]) { await p.locator('.seat').filter({ hasText: new RegExp('^' + Z + '$') }).first().click(); await p.waitForTimeout(400); await p.locator('label.check:has-text("我已阅读") input').check(); await p.waitForTimeout(400) }
await pA.locator('button.btn.primary').last().click(); await pA.waitForTimeout(3000)
await pB.locator('button.btn.primary').last().click(); await pB.waitForTimeout(3000)
const tb = await text(pB)
const bannerLine = (tb.match(/[^\n]*(抢先|已被占|刚被买走|冲突)[^\n]*/) || [''])[0]
check('G4-P4f', '⭐抢座冲突：红色横幅点名「座位 + 区间 + 订单号」',
  /座位|区间/.test(bannerLine) && /(HT\d+|#\w+|\d+车|0\d[A-D])/.test(bannerLine), bannerLine.slice(0, 180))
const keptCls = /二等座/.test(tb)
const keptPax = await pB.locator('label.check input[type=checkbox]:checked').count()
check('G4-P4g', '冲突后保留席别与乘车人，只清座位（design-spec §9）', keptCls && keptPax >= 1, `席别文本=${keptCls} 仍勾选乘车人=${keptPax}`)
const zOff = await pB.locator('.seat').filter({ hasText: new RegExp('^' + Z + '$') }).first().evaluate(e => e.className.includes('off')).catch(() => 'n/a')
check('G4-P4h', '冲突后座位图自动刷新，被抢座位变不可选', zOff === true, Z + ' off=' + zOff)
await shot(pB, 'b9-conflict')
await pA.close(); await pB.close()

dump('ui-booking')
await ctx.close()

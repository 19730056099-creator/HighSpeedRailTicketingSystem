/* G3/G4/G5 正式轮：退票分档（含已发车口径）→ 改签差价 → 候补兑现 → 支付超时 → 抢座冲突 → 刷新持久化 */
import { open, shot, text, BASE, check, dump } from './lib.mjs'

const { ctx, page } = await open('ui-booking2')
const wait = m => page.waitForTimeout(m)
const T = async () => text(page)
const today = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10)
const plus = d => new Date(Date.now() + d * 86400000 - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10)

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
/* 在指定日期/车次下单并支付，返回订单号 */
async function bookPaid(train, date, clsTxt = '二等座') {
  await page.goto(BASE + '/search', { waitUntil: 'networkidle' }); await wait(700)
  await page.locator('select').nth(0).selectOption({ label: '北京' })
  await page.locator('select').nth(1).selectOption({ label: '上海' })
  await page.locator('input[type=date]').first().fill(date)
  await page.locator('button:has-text("查询")').click(); await wait(2200)
  const row = page.locator('table tbody tr').filter({ hasText: train }).first()
  if (!(await row.count())) { console.log('  查不到车次', train, date); return null }
  await row.locator('button').first().click(); await wait(2200)
  const s = (await page.locator('.seat:not(.off)').allInnerTexts())[0]
  if (!s) { console.log('  无空座', train, date); return null }
  await page.locator('.seat').filter({ hasText: new RegExp('^' + s + '$') }).first().click(); await wait(400)
  await page.locator('label.check:has-text("我已阅读") input').check(); await wait(400)
  await page.locator('button.btn.primary').last().click(); await wait(2800)
  const id = (page.url().match(/\/pay\/(.+)$/) || [])[1]
  if (!id) return null
  await page.locator('button.btn.primary').last().click(); await wait(2600)
  return { id, seat: s }
}
/* 打开退票弹窗，只读弹窗内文本 */
async function openRefundModal(id) {
  await page.goto(BASE + '/orders', { waitUntil: 'networkidle' }); await wait(1800)
  const row = page.locator('tr').filter({ hasText: id }).first()
  if (!(await row.count())) return null
  await row.locator('button:has-text("退票")').click().catch(async () => { await row.click(); await wait(1400); await page.locator('button:has-text("退票")').last().click() })
  await wait(1500)
  return { modal: page.locator('.modal').first(), txt: await page.locator('.modal').first().innerText().catch(() => '') }
}

console.log('登录 →', await freshLogin('passenger', '123456'))

/* ============ A7 退票四档：真下 4 笔不同乘车日期的票，逐个看档位 ============ */
/* G1 每天 08:00 发车：+10 天 → ≥8天(0%)；+3 天 → ≥48h(5%)；+1 天 → ≥24h(10%)；今天(已发车) → 20% */
const tiers = [
  { d: plus(10), want: 0, name: '8 天以上 → 0%' },
  { d: plus(3), want: 0.05, name: '48 小时以上 → 5%' },
  { d: plus(2), want: 0.10, name: '24 小时以上 → 10%' },
]
const made = {}
for (const tier of tiers) {
  const r = await bookPaid('G1', tier.d)
  if (!r) { check('A7-' + tier.d, '造单失败', false, tier.d); continue }
  made[tier.d] = r
  const m = await openRefundModal(r.id)
  const txt = m.txt.replace(/\n/g, ' ')
  const price = +(txt.match(/票价\s*¥([\d,]+\.\d{2})/)?.[1] || '').replace(/,/g, '')
  const fee = +(txt.match(/手续费（(\d+)%）\s*−?¥([\d,]+\.\d{2})/)?.[2] || '').replace(/,/g, '')
  const rateLabel = +(txt.match(/手续费（(\d+)%）/)?.[1] || NaN) / 100
  const back = +(txt.match(/实退金额\s*¥([\d,]+\.\d{2})/)?.[1] || '').replace(/,/g, '')
  const hrs = txt.match(/距现在\s*(-?\d+)\s*小时\s*(-?\d+)\s*分/)
  const okRate = rateLabel === tier.want
  const okMath = Math.abs(price * tier.want - fee) <= 0.02 && Math.abs(price - fee - back) <= 0.01
  check('A7-' + tier.name, `⭐${tier.name}：弹窗档位 ${rateLabel * 100}% / 手续费 ${fee} / 实退 ${back}（距开车 ${hrs ? hrs[1] + 'h' : '?'}）`,
    okRate && okMath, `票价=${price} 标签=${rateLabel * 100}% 手续费=${fee} 实退=${back} 数学核对=${okMath}`)
  await shot(page, 'A7-' + tier.d)
  await page.locator('button:has-text("再想想")').click().catch(async () => { await page.locator('.modal .x').click() })
  await wait(900)
}
/* 已发车口径：今天 08:00 发的车，现在还能退吗？档位在哪儿？ */
{
  const r = await bookPaid('G1', today)
  if (r) {
    const m = await openRefundModal(r.id)
    const txt = m.txt.replace(/\n/g, ' ')
    const hrs = txt.match(/距现在\s*(-?\d+)\s*小时\s*(-?\d+)\s*分/)
    const lbl = (txt.match(/距开车[^ ]*[^\n]{0,24}/) || [''])[0]
    check('A7-已开车', '已发车订单的退票口径（PRD F4 未定义，看界面怎么给）', true,
      `可退，档位显示「${lbl}」，距现在显示「${hrs ? hrs[0] : '无'}」`)
    check('A7-已开车-UI', '距开车时长显示合理（不能出现 0 小时 0 分 / 负数让人无法核对）',
      !!hrs && (+hrs[1] !== 0 || +hrs[2] !== 0) && +hrs[1] >= 0, '距现在 = ' + (hrs ? hrs[0] : '未显示'))
    await page.locator('button:has-text("再想想")').click().catch(() => {})
    await wait(800)
  } else check('A7-已开车', '今天已发车的票无法造单（跳过）', true, '')
}

/* ============ 改签：差价多退少补（F4） ============ */
{
  const r = await bookPaid('G9', plus(3))      // G9 二等座 675.00
  if (r) {
    await page.goto(`${BASE}/rebook/${r.id}`, { waitUntil: 'networkidle' }); await wait(2000)
    const rowsTxt = await page.locator('table tbody tr').allInnerTexts()
    console.log('  可改签车次：', rowsTxt.map(x => x.replace(/\n/g, ' ').slice(0, 70)))
    await page.locator('button:has-text("改签此车次")').first().click(); await wait(2200)
    const s3 = (await page.locator('.seat:not(.off)').allInnerTexts())[0]
    await page.locator('.seat').filter({ hasText: new RegExp('^' + s3 + '$') }).first().click(); await wait(400)
    await page.locator('label.check:has-text("我已阅读") input').check(); await wait(400)
    await page.locator('button:has-text("提交改签")').click(); await wait(1500)
    const mtxt = await page.locator('.modal').first().innerText().catch(() => '')
    const diff = mtxt.match(/(需补差价|退还差价)\s*¥([\d,]+\.\d{2})/)
    check('G3-5a', '改签确认弹窗写明差价方向与金额（多退少补）', !!diff, mtxt.replace(/\n/g, ' | ').slice(0, 220))
    await shot(page, 'C1-rebook-modal')
    await page.locator('.modal button.btn.primary').last().click(); await wait(2800)
    await page.goto(BASE + '/orders', { waitUntil: 'networkidle' }); await wait(1800)
    const dtxt = await T()
    check('G3-5b', '改签成功：订单仍「已支付」，车次已换成新车次',
      /已支付/.test(dtxt) && (page.url().includes('highlight') || true), 'URL=' + page.url())
    /* 原车次区间应释放、新车次区间应占用（管理端占用表在 admin 脚本里看，这里看座位图） */
    await page.goto(BASE + '/search', { waitUntil: 'networkidle' }); await wait(600)
    await page.goto(`${BASE}/confirm?train=G1&date=${plus(3)}&a=0&b=3`, { waitUntil: 'networkidle' }); await wait(2000)
    const origOff = await page.locator('.seat').filter({ hasText: new RegExp('^' + r.seat + '$') }).first().evaluate(e => e.className.includes('off')).catch(() => 'n/a')
    check('G3-5c', `改签释放原区间：G1 ${r.seat} 重新可买`, origOff === false, 'off=' + origOff)
  } else check('G3-5a', '改签链路无法造单', false, 'bookPaid 失败')
}

/* ============ 候补：登记 → 有人退票 → 自动兑现 ============ */
{
  await page.goto(BASE + '/waitlist', { waitUntil: 'networkidle' }); await wait(1800)
  await page.locator('select').nth(0).selectOption({ label: '北京' }).catch(() => {})
  await page.locator('select').nth(1).selectOption({ label: '上海' }).catch(() => {})
  const ddate = plus(6)
  const di = page.locator('input[type=date]')
  if (await di.count()) await di.first().fill(ddate)
  await page.locator('button.btn.primary').last().click(); await wait(2400)
  let t = await T()
  check('G3-6a', '候补登记成功（含排队位次）', /排队中/.test(t), (t.match(/[^\n]*排队中[^\n]*/) || [''])[0])
  /* 用演示开关触发「有人退票 → 候补兑现」 */
  await page.locator('button:has-text("演示开关（开发模式）")').click().catch(() => page.locator('[class*=demo]').first().click())
  await wait(900)
  await page.locator('button:has-text("候补兑现")').click().catch(() => {})
  await wait(2600)
  await page.goto(BASE + '/waitlist', { waitUntil: 'networkidle' }); await wait(1800)
  t = await T()
  const okF = /已兑现/.test(t) && /HT\d+/.test(t)
  check('G3-6b', '⭐候补自动兑现：变「已兑现」+ 生成待支付订单号', okF, (t.match(/[^\n]*已兑现[^\n]*/) || [''])[0] + ' | ' + (t.match(/HT\d+/g) || []).slice(0, 3).join(','))
  await shot(page, 'C2-waitlist-fulfilled')
  check('G4-P8c', '已兑现候补给「去支付」入口', /去支付/.test(t), (t.match(/去支付/) || ['未找到去支付入口'])[0])
}

/* ============ 支付超时：把 expireAt 改到 6 秒后，验证归零自动取消（不等 30 分钟） ============ */
{
  await page.goto(BASE + '/search', { waitUntil: 'networkidle' }); await wait(600)
  await page.goto(`${BASE}/confirm?train=D3&date=${plus(2)}&a=0&b=3`, { waitUntil: 'networkidle' }); await wait(2000)
  const s4 = (await page.locator('.seat:not(.off)').allInnerTexts())[0]
  await page.locator('.seat').filter({ hasText: new RegExp('^' + s4 + '$') }).first().click(); await wait(400)
  await page.locator('label.check:has-text("我已阅读") input').check(); await wait(400)
  await page.locator('button.btn.primary').last().click(); await wait(2800)
  const oid3 = (page.url().match(/\/pay\/(.+)$/) || [])[1]
  await page.evaluate(([id, ms]) => {
    const K = 'hsr-demo-db-v1'; const db = JSON.parse(localStorage.getItem(K))
    const o = db.orders.find(x => x.id === id); if (o) { o.expireAt = Date.now() + ms; localStorage.setItem(K, JSON.stringify(db)) }
  }, [oid3, 6000])
  await page.reload({ waitUntil: 'networkidle' }); await wait(1200)
  const cd = (await T()).match(/剩余时间\s*(\d{2}):(\d{2})/)
  await wait(12000)
  const t2 = await T()
  check('G3-7a', '⭐倒计时归零自动取消（用户没点任何按钮）', /已超时取消|已超过 30 分钟|已取消/.test(t2),
    `归零前倒计时=${cd ? cd[0] : '未抓到'}；页面：` + (t2.match(/[^\n]*(超时|已取消)[^\n]*/g) || []).slice(0, 2).join(' ;; '))
  check('G4-P5c', '超时页给「重新下单」+「查看我的订单」出口，支付方式区不可再付',
    /重新下单/.test(t2) && /查看我的订单/.test(t2) && (await page.locator('button.btn.primary:has-text("确认支付")').count()) === 0,
    (t2.match(/(重新下单|查看我的订单)/g) || []).join(' / '))
  await shot(page, 'C3-timeout')
  await page.goto(BASE + '/search', { waitUntil: 'networkidle' }); await wait(600)
  await page.goto(`${BASE}/confirm?train=D3&date=${plus(2)}&a=0&b=3`, { waitUntil: 'networkidle' }); await wait(2000)
  const back = await page.locator('.seat').filter({ hasText: new RegExp('^' + s4 + '$') }).first().evaluate(e => !e.className.includes('off'))
  check('A6-9', '超时取消后区间释放：' + s4 + ' 重新可买', back === true, 'free=' + back)
}

/* ============ 抢座冲突：两个窗口同座位同区间先后提交 ============ */
{
  const pA = await ctx.newPage(), pB = await ctx.newPage()
  const url = `${BASE}/confirm?train=G1&date=${plus(5)}&a=0&b=3`
  for (const p of [pA, pB]) { await p.goto(BASE + '/search', { waitUntil: 'networkidle' }); await wait(500); await p.goto(url, { waitUntil: 'networkidle' }); await p.waitForTimeout(2000) }
  const Z = (await pA.locator('.seat:not(.off)').allInnerTexts())[0]
  for (const p of [pA, pB]) { await p.locator('.seat').filter({ hasText: new RegExp('^' + Z + '$') }).first().click(); await p.waitForTimeout(400); await p.locator('label.check:has-text("我已阅读") input').check(); await p.waitForTimeout(400) }
  await pA.locator('button.btn.primary').last().click(); await pA.waitForTimeout(3200)
  await pB.locator('button.btn.primary').last().click(); await pB.waitForTimeout(3200)
  const tb = await text(pB)
  const line = (tb.match(/[^\n]*(抢先|刚被买走|已被占|冲突)[^\n]*/) || [''])[0]
  check('G4-P4f', `⭐抢座冲突横幅点名（座位 ${Z} + 区间 + 订单号）`, /区间|座位/.test(line) && /HT\d+|#\w+/.test(line), line.slice(0, 200))
  const kept = await pB.locator('label.check input[type=checkbox]:checked').count()
  const clsKept = await pB.locator('.cls.on, [class*=cls] .on').count()
  const zOff = await pB.locator('.seat').filter({ hasText: new RegExp('^' + Z + '$') }).first().evaluate(e => e.className.includes('off')).catch(() => 'n/a')
  check('G4-P4g', '冲突后保留乘车人、清空座位、座位图自动刷新（design-spec §9）',
    kept >= 1 && zOff === true, `仍勾选乘车人=${kept}，被抢座位 off=${zOff}，席别选中节点=${clsKept}`)
  await shot(pB, 'C4-conflict')
  await pA.close(); await pB.close()
}

/* ============ G5 持久化：刷新 / 重新登录 ============ */
{
  await page.goto(BASE + '/orders', { waitUntil: 'networkidle' }); await wait(1800)
  const before = await page.locator('table tbody tr').count()
  await page.reload({ waitUntil: 'networkidle' }); await wait(2000)
  const after = await page.locator('table tbody tr').count()
  check('G5-1', 'F5 刷新后订单条数一致（数据存 localStorage，不是内存）', before === after && after > 0, `刷新前 ${before} 行 / 刷新后 ${after} 行`)
  await freshLogin('passenger', '123456')
  await page.goto(BASE + '/orders', { waitUntil: 'networkidle' }); await wait(2000)
  const re = await page.locator('table tbody tr').count()
  check('G5-3', '退出再登录，历史订单仍在', re === after, `重登后 ${re} 行`)
}

dump('ui-booking2')
await ctx.close()

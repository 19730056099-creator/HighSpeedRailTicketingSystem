#!/usr/bin/env node
/* =====================================================================
   v5 真后端 UI 端到端（测试岗产出）——INT-01 联调后的正式验收路径
   前提：后端 8080 + 前端 5173 已启动；在 backend/ source .env 后运行（SQL 步骤用）
   覆盖：登录→查票→选座下单→支付→退票报价弹窗→改签（含短途车次干扰=BUG-10）
        →管理端占用表（已改签灰线+姓名=BUG-08/15）→候补过期自动更新（BUG-06）
        →已发车退票入口守卫（BUG-04/Q1）→403→水印/演示开关退役→全程 0 JS 错误
   用法：cd backend && set -a && . ./.env && set +a && cd .. && node test-scripts/v5-e2e.mjs
   ===================================================================== */
import { execSync } from 'node:child_process'
import { open, shot, text, check, dump } from './lib.mjs'
const { ctx, page } = await open('v5-e2e')
const wait = m => page.waitForTimeout(m)
const T = async () => text(page)
const stamp = Math.floor(Date.now() / 1000)
const ZT = 'ZT' + (stamp % 1000)
const D = '2026-12-12'
const sql = (s) => execSync(`MYSQL_PWD="${process.env.DB_PASSWORD}" mysql -u${process.env.DB_USER} ${process.env.DB_NAME} -N -e "${s}"`, { env: process.env }).toString().trim()
let errs = []
page.on('pageerror', e => errs.push('PAGEERROR: ' + String(e).slice(0, 160)))
page.on('console', m => { if (m.type() === 'error') errs.push('CONSOLE: ' + m.text().slice(0, 160)) })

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

/* ---------- 1 登录 + 查票 ---------- */
const u1 = await loginAs('passenger', '123456')
check('E2E-1', '乘客登录落地查票页', /\/search/.test(u1), u1)
await page.goto('http://localhost:5173/?q=' + Math.random() + '#/search'); await wait(1800)
await page.locator('select').nth(0).selectOption({ label: '北京' })
await page.locator('select').nth(1).selectOption({ label: '上海' })
await page.locator('input[type=date]').first().fill(D)
await page.locator('button:has-text("查询")').click(); await wait(2200)
const rows = await page.locator('table tbody tr').allInnerTexts()
const g1 = rows.find(r => /G1/.test(r)) || ''
check('E2E-2', '查票出 G1 行：区间票价 ¥662.50 + 余票', /G1/.test(g1) && /662\.50/.test(g1) && /剩\s*\d+\s*张/.test(g1), g1.replace(/\n/g, ' ').slice(0, 150))
await shot(page, '01-search')

/* ---------- 2 选座下单 ---------- */
await page.locator('table tbody tr').filter({ hasText: 'G1' }).first().locator('button:has-text("选座购票")').click(); await wait(2400)
const seat = (await page.locator('.seat:not(.off)').allInnerTexts())[0]
await page.locator('.seat').filter({ hasText: new RegExp('^' + seat + '$') }).first().click(); await wait(400)
await page.locator('label.check:has-text("我已阅读") input').check(); await wait(300)
await page.locator('button.btn.primary').last().click(); await wait(3000)
const oid = (page.url().match(/\/pay\/(.+)$/) || [])[1]
check('E2E-3', '提交订单进支付页（HT 单号）', !!oid && /^HT/.test(oid), 'order=' + oid + ' seat=' + seat)
const payTxt = await T()
check('E2E-4', '支付页 30 分钟倒计时 + 模拟支付标注', /\d{1,2}:\d{2}/.test(payTxt) && /模拟支付/.test(payTxt), (payTxt.match(/[^\n]*(:\d{2}|模拟支付)[^\n]*/) || []).slice(0, 2).join(' | ').slice(0, 120))
await shot(page, '02-pay')
await page.locator('button.btn.primary').last().click(); await wait(2800)

/* ---------- 3 我的订单 + 退票报价弹窗 ---------- */
await page.goto('http://localhost:5173/?o=' + Math.random() + '#/orders'); await wait(2200)
const oTxt = await T()
check('E2E-5', '我的订单可见新单且已支付', oTxt.includes(oid) && /已支付/.test(oTxt), oid)
await page.locator('table tbody tr').filter({ hasText: oid }).first().click(); await wait(1600)
await page.locator('button:has-text("申请退票")').first().click(); await wait(1600)
const modal = await T()
check('E2E-6', '退票报价弹窗：档位原文 + 手续费 + 距开车小时', /手续费/.test(modal) && /距开车/.test(modal) && /小时/.test(modal), (modal.match(/[^\n]*(距开车|手续费\s*\d|命中)[^\n]*/) || []).slice(0, 3).join(' | ').slice(0, 180))
await shot(page, '03-refund-quote')
await page.locator('.modal button:has-text("取消"), .modal button:has-text("关闭"), .modal .btn:not(.primary)').first().click().catch(() => page.keyboard.press('Escape')); await wait(1000)

/* ---------- 4 改签页基线 + BUG-10（短途车次干扰） ---------- */
await page.goto('http://localhost:5173/?rb=' + Math.random() + '#/rebook/' + oid, { waitUntil: 'networkidle' }); await wait(2400)
const before = await page.locator('button:has-text("改签此车次")').count()
check('E2E-7', '改签页基线：候选列出（G9/D3）', before >= 1, '候选按钮=' + before)
/* 管理员经 UI 新增 2 站短途车次（真后端写入） */
await loginAs('admin', '123456'); await wait(1200)
await page.goto('http://localhost:5173/?n=' + Math.random() + '#/admin/trains'); await wait(2000)
await page.locator('button:has-text("新增车次")').first().click(); await wait(1600)
await page.locator('input[placeholder="如 G1"]').fill(ZT)
await page.locator('input[placeholder="站名"]').nth(0).fill('北京')
await page.locator('input[placeholder="站名"]').nth(1).fill('济南')
const tm = page.locator('input[type=time]:not([disabled])')
await tm.nth(0).fill('07:30'); await tm.nth(1).fill('09:10')
for (let i = 0; i < 3; i++) await page.locator('input[type=number]').nth(i).fill(String(100 + i * 50))
await page.locator('button:has-text("保存新车次")').click(); await wait(2400)
const admTxt = await T()
check('E2E-8', '管理端 UI 新增 2 站车次成功（真后端）', admTxt.includes(ZT), ZT + ' 出现在列表=' + admTxt.includes(ZT))
/* 乘客改签页：短途车次在场不得白屏、不得混入候选 */
await loginAs('passenger', '123456'); await wait(1200)
errs = []
await page.goto('http://localhost:5173/?rb2=' + Math.random() + '#/rebook/' + oid, { waitUntil: 'networkidle' }); await wait(2400)
const after = await page.locator('button:has-text("改签此车次")').count()
const rbTxt = await T()
check('E2E-9', '⭐BUG-10 复测：短途车次在场改签页不白屏、候选不含它', after >= 1 && rbTxt.length > 200 && !rbTxt.includes(ZT) && errs.length === 0, `候选 ${before}→${after}，文本长度=${rbTxt.length}，含${ZT}=${rbTxt.includes(ZT)}，JS错误=${errs.length}`)
await shot(page, '04-rebook-with-shorttrain')
/* 真改签：选第一候选的空闲座 */
await page.locator('button:has-text("改签此车次")').first().click(); await wait(2400)
const ns = (await page.locator('.seat:not(.off)').allInnerTexts())[0]
await page.locator('.seat').filter({ hasText: new RegExp('^' + ns + '$') }).first().click(); await wait(400)
await page.locator('label.check:has-text("我已阅读") input').check().catch(() => {}); await wait(300)
await page.locator('button:has-text("提交改签")').click(); await wait(1600)
await page.locator('.modal button.btn.primary').last().click(); await wait(2800)
const doneTxt = await T()
check('E2E-10', 'UI 改签成功（差价提示/状态保持已支付）', /改签成功|差价|已支付/.test(doneTxt), (doneTxt.match(/[^\n]*(改签|差价)[^\n]*/) || []).slice(0, 2).join(' | ').slice(0, 140))
/* 清理短途车次 */
sql(`DELETE FROM train_stop WHERE train_id=(SELECT id FROM train WHERE no='${ZT}'); DELETE FROM train_price WHERE train_id=(SELECT id FROM train WHERE no='${ZT}'); DELETE FROM train WHERE no='${ZT}';`)
console.log('  短途车次 ' + ZT + ' 已 SQL 清理')

/* ---------- 5 管理端占用表：已改签灰线 + 姓名（BUG-08/15 UI） ---------- */
await loginAs('admin', '123456'); await wait(1200)
await page.goto('http://localhost:5173/?k=' + Math.random() + '#/admin/seats'); await wait(2200)
await page.locator('select').nth(0).selectOption({ label: 'G1' }).catch(() => {})
await page.locator('input[type=date]').first().fill(D)
await page.locator('button:has-text("查询")').click(); await wait(2400)
const occTxt = await T()
const occRows = await page.locator('table tbody tr').allInnerTexts()
const row07 = occRows.find(r => /07A/.test(r)) || ''
check('E2E-11', '⭐BUG-08 UI：占用表出现「已改签」状态词 + 图例', /已改签/.test(occTxt), '状态词=' + [...new Set(occTxt.match(/已改签|已退票|已取消/g) || [])].join('/'))
check('E2E-12', '⭐BUG-15 UI：改签灰线带脱敏姓名（张*）', /张\*/.test(row07) && /已改签/.test(row07), row07.replace(/\n/g, ' ').slice(0, 140))
await shot(page, '05-occupancy-rebooked')

/* ---------- 6 BUG-06：候补过期页面自动更新（SQL 拨 deadline，停留观察） ---------- */
await loginAs('passenger', '123456'); await wait(1200)
await page.goto('http://localhost:5173/?w=' + Math.random() + '#/waitlist'); await wait(2200)
const w0 = await T()
const hasHB08 = /HB08/.test(w0) && /排队中/.test(w0)
sql(`UPDATE waitlist SET deadline=UNIX_TIMESTAMP(NOW(3))*1000-60000 WHERE code='HB08'`)
let seen = '', elapsed = 0
for (let i = 0; i < 15; i++) { await wait(3000); elapsed += 3; seen = await T(); if (/HB08[\s\S]{0,80}已作废/.test(seen)) break }
check('E2E-13', '⭐BUG-06 复测：过截止后停留页面自动变已作废（≤45s，无手动刷新）', hasHB08 && /HB08[\s\S]{0,80}已作废/.test(seen), `初始排队中=${hasHB08}，${elapsed}s 后采样命中=${/HB08[\s\S]{0,80}已作废/.test(seen)}`)
await shot(page, '06-waitlist-expired')

/* ---------- 7 BUG-04/Q1：已发车订单退票入口守卫 ---------- */
const dep0 = sql(`SELECT depart_at FROM orders WHERE code='HT20261208008223'`)
sql(`UPDATE orders SET depart_at=UNIX_TIMESTAMP(NOW(3))*1000-3600000 WHERE code='HT20261208008223'`)
await page.goto('http://localhost:5173/?d=' + Math.random() + '#/orders'); await wait(2000)
await page.locator('table tbody tr').filter({ hasText: 'HT20261208008223' }).first().click(); await wait(1500)
const dTxt = await T()
const noRefundBtn = (await page.locator('button:has-text("申请退票")').count()) === 0
check('E2E-14', '⭐BUG-04/Q1 UI：已发车订单无退票入口（提示不可退或已乘车）', noRefundBtn && (/已发车，不可退票/.test(dTxt) || /已乘车/.test(dTxt)), `无退票按钮=${noRefundBtn}，文案命中=${(dTxt.match(/[^\n]*(已发车|已乘车)[^\n]*/) || []).slice(0, 1).join('').slice(0, 60)}`)
await shot(page, '07-departed-no-refund')
sql(`UPDATE orders SET depart_at=${dep0} WHERE code='HT20261208008223'`)
console.log('  008223 depart_at 已还原')

/* ---------- 8 403 + 水印 + 演示开关退役 ---------- */
await page.goto('http://localhost:5173/?f=' + Math.random() + '#/admin/trains'); await wait(1800)
const fTxt = await T()
check('E2E-15', '乘客进管理端 URL → 403 页 + 出口', /403|无权限|没有权限/.test(fTxt) && /返回|切换账号/.test(fTxt), fTxt.replace(/\n+/g, ' | ').slice(0, 120))
check('E2E-16', '水印在、演示开关已退役（开发模式也不出现）', /课程演示数据/.test(fTxt) && !/演示开关/.test(fTxt), '水印=' + /课程演示数据/.test(fTxt) + ' 演示开关=' + /演示开关/.test(fTxt))
await shot(page, '08-403')

check('E2E-17', '全程无 JS 运行时错误', errs.length === 0, errs.join(' ;; ') || '0 条')
dump('v5-e2e')
await ctx.close()

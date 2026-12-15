/* 测试岗共用工具：持久化浏览器上下文（localStorage 跨脚本保留）+ 控制台错误采集 + 证据落盘
   用法：node test-scripts/xxx.mjs   （只新建文件，不改业务代码） */
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { chromium } = require('/home/mengzhouyi/node_modules/playwright/index.js')
import fs from 'node:fs'
import path from 'node:path'

export const ROOT = path.resolve(new URL('.', import.meta.url).pathname, '..')
export const OUT = path.join(ROOT, 'test-artifacts')
fs.mkdirSync(OUT, { recursive: true })

const results = []
let pageErrors = []

export async function open(name) {
  const ctx = await chromium.launchPersistentContext(path.join(ROOT, 'test-scripts/.profile'), {
    viewport: { width: 1440, height: 900 },
    headless: true,
  })
  const page = ctx.pages()[0] || (await ctx.newPage())
  pageErrors = []
  page.on('console', m => { if (m.type() === 'error') pageErrors.push('CONSOLE: ' + m.text().slice(0, 300)) })
  page.on('pageerror', e => pageErrors.push('PAGEERROR: ' + String(e).slice(0, 300)))
  page.on('requestfailed', r => pageErrors.push('REQFAIL: ' + r.url().slice(0, 120) + ' ' + (r.failure()?.errorText || '')))
  page.tag = name
  return { ctx, page }
}

export function shot(page, file) {
  const p = path.join(OUT, page.tag || 'misc', file + '.png')
  fs.mkdirSync(path.dirname(p), { recursive: true })
  return page.screenshot({ path: p, fullPage: true }).then(() => p)
}

export async function text(page) {
  return page.evaluate(() => document.body.innerText)
}

/** 记录一条检查结论 */
export function check(id, title, pass, actual, evidence = '') {
  results.push({ id, title, pass, actual, evidence })
  console.log(`${pass ? '✓' : '✗'} [${id}] ${title}\n    实际：${actual}${evidence ? '\n    证据：' + evidence : ''}`)
}

export function dump(name) {
  const p = path.join(OUT, 'summary.json')
  const prev = fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : []
  prev.push({ run: name, at: new Date().toISOString(), results, pageErrors })
  fs.writeFileSync(p, JSON.stringify(prev, null, 2))
  console.log(`\n--- 汇总：${results.filter(r => r.pass).length}/${results.length} 通过，控制台/请求异常 ${pageErrors.length} 条 ---`)
  if (pageErrors.length) console.log(pageErrors.slice(0, 10).join('\n'))
  fs.writeFileSync(path.join(OUT, `errors-${name}.txt`), pageErrors.join('\n'))
}

export const BASE = 'http://localhost:5173/#'

export async function login(page, user, pwd) {
  await page.goto(BASE + '/login', { waitUntil: 'networkidle' })
  await page.locator('input[placeholder="请输入账号"]').fill(user)
  await page.locator('input[placeholder="请输入密码"]').fill(pwd)
  await page.locator('button.btn.primary').last().click()
  await page.waitForTimeout(1600)
  return page.url()
}

/** 彻底退出并以指定账号登录（整页重载，避开 hash 同址不刷新的坑） */
export async function loginAs(page, user, pwd) {
  await page.goto('http://localhost:5173/?t=' + Math.floor(process.hrtime ? 0 : 0) + Math.random() + '#/login')
  await page.evaluate(() => localStorage.removeItem('hsr-session'))
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForSelector('input[placeholder="请输入账号"]', { timeout: 20000 })
  await page.locator('input[placeholder="请输入账号"]').fill(user)
  await page.locator('input[placeholder="请输入密码"]').fill(pwd)
  await page.locator('button.btn.primary').last().click()
  for (let i = 0; i < 25; i++) { await page.waitForTimeout(400); if (!/\/login/.test(page.url())) break }
  return page.url()
}

import { reactive } from 'vue'

const SKEY = 'hsr-session'
function readSession() {
  try { return JSON.parse(localStorage.getItem(SKEY) || 'null') } catch (e) { return null }
}

export const store = reactive({
  session: readSession(),
  toasts: [],
  flash: null, // 跨页横幅：支付成功 → 订单列表 等
  sweepTick: 0, // BUG-06：巡检命中超时取消/候补作废/兑现时 +1，列表页 watch 它重取数据
  mockMode: false, // 作业 1-2：后端或数据库不可用时自动降级为本地 Mock 数据
  mockReason: '' // 最近一次触发降级的原因（仅用于开发排查/提示）
})

export function setSession(s) {
  store.session = s
  if (s) localStorage.setItem(SKEY, JSON.stringify(s))
  else localStorage.removeItem(SKEY)
}

let tid = 0
export function toast(text, type = '') {
  const id = ++tid
  store.toasts.push({ id, text, type })
  setTimeout(() => {
    const i = store.toasts.findIndex(t => t.id === id)
    if (i >= 0) store.toasts.splice(i, 1)
  }, 3000)
}

export function flash(type, text) { store.flash = { type, text } }
export function takeFlash() {
  const f = store.flash
  store.flash = null
  return f
}

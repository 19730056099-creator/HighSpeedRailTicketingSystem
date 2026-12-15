/* =====================================================================
   统一请求层：所有页面只认这一层。
   INT-01（2026-12-08，学员确认）：已切换为真实后端 http://localhost:8080。
   字段契约见 backend/API_Spec.md 与 frontend-api-needs.md（camelCase、
   毫秒时间戳、金额数字元、区间 [a,b) 左闭右开）。
   mock.js 保留为演示层参考实现（npm run check:smoke 仍对它做业务规则回归），
   页面不再走 mock；演示开关按原计划（接后端后）整体退役。
   ===================================================================== */
import { store, setSession, toast } from '../store.js'
import { STATIONS } from '../utils.js'

/* 部署（2026-12-08 @运维）：改为相对路径 /api，由 nginx 同源反向代理到后端；
   本地 npm run dev 由 vite.config.js 的 proxy 转发到 localhost:8080，两种环境都不改业务代码。
   如需指向别处，构建时设 VITE_API_BASE=https://xxx/api 即可。 */
const BASE = import.meta.env.VITE_API_BASE ?? '/api'

export class ApiError extends Error {
  constructor(code, message, data) { super(message); this.code = code; this.data = data }
}

/* 统一请求：带 token、错误转 ApiError（message 为后端可直接展示的中文）、
   401 清会话（App.vue 的 watch 会跳登录页并带回原地址） */
async function req(path, { method = 'GET', body, auth = true } = {}) {
  const headers = {}
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  const token = store.session?.token
  if (auth && token) headers['Authorization'] = 'Bearer ' + token
  let res
  try {
    res = await fetch(BASE + path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined })
  } catch (e) {
    throw new ApiError('NETWORK', '无法连接服务器，请确认后端已启动后重试。')
  }
  if (res.status === 401) {
    setSession(null)
    toast('登录已过期，请重新登录', 'warn')
    throw new ApiError('AUTH', '登录已过期，请重新登录。')
  }
  const data = await res.json().catch(() => null)
  if (!res.ok) throw new ApiError(data?.code || 'INTERNAL', data?.message || '服务暂时不可用，请稍后重试。', data?.data)
  return data
}

/* 查询串：跳过空值（status=全部 由调用方先归一为空） */
function qs(params) {
  const u = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') u.set(k, v)
  }
  const s = u.toString()
  return s ? '?' + s : ''
}
const enc = encodeURIComponent

export const api = {
  /* ---- 认证 ---- */
  async login(username, pwd) {
    const s = await req('/auth/login', { method: 'POST', auth: false, body: { username, password: pwd } })
    setSession(s) // { username, name, role, token }
    return s
  },
  async register(username, pwd) {
    const s = await req('/auth/register', { method: 'POST', auth: false, body: { username, password: pwd } })
    setSession(s)
    return s
  },
  logout() {
    req('/auth/logout', { method: 'POST' }).catch(() => {}) // JWT 无状态，本地清会话即可
    setSession(null)
  },

  /* ---- 乘客：查票 / 选座（公开接口） ---- */
  async searchTrains(q) {
    const r = await req('/trains/search' + qs(q))
    /* 后端按站名过滤覆盖区间但不回传每条车次自己的站序；
       页面（BUG-02 修复）依赖 per-item a/b 取时刻/历时/下单参数，这里补齐 */
    r.list = (r.list || []).map(t => ({
      ...t,
      a: t.stops.findIndex(s => s.name === q.from),
      b: t.stops.findIndex(s => s.name === q.to)
    }))
    return r
  },
  trainDetail: no => req('/trains/' + enc(no)),
  classAvailability: ({ trainNo, date, a, b }) => req(`/trains/${enc(trainNo)}/availability` + qs({ date, a, b })),
  seatMap: ({ trainNo, cls, a, b, date }) => req(`/trains/${enc(trainNo)}/seats` + qs({ date, cls, a, b })),

  /* ---- 乘客：订单 ---- */
  createOrder: p => req('/orders', { method: 'POST', body: p }),
  getOrder: id => req('/orders/' + enc(id)),
  myOrders: ({ status, from, to } = {}) => req('/orders/mine' + qs({ status: status === '全部' ? '' : status, from, to })),
  payOrder: id => req(`/orders/${enc(id)}/pay`, { method: 'POST' }),
  cancelOrder: id => req(`/orders/${enc(id)}/cancel`, { method: 'POST' }),
  refundQuote: id => req(`/orders/${enc(id)}/refund-quote`),
  refundOrder: id => req(`/orders/${enc(id)}/refund`, { method: 'POST' }),
  rebookOptions: id => req(`/orders/${enc(id)}/rebook-options`),
  rebookOrder: (id, p) => req(`/orders/${enc(id)}/rebook`, { method: 'POST', body: p }),

  /* ---- 乘客：候补 ---- */
  myWaitlist: () => req('/waitlist/mine'),
  submitWaitlist: p => req('/waitlist', { method: 'POST', body: p }),
  cancelWaitlist: id => req(`/waitlist/${enc(id)}/cancel`, { method: 'POST' }),

  /* ---- 乘客：常用乘车人 ---- */
  listPax: () => req('/passengers'),
  savePax: ({ id, ...p }) => id
    ? req('/passengers/' + enc(id), { method: 'PUT', body: p })
    : req('/passengers', { method: 'POST', body: p }),
  deletePax: id => req('/passengers/' + enc(id), { method: 'DELETE' }),

  /* ---- 管理端 ---- */
  adminTrains: () => req('/admin/trains'),
  /* 新增走 POST（重名 → BAD_TRAIN，绝不静默覆盖）；编辑走 PUT（视图传 isNew 区分） */
  saveTrain: ({ isNew, ...p }) => isNew
    ? req('/admin/trains', { method: 'POST', body: p })
    : req('/admin/trains/' + enc(p.no), { method: 'PUT', body: p }),
  setTrainStatus: (no, status) => req(`/admin/trains/${enc(no)}/status`, { method: 'POST', body: { status } }),
  adminOrders: ({ q, status, date } = {}) => req('/admin/orders' + qs({ q, status: status === '全部' ? '' : status, date })),
  async seatOcc({ trainNo, date, cls }) {
    if (!trainNo) throw new ApiError('BAD_QUERY', '请先选择车次再查询。')
    return req('/admin/seat-occupancy' + qs({ trainNo, date, cls }))
  },
  dashboard: () => req('/admin/dashboard')
}

export { STATIONS }

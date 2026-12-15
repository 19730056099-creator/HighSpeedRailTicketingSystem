/* =====================================================================
   统一请求层：所有页面只认这一层。
   数据源策略（作业 1 第 2 题）：
   1) 默认走真实后端（BASE + /api，字段契约见 backend/API_Spec.md）；
   2) 当后端不可用（网络失败/超时）或后端数据库未正常运行（HTTP 5xx）时，
      自动降级到 src/api/mock.js 的本地演示数据（localStorage），页面无感继续可用；
   3) 降级一旦触发即锁定为 mock 模式（store.mockMode=true），页面顶部显示提示；
      若当前是 mock 会话（token='mock-local'），刷新后直接继续走 mock，不把假凭证发给
      真实后端（避免后端活着但数据库断开时 401 清会话/登出，BUG-23）；
      点击提示条“重试连接后端”先探测真实 /api/health，恢复后清掉 mock 会话重新登录真实后端。
   业务错误（4xx：参数/权限/座位冲突/状态不允许等）绝不降级，按原错误抛给页面。
   ===================================================================== */
import { store, setSession, toast } from '../store.js'
import { STATIONS } from '../utils.js'

/* 部署（2026-12-08 @运维）：默认相对路径 /api，由 nginx 同源反向代理到后端；
   本地 npm run dev 由 vite.config.js 的 proxy 转发到 localhost:8080。
   如需指向别处，构建时设 VITE_API_BASE=https://xxx/api 即可。
   （Node 自检脚本可用 process.env.VITE_API_BASE 指定真实后端地址。） */
const ENV = import.meta.env || {}
const BASE =
  ENV.VITE_API_BASE ||
  (typeof process !== 'undefined' ? process.env?.VITE_API_BASE : undefined) ||
  '/api'
const REAL_TIMEOUT_MS = 8000

export class ApiError extends Error {
  constructor(code, message, data, unavailable = false) {
    super(message)
    this.code = code
    this.data = data
    this.unavailable = unavailable // true = 后端/数据库不可用，可降级到 mock
  }
}

/* 统一请求：带 token、错误转 ApiError（message 为后端可直接展示的中文）、
   401 清会话（App.vue 的 watch 会跳登录页并带回原地址） */
async function req(path, { method = 'GET', body, auth = true } = {}) {
  const headers = {}
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  const token = store.session?.token
  if (auth && token) headers['Authorization'] = 'Bearer ' + token

  let res
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null
  const timer = ctrl ? setTimeout(() => ctrl.abort(), REAL_TIMEOUT_MS) : null
  try {
    res = await fetch(BASE + path, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: ctrl?.signal
    })
  } catch (e) {
    const aborted = e?.name === 'AbortError'
    throw new ApiError(
      aborted ? 'TIMEOUT' : 'NETWORK',
      aborted ? '服务器响应超时，已切换为本地演示数据。' : '无法连接服务器，已切换为本地演示数据。',
      undefined,
      true
    )
  } finally {
    clearTimeout(timer)
  }

  if (res.status === 401) {
    /* BUG-23：mock 会话的假凭证打到真实后端会 401——这不是真实登录过期，
       不能清会话/登出，应视为“真实后端不可用”并继续走 mock。 */
    if (token === 'mock-local') {
      throw new ApiError('UNAVAILABLE', '本地 Mock 会话不访问真实后端，继续使用演示数据。', undefined, true)
    }
    setSession(null)
    toast('登录已过期，请重新登录', 'warn')
    throw new ApiError('AUTH', '登录已过期，请重新登录。')
  }
  const data = await res.json().catch(() => null)
  if (!res.ok) {
    /* 5xx = 后端内部错误或数据库不可用（如 DB 断开时 SQL 异常 → INTERNAL 500） */
    if (res.status >= 500) {
      throw new ApiError(data?.code || 'UNAVAILABLE', data?.message || '服务暂时不可用，请稍后重试。', data?.data, true)
    }
    throw new ApiError(data?.code || 'INTERNAL', data?.message || '服务暂时不可用，请稍后重试。', data?.data)
  }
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

/* ---------------- Mock 降级基础设施 ---------------- */
let mockModule = null
async function loadMock() {
  if (!mockModule) mockModule = await import('./mock.js')
  return mockModule
}

function enterMock(err, silent = false) {
  if (!store.mockMode) {
    store.mockMode = true
    store.mockReason = typeof err === 'string' ? err : (err?.message || '后端或数据库不可用')
    console.warn('[api] 已进入本地 Mock 演示模式：', store.mockReason)
    if (!silent) toast('后端/数据库不可用，已切换为 Mock 演示数据', 'warn')
  }
}

/* 先试真实接口；仅“不可用”类错误（网络/超时/5xx）降级到 mock。
   4xx 业务错误原样抛出，页面照常展示（座位冲突/权限不足/状态不允许等）。
   BUG-23：当前若持有 mock 假凭证（token='mock-local'，刷新后仍从 localStorage 恢复），
   直接走 mock、不向真实后端发请求；否则后端活着但库断时刷新会 401 清会话登出。 */
async function withFallback(realFn, mockFn) {
  if (!store.mockMode) {
    if (store.session?.token === 'mock-local') {
      enterMock('当前为本地 Mock 演示会话，继续使用本地演示数据', true)
    } else {
      try {
        return await realFn()
      } catch (e) {
        if (!e || !e.unavailable) throw e
        enterMock(e)
      }
    }
  }
  const m = await loadMock()
  return mockFn(m)
}

/* 真实后端恢复探测（只探 /api/health，不走 mock；供“重试连接后端”按钮使用） */
export async function checkRealHealth() {
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null
  const timer = ctrl ? setTimeout(() => ctrl.abort(), 3000) : null
  try {
    const res = await fetch(BASE + '/health', { signal: ctrl?.signal })
    if (!res.ok) return false
    const data = await res.json().catch(() => null)
    return data?.status === 'ok'
  } catch (e) {
    return false
  } finally {
    clearTimeout(timer)
  }
}
const me = () => store.session?.username

export const api = {
  /* ---- 认证 ---- */
  login(username, pwd) {
    return withFallback(
      async () => {
        const s = await req('/auth/login', { method: 'POST', auth: false, body: { username, password: pwd } })
        setSession(s)
        return s
      },
      async m => {
        const s = await m.login(username, pwd)
        const session = { ...s, token: 'mock-local' }
        setSession(session)
        return session
      }
    )
  },
  register(username, pwd) {
    return withFallback(
      async () => {
        const s = await req('/auth/register', { method: 'POST', auth: false, body: { username, password: pwd } })
        setSession(s)
        return s
      },
      async m => {
        const s = await m.register(username, pwd)
        const session = { ...s, token: 'mock-local' }
        setSession(session)
        return session
      }
    )
  },
  logout() {
    if (!store.mockMode) req('/auth/logout', { method: 'POST' }).catch(() => {}) // JWT 无状态，本地清会话即可
    setSession(null)
  },

  /* ---- 乘客：查票 / 选座（公开接口） ---- */
  searchTrains(q) {
    return withFallback(
      async () => {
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
      m => m.searchTrains(q)
    )
  },
  trainDetail: no => withFallback(() => req('/trains/' + enc(no)), m => m.trainDetail(no)),
  classAvailability: q =>
    withFallback(
      () => req(`/trains/${enc(q.trainNo)}/availability` + qs({ date: q.date, a: q.a, b: q.b })),
      m => m.classAvailability(q)
    ),
  seatMap: q =>
    withFallback(
      () => req(`/trains/${enc(q.trainNo)}/seats` + qs({ date: q.date, cls: q.cls, a: q.a, b: q.b })),
      m => m.seatMap(q)
    ),

  /* ---- 乘客：订单 ---- */
  createOrder: p =>
    withFallback(
      () => req('/orders', { method: 'POST', body: p }),
      m => m.createOrder({ username: me(), ...p })
    ),
  getOrder: id => withFallback(() => req('/orders/' + enc(id)), m => m.getOrder(id)),
  myOrders: (q = {}) =>
    withFallback(
      () => req('/orders/mine' + qs({ status: q.status === '全部' ? '' : q.status, from: q.from, to: q.to })),
      m => m.myOrders({ username: me(), ...q })
    ),
  payOrder: id => withFallback(() => req(`/orders/${enc(id)}/pay`, { method: 'POST' }), m => m.payOrder(id)),
  cancelOrder: id => withFallback(() => req(`/orders/${enc(id)}/cancel`, { method: 'POST' }), m => m.cancelOrder(id)),
  refundQuote: id => withFallback(() => req(`/orders/${enc(id)}/refund-quote`), m => m.refundQuote(id)),
  refundOrder: id => withFallback(() => req(`/orders/${enc(id)}/refund`, { method: 'POST' }), m => m.refundOrder(id)),
  rebookOptions: id => withFallback(() => req(`/orders/${enc(id)}/rebook-options`), m => m.rebookOptions(id)),
  rebookOrder: (id, p) =>
    withFallback(
      () => req(`/orders/${enc(id)}/rebook`, { method: 'POST', body: p }),
      m => m.rebookOrder(id, p)
    ),

  /* ---- 乘客：候补 ---- */
  myWaitlist: () => withFallback(() => req('/waitlist/mine'), m => m.myWaitlist(me())),
  submitWaitlist: p =>
    withFallback(
      () => req('/waitlist', { method: 'POST', body: p }),
      m => m.submitWaitlist({ username: me(), ...p })
    ),
  cancelWaitlist: id =>
    withFallback(() => req(`/waitlist/${enc(id)}/cancel`, { method: 'POST' }), m => m.cancelWaitlist(id)),

  /* ---- 乘客：常用乘车人 ---- */
  listPax: () => withFallback(() => req('/passengers'), m => m.listPax(me())),
  savePax: ({ id, ...p }) =>
    withFallback(
      () =>
        id
          ? req('/passengers/' + enc(id), { method: 'PUT', body: p })
          : req('/passengers', { method: 'POST', body: p }),
      m => m.savePax({ username: me(), id, ...p })
    ),
  deletePax: id =>
    withFallback(() => req('/passengers/' + enc(id), { method: 'DELETE' }), m => m.deletePax(id)),

  /* ---- 管理端 ---- */
  adminTrains: () => withFallback(() => req('/admin/trains'), m => m.adminTrains()),
  /* 新增走 POST（重名 → BAD_TRAIN，绝不静默覆盖）；编辑走 PUT（视图传 isNew 区分） */
  saveTrain: ({ isNew, ...p }) =>
    withFallback(
      () =>
        isNew
          ? req('/admin/trains', { method: 'POST', body: p })
          : req('/admin/trains/' + enc(p.no), { method: 'PUT', body: p }),
      m => m.saveTrain(p)
    ),
  setTrainStatus: (no, status) =>
    withFallback(
      () => req(`/admin/trains/${enc(no)}/status`, { method: 'POST', body: { status } }),
      m => m.setTrainStatus(no, status)
    ),
  adminOrders: (q = {}) =>
    withFallback(
      () => req('/admin/orders' + qs({ q: q.q, status: q.status === '全部' ? '' : q.status, date: q.date })),
      m => m.adminOrders(q)
    ),
  async seatOcc(q = {}) {
    if (!q.trainNo) throw new ApiError('BAD_QUERY', '请先选择车次再查询。')
    return withFallback(
      () => req('/admin/seat-occupancy' + qs({ trainNo: q.trainNo, date: q.date, cls: q.cls })),
      m => m.seatOcc(q)
    )
  },
  dashboard: () => withFallback(() => req('/admin/dashboard'), m => m.dashboard())
}

export { STATIONS }

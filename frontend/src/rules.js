/* =====================================================================
   纯业务规则（无浏览器依赖，可单测：npm run check:rules）
   依据 design/PRD.md §6.2（分段复用）与 §6.1 F4（退票分档）
   ===================================================================== */
export const SEAT_ROWS = {
  '二等座': { from: 5, to: 10, cols: ['A', 'B', 'C', 'D'] },
  '一等座': { from: 1, to: 4, cols: ['A', 'B', 'C', 'D'] },
  '商务座': { from: 1, to: 3, cols: ['A', 'B', 'C'] }
}

export const round2 = n => Math.round(n * 100) / 100

/* 区间冲突：[s1,e1) 与 [s2,e2) 左闭右开，首尾相接不算冲突 */
export const intervalConflict = (s1, e1, s2, e2) => s1 < e2 && e1 > s2

/* 占用判定只看 待支付/已支付/已乘车；已退票/已取消/已改签视为空闲（BUG-08：与后端 API_Spec 对齐） */
export const isActiveRec = r => r.status !== '已退票' && r.status !== '已取消' && r.status !== '已改签'

export const seatFree = (recs, a, b) =>
  !(recs || []).filter(isActiveRec).some(r => intervalConflict(r.s, r.e, a, b))

/* 票价按实际乘坐区间逐段累加 */
export const priceOf = (train, cls, a, b) => {
  let s = 0
  for (let i = a; i < b; i++) s += train.price[cls][i]
  return round2(s)
}

/* 退票手续费分档（以开车时间为准）：≥8天 0% / ≥48h 5% / ≥24h 10% / <24h 20% */
export const refundTier = (departAtMs, nowMs = Date.now()) => {
  const hours = (departAtMs - nowMs) / 3600000
  if (hours >= 24 * 8) return { rate: 0, label: '距开车 8 天以上，免手续费' }
  if (hours >= 48) return { rate: 0.05, label: '距开车 48 小时以上，手续费 5%' }
  if (hours >= 24) return { rate: 0.10, label: '距开车 24 小时以上，手续费 10%' }
  return { rate: 0.20, label: '距开车不足 24 小时，手续费 20%' }
}

const pad2 = n => String(n).padStart(2, '0')
export const seatList = cls => {
  const r = SEAT_ROWS[cls], out = []
  for (let i = r.from; i <= r.to; i++) for (const c of r.cols) out.push(pad2(i) + c)
  return out
}
export const seatCar = cls => (cls === '二等座' ? '3车' : cls === '一等座' ? '1车' : '2车')
export const fullSeat = (cls, seat) => seatCar(cls) + seat
export const seatText = o => ((o.seats && o.seats.length) ? o.seats : [o.seat]).filter(Boolean).map(s => fullSeat(o.cls, s)).join('、')

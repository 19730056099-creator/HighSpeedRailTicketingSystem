/* 通用格式化与常量（文案规范见 design-spec §10） */
export const STATIONS = ['北京', '济南', '南京', '上海']
export const CLASSES = ['二等座', '一等座', '商务座']

export const pad = n => String(n).padStart(2, '0')
export const money = n => '¥' + Number(n || 0).toFixed(2)
export const fmtDate = d => {
  d = d instanceof Date ? d : new Date(d)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}
export const fmtMD = d => {
  d = d instanceof Date ? d : new Date(d)
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}
export const fmtHM = d => {
  d = d instanceof Date ? d : new Date(d)
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`
}
export const fmtDT = d => `${fmtMD(d)} ${fmtHM(d)}`
export const maskId = id => (id && id.length >= 8) ? id.slice(0, 4) + '**********' + id.slice(-4) : (id || '')
export const maskPhone = p => (p && p.length >= 11) ? p.slice(0, 3) + '****' + p.slice(7) : (p || '')
export const maskName = n => (n ? n[0] + '*' : '')
export const mmss = ms => {
  const t = Math.max(0, Math.floor(ms / 1000))
  return pad(Math.floor(t / 60)) + ':' + pad(t % 60)
}
export const hoursLater = h => new Date(Date.now() + h * 3600000)

/* 历时：X小时XX分。BUG-03：默认全程，传 a/b 则算被选区间（stops[a].dep → stops[b].arr） */
export const durText = (train, a = 0, b = train.stops.length - 1) => {
  const dep = train.stops[a] && train.stops[a].dep
  const arr = train.stops[b] && train.stops[b].arr
  if (!dep || !arr) return '—'
  const m1 = +dep.split(':')[0] * 60 + +dep.split(':')[1]
  const m2 = +arr.split(':')[0] * 60 + +arr.split(':')[1]
  return `${Math.floor((m2 - m1) / 60)}小时${pad((m2 - m1) % 60)}分`
}
export const stopName = (train, i) => (train.stops[i] || {}).name || ''
/* 某站出发时刻对应的当日时间戳 */
export const departTs = (dateStr, train, a = 0) => {
  const hm = (train.stops[a].dep || train.stops[a].arr || '00:00').split(':')
  const d = new Date(dateStr + 'T00:00:00')
  d.setHours(+hm[0], +hm[1], 0, 0)
  return d.getTime()
}

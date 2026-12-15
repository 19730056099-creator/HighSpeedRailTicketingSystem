/* 纯业务规则自检：node scripts/rules-check.mjs（npm run check:rules）
   用例来自 design/PRD.md §6.2 示例表 与 §6.1 F4 退票分档表 */
import assert from 'node:assert/strict'
import { intervalConflict, seatFree, priceOf, refundTier, seatList, isActiveRec } from '../src/rules.js'

const G1 = {
  no: 'G1',
  stops: [{ name: '北京' }, { name: '济南' }, { name: '南京' }, { name: '上海' }],
  price: { '二等座': [184.5, 259.0, 219.0], '一等座': [295.0, 414.0, 350.0], '商务座': [553.0, 776.5, 656.5] }
}

/* 1. 区间冲突判定（左闭右开，首尾相接不算冲突） */
assert.equal(intervalConflict(0, 1, 1, 2), false, '首尾相接 [0,1) 与 [1,2) 不冲突')
assert.equal(intervalConflict(0, 2, 0, 1), true, '[0,2) 与 [0,1) 重叠')
assert.equal(intervalConflict(0, 2, 1, 2), true, '[0,2) 与 [1,2) 重叠')
assert.equal(intervalConflict(1, 3, 1, 2), true, '[1,3) 与 [1,2) 重叠')
assert.equal(intervalConflict(1, 3, 2, 3), true, '[1,3) 与 [2,3) 重叠')
assert.equal(intervalConflict(0, 1, 2, 3), false, '完全不相交不冲突')

/* 2. PRD §6.2 示例：座位 3车05A 被张三[0,1)/李四[1,2)/王五[2,3) 分段买走 */
const recs05A = [
  { s: 0, e: 1, status: '已支付' },
  { s: 1, e: 2, status: '已支付' },
  { s: 2, e: 3, status: '已支付' }
]
assert.equal(seatFree(recs05A, 0, 2), false, '赵六 北京→南京 [0,2) 应被拒绝')
assert.equal(seatFree(recs05A, 1, 3), false, '刘七 济南→上海 [1,3) 应被拒绝')
assert.equal(seatFree([], 0, 3), true, '空记录全程可售')

/* 3. 已退票/已取消/已改签释放区间 */
const released = [{ s: 0, e: 1, status: '已退票' }]
assert.equal(seatFree(released, 0, 1), true, '已退票释放区间，05C 北京→济南 可再售')
assert.equal(seatFree([{ s: 0, e: 1, status: '已取消' }], 0, 1), true, '已取消释放区间')
assert.equal(seatFree([{ s: 0, e: 1, status: '待支付' }], 0, 1), false, '待支付仍占区间')
assert.equal(seatFree([{ s: 0, e: 1, status: '已乘车' }], 0, 1), false, '已乘车仍占区间（口径一致）')
assert.equal(isActiveRec({ status: '已乘车' }), true)
assert.equal(seatFree([{ s: 0, e: 1, status: '已改签' }], 0, 1), true, '已改签释放区间（BUG-08，与后端 API_Spec 对齐）')
assert.equal(isActiveRec({ status: '已改签' }), false, '已改签不算占用')

/* 4. 票价按实际区间累加 */
assert.equal(priceOf(G1, '二等座', 0, 1), 184.5, '北京→济南')
assert.equal(priceOf(G1, '二等座', 0, 2), 443.5, '北京→南京')
assert.equal(priceOf(G1, '二等座', 0, 3), 662.5, '北京→上海 全程')
assert.equal(priceOf(G1, '一等座', 1, 3), 764, '一等座 济南→上海')

/* 5. 退票分档（8天/48h/24h 边界） */
const now = Date.now()
const H = 3600000
assert.equal(refundTier(now + 192 * H, now).rate, 0, '恰好 8 天 → 0%')
assert.equal(refundTier(now + 191.9 * H, now).rate, 0.05, '不足 8 天 → 5%')
assert.equal(refundTier(now + 48 * H, now).rate, 0.05, '恰好 48 小时 → 5%')
assert.equal(refundTier(now + 47.9 * H, now).rate, 0.10, '不足 48 小时 → 10%')
assert.equal(refundTier(now + 24 * H, now).rate, 0.10, '恰好 24 小时 → 10%')
assert.equal(refundTier(now + 23.9 * H, now).rate, 0.20, '不足 24 小时 → 20%')
assert.equal(refundTier(now - 1 * H, now).rate, 0.20, '已开车 → 20% 档')

/* 6. 座位表生成 */
assert.equal(seatList('二等座').length, 24, '二等座 6 排 × 4 列')
assert.equal(seatList('商务座').length, 9, '商务座 3 排 × 3 列')
assert.equal(seatList('二等座')[0], '05A')

console.log('✓ 规则自检全部通过：区间冲突 / 首尾相接 / 退票释放 / 区间票价 / 退票分档 / 座位表')

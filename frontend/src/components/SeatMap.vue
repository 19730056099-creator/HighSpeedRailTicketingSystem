<script setup>
/* 座位图（design-spec §8.3）：本区间可买 / 已选 / 已占（红灰斜线纹）
   悬停原生 tooltip 显示该座位各区间占用情况 */
import { pad } from '../utils.js'
defineProps({
  rows: Object,            // { from, to, cols }
  seats: Array,            // [{ code, free, tip }]
  selected: Array,         // 已选座位号
  disabled: Boolean        // 提交中禁止点选
})
defineEmits(['pick'])
const seatOf = (seats, code) => seats.find(s => s.code === code) || { code, free: false, tip: '' }
</script>

<template>
  <div class="seat-box">
    <div class="seat-legend">
      <span><i class="lg"></i>本区间可买</span>
      <span><i class="lg off"></i>已被占用（不可选）</span>
      <span><i class="lg on"></i>已选中</span>
      <span style="color:#9AA3AF">悬停座位号可查看该座位各区间的占用情况</span>
    </div>
    <div class="seat-grid">
      <div class="seat-head">
        <span></span><span v-for="c in rows.cols" :key="c">{{ c }}</span><span v-if="rows.cols.length === 3"></span>
      </div>
      <div v-for="i in (rows.to - rows.from + 1)" :key="i" class="seat-row">
        <span class="seat-rowno">{{ pad(rows.from + i - 1) }}</span>
        <template v-for="c in rows.cols" :key="c">
          <button class="seat"
            :class="{ on: selected.includes(pad(rows.from + i - 1) + c), off: !seatOf(seats, pad(rows.from + i - 1) + c).free }"
            :disabled="disabled || !seatOf(seats, pad(rows.from + i - 1) + c).free"
            :title="seatOf(seats, pad(rows.from + i - 1) + c).tip"
            @click="$emit('pick', pad(rows.from + i - 1) + c)">{{ pad(rows.from + i - 1) + c }}</button>
        </template>
        <span v-if="rows.cols.length === 3"></span>
      </div>
    </div>
  </div>
</template>

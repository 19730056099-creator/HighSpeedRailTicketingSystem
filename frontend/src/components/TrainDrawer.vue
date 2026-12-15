<script setup>
import Drawer from './Drawer.vue'
import { money, durText, stopName } from '../utils.js'
import { CLASSES } from '../utils.js'
defineProps({ train: Object, a: Number, b: Number, priceByCls: Object, freeByCls: Object })
defineEmits(['close', 'book'])
</script>

<template>
  <Drawer :title="train.no + ' 车次详情'" @close="$emit('close')">
    <div class="sect-title">基础信息</div>
    <dl class="dl">
      <dt>车次号</dt><dd><b>{{ train.no }}</b>（{{ train.status }}）</dd>
      <dt>始发 / 终到</dt><dd>{{ train.stops[0].name }} → {{ train.stops[train.stops.length - 1].name }}</dd>
      <dt>全程历时</dt><dd>{{ durText(train) }}</dd>
    </dl>
    <div class="sect-title">经停站与时刻</div>
    <table class="tb">
      <thead><tr><th>站序</th><th>站名</th><th>到达</th><th>出发</th></tr></thead>
      <tbody>
        <tr v-for="(s, i) in train.stops" :key="i">
          <td>{{ i }}</td>
          <td :class="{ strong: i >= a && i <= b }">{{ s.name }}</td>
          <td class="t2">{{ s.arr || '—' }}</td>
          <td class="t2">{{ s.dep || '—' }}</td>
        </tr>
      </tbody>
    </table>
    <div class="sect-title">本次乘坐区间票价（{{ stopName(train, a) }} → {{ stopName(train, b) }}）</div>
    <table class="tb">
      <thead><tr><th>席别</th><th>区间单价</th><th>可售座位</th></tr></thead>
      <tbody>
        <tr v-for="c in CLASSES" :key="c">
          <td>{{ c }}</td>
          <td class="num">{{ money(priceByCls[c]) }}</td>
          <td>
            <span v-if="freeByCls[c]" class="avail ok">剩 {{ freeByCls[c] }} 个</span>
            <span v-else class="avail no">已售完</span>
          </td>
        </tr>
      </tbody>
    </table>
    <div style="margin-top:22px;display:flex;gap:10px">
      <button class="btn primary" @click="$emit('book')">继续购票</button>
      <button class="btn" @click="$emit('close')">返回列表</button>
    </div>
  </Drawer>
</template>

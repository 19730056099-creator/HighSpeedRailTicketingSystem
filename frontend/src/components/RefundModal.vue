<script setup>
/* 退票确认弹窗（design-spec §8.6）：命中规则原文 + 距开车时长 + 票价−手续费=实退 */
import Modal from './Modal.vue'
import { money, fmtDT, stopName } from '../utils.js'
import { seatText } from '../rules.js'
defineProps({ quote: Object, train: Object, busy: Boolean })
defineEmits(['close', 'confirm'])
</script>

<template>
  <Modal title="确认退票" @close="$emit('close')">
    <div class="banner warn"><div>退票手续费按<b>开车时间</b>自动分档，退票成功后该座位区间立即释放，可能触发候补兑现。</div></div>
    <dl class="dl">
      <dt>车次 / 区间</dt><dd>{{ train.no }}　{{ stopName(train, quote.order.a) }} → {{ stopName(train, quote.order.b) }}</dd>
      <dt>座位</dt><dd>{{ seatText(quote.order) }}</dd>
      <dt>开车时间</dt><dd>{{ fmtDT(quote.order.departAt) }}（距现在 {{ Math.floor(quote.hours) }} 小时 {{ Math.round((quote.hours % 1) * 60) }} 分）</dd>
      <dt>命中规则</dt><dd><b>{{ quote.tier.label }}</b></dd>
    </dl>
    <div style="margin-top:16px;padding:14px;background:#FCFDFE;border:1px solid #E5E7EB;border-radius:6px">
      <div style="display:flex;justify-content:space-between;padding:4px 0"><span class="t2">票价</span><span class="mono">{{ money(quote.order.amount) }}</span></div>
      <div style="display:flex;justify-content:space-between;padding:4px 0"><span class="t2">手续费（{{ Math.round(quote.tier.rate * 100) }}%）</span>
        <span class="mono" style="color:#DC2626">−{{ money(quote.fee) }}</span></div>
      <div style="display:flex;justify-content:space-between;padding:8px 0 2px;border-top:1px dashed #E5E7EB;margin-top:6px">
        <b>实退金额</b><span class="mono" style="font-weight:700;color:#16A34A;font-size:17px">{{ money(quote.back) }}</span></div>
    </div>
    <template #footer>
      <button class="btn" :disabled="busy" @click="$emit('close')">再想想</button>
      <button class="btn dangerfill" :disabled="busy" @click="$emit('confirm')">
        <span v-if="busy" class="spin"></span>{{ busy ? '退票中…' : '确认退票' }}
      </button>
    </template>
  </Modal>
</template>

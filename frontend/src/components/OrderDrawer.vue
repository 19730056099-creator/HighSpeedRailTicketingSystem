<script setup>
import Drawer from './Drawer.vue'
import Pill from './Pill.vue'
import { money, fmtDate, fmtDT, stopName } from '../utils.js'
import { seatText } from '../rules.js'
defineProps({ order: Object, train: Object, readonly: Boolean })
defineEmits(['close', 'pay', 'cancel', 'refund', 'rebook'])
</script>

<template>
  <Drawer title="订单详情" @close="$emit('close')">
    <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:16px">
      <span class="mono t2" style="font-size:12px">{{ order.id }}</span>
      <Pill :status="order.status" />
    </div>
    <div class="sect-title">行程信息</div>
    <dl class="dl">
      <dt>车次</dt><dd><b>{{ train.no }}</b>　{{ order.cls }}</dd>
      <dt>乘车日期</dt><dd>{{ fmtDate(order.departAt) }}</dd>
      <dt>出发 / 到达</dt><dd>{{ stopName(train, order.a) }} {{ train.stops[order.a].dep }} → {{ stopName(train, order.b) }} {{ train.stops[order.b].arr }}</dd>
      <dt>占用区间</dt><dd>{{ stopName(train, order.a) }} → {{ stopName(train, order.b) }}（第 {{ order.a }} 站到第 {{ order.b }} 站）</dd>
      <dt>座位</dt><dd><b>{{ seatText(order) }}</b></dd>
      <dt>乘车人</dt>
      <dd>
        <template v-for="(p, i) in order.paxDetails" :key="i">
          {{ p.name }}<template v-if="p.idMasked">（{{ p.idMasked }}）</template><template v-if="i < order.paxDetails.length - 1">、</template>
        </template>
      </dd>
    </dl>
    <div class="sect-title">费用明细</div>
    <dl class="dl">
      <dt>票价</dt><dd class="mono">{{ money(order.amount) }}</dd>
      <dt>优惠</dt><dd>—</dd>
      <dt>实付</dt><dd class="mono" style="font-weight:700">{{ money(order.amount) }}</dd>
      <template v-if="order.status === '已退票'">
        <dt>退票手续费</dt>
        <dd class="mono" style="color:#DC2626">−{{ money(order.refundFee || 0) }}（{{ order.refundTierLabel }}）</dd>
        <dt>实退金额</dt>
        <dd class="mono" style="font-weight:700;color:#16A34A">{{ money(order.amount - (order.refundFee || 0)) }}</dd>
      </template>
      <template v-if="order.rebook">
        <dt>改签记录</dt>
        <dd>{{ order.rebook.fromTrain }} → {{ order.trainNo }}，
          <span :style="{ color: order.rebook.diff > 0 ? '#DC2626' : '#16A34A', fontWeight: 600 }">
            {{ order.rebook.diff > 0 ? '补差价 ' + money(order.rebook.diff) : order.rebook.diff < 0 ? '退还差价 ' + money(-order.rebook.diff) : '无差价' }}
          </span>（{{ fmtDT(order.rebook.at) }}）
        </dd>
      </template>
    </dl>
    <div class="sect-title">操作记录</div>
    <div class="t2" style="font-size:12.5px;line-height:2">
      <template v-for="(op, i) in order.ops" :key="i">{{ fmtDT(op.at) }}　{{ op.text }}<br /></template>
    </div>
    <div v-if="!readonly" style="margin-top:22px;display:flex;gap:10px">
      <template v-if="order.status === '待支付'">
        <button class="btn primary" @click="$emit('pay', order.id)">去支付</button>
        <button class="btn danger" @click="$emit('cancel', order.id)">取消订单</button>
      </template>
      <template v-if="order.status === '已支付'">
        <button v-if="order.departAt > Date.now()" class="btn danger" @click="$emit('refund', order.id)">申请退票</button>
        <span v-else class="t2" style="font-size:12px">已发车，不可退票</span>
        <button class="btn" @click="$emit('rebook', order.id)">改签</button>
      </template>
      <button class="btn" @click="$emit('close')">关闭</button>
    </div>
    <div v-else style="margin-top:22px">
      <button class="btn" @click="$emit('close')">关闭</button>
    </div>
  </Drawer>
</template>

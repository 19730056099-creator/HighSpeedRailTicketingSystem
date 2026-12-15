<script setup>
import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { api } from '../api/index.js'
import { takeFlash } from '../store.js'
import { useLoader } from '../composables.js'
import { ref } from 'vue'
import { money, fmtDate, durText, stopName } from '../utils.js'
import { seatText } from '../rules.js'
import Banner from '../components/Banner.vue'
import Skeleton from '../components/Skeleton.vue'
import EmptyBlock from '../components/EmptyBlock.vue'
import ErrorBlock from '../components/ErrorBlock.vue'

const route = useRoute()
const router = useRouter()
const id = route.params.id
const banner = ref(takeFlash())
const { st, load } = useLoader(() => api.rebookOptions(id))
const order = computed(() => st.data?.order)
const alts = computed(() => st.data?.alts || [])

function pick(t) {
  router.push({
    path: '/confirm',
    query: { train: t.no, date: fmtDate(order.value.departAt), a: order.value.a, b: order.value.b, rebook: id }
  })
}
</script>

<template>
  <Banner v-if="banner" :type="banner.type" :text="banner.text" @close="banner = null" />
  <div class="card">
    <div class="card-h"><h2>改签：选择新车次</h2><button class="link" @click="router.push('/orders')">← 返回我的订单</button></div>
    <Skeleton v-if="st.loading && st.slow" :rows="4" />
    <ErrorBlock v-else-if="st.error" :msg="st.error" @retry="load" />
    <EmptyBlock v-else-if="!st.loading && order && !alts.length" title="没有可改签的车次"
      desc="当前没有其他运营中且经过原乘车区间的车次可改签。" btn-text="返回我的订单" @action="router.push('/orders')" />
    <div v-else-if="order" class="card-b">
      <div class="banner info"><div>原订单：<b>{{ order.trainNo }}</b>　{{ order.fromName }} → {{ order.toName }}　{{ fmtDate(order.departAt) }}　{{ order.cls }}
        　{{ seatText(order) }}　实付 <b>{{ money(order.amount) }}</b>。改签需重新选座，差价多退少补；确认后原区间立即释放，新车次按所选座位重新占用。</div></div>
      <div class="table-wrap">
        <table class="tb">
          <thead><tr>
            <th>车次</th><th>出发 → 到达</th><th>历时</th><th>{{ order.cls }} 票价</th><th>差价</th><th style="width:130px"></th>
          </tr></thead>
          <tbody>
            <tr v-for="alt in alts" :key="alt.train.no">
              <td><span class="train-no">{{ alt.train.no }}</span></td>
              <td>
                <div class="timeline">
                  <span class="arr">{{ alt.train.stops[order.a]?.dep }}</span>
                  <span class="dur">{{ durText(alt.train, order.a, order.b) }}</span>
                  <span class="arr">{{ alt.train.stops[order.b]?.arr }}</span>
                </div>
                <div class="t2" style="font-size:12px">{{ stopName(alt.train, order.a) }} → {{ stopName(alt.train, order.b) }}</div>
              </td>
              <td class="t2">{{ durText(alt.train, order.a, order.b) }}</td>
              <td class="num">{{ money(alt.price) }}</td>
              <td>
                <span v-if="alt.diff > 0" style="color:#DC2626;font-weight:600">需补 {{ money(alt.diff) }}</span>
                <span v-else-if="alt.diff < 0" style="color:#16A34A;font-weight:600">退 {{ money(-alt.diff) }}</span>
                <span v-else class="t2">无差价</span>
              </td>
              <td><button class="btn primary sm" @click="pick(alt.train)">改签此车次</button></td>
            </tr>
          </tbody>
        </table>
      </div>
      <div class="t2" style="font-size:12px;margin-top:12px">
        说明：点「改签此车次」后进入选座页重新选座，提交时弹出确认弹窗结算差价（多退少补，模拟支付）。</div>
    </div>
  </div>
</template>

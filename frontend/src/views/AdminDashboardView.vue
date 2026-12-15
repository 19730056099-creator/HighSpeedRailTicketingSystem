<script setup>
import { ref, computed } from 'vue'
import { api } from '../api/index.js'
import { toast } from '../store.js'
import { useLoader } from '../composables.js'
import { money, fmtMD } from '../utils.js'
import Pill from '../components/Pill.vue'
import Skeleton from '../components/Skeleton.vue'
import ErrorBlock from '../components/ErrorBlock.vue'
import OrderDrawer from '../components/OrderDrawer.vue'

const { st, load } = useLoader(() => api.dashboard())
const max = computed(() => st.data ? st.data.top[0][1] : 1)
const heatAlpha = v => (0.12 + (v / 100) * 0.85).toFixed(2)

const drawerOrder = ref(null)
const drawerTrain = ref(null)
async function openDrawer(id) {
  try {
    const o = await api.getOrder(id)
    drawerOrder.value = o
    drawerTrain.value = await api.trainDetail(o.trainNo)
  } catch (e) { toast(e.message, 'err') }
}
function closeDrawer() { drawerOrder.value = null; drawerTrain.value = null }
</script>

<template>
  <Skeleton v-if="st.loading && st.slow" :rows="4" />
  <ErrorBlock v-else-if="st.error" :msg="st.error" @retry="load" />
  <template v-else-if="st.data">
    <div class="kpis">
      <div v-for="kpi in st.data.kpis" :key="kpi.k" class="kpi">
        <div class="k">{{ kpi.k }}</div>
        <div class="v">{{ kpi.v }}</div>
        <div class="t2" style="font-size:12px;margin-top:6px">{{ kpi.s }}</div>
      </div>
    </div>
    <div class="card" style="margin-top:16px">
      <div class="card-h">
        <div><h2>上座率热力图（车次 × 日期）</h2><div class="sub">统计口径：已支付 + 已乘车订单占该车次可售座位区间的比例</div></div>
        <div class="t2" style="font-size:12px">颜色越深，上座率越高</div>
      </div>
      <div class="card-b">
        <div class="heat" style="grid-template-columns:70px repeat(7,1fr)">
          <div class="hr"></div>
          <div v-for="d in st.data.heat.days" :key="d" class="hh">{{ fmtMD(d) }}</div>
          <template v-for="(tr, ri) in st.data.heat.trains" :key="tr">
            <div class="hr">{{ tr }}</div>
            <div v-for="(v, ci) in st.data.heat.rows[ri]" :key="ci" class="hc"
              :style="{ background: `rgba(22,104,220,${heatAlpha(v)})`, color: v > 70 ? '#fff' : '#1F2937' }">{{ v }}%</div>
          </template>
        </div>
      </div>
    </div>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:16px;margin-top:16px">
      <div class="card">
        <div class="card-h"><div><h2>热门线路 Top 5</h2></div><div><span class="sub">按售票张数</span></div></div>
        <div class="card-b">
          <div class="bars">
            <div v-for="[name, v] in st.data.top" :key="name" class="bar-row">
              <span>{{ name }}</span>
              <div class="bar-track"><div class="bar-fill" :style="{ width: (v / max * 100).toFixed(0) + '%' }"></div></div>
              <span class="bar-val">{{ v }} 张</span>
            </div>
          </div>
        </div>
      </div>
      <div class="card">
        <div class="card-h"><div><h2>今日订单明细</h2></div><div><span class="sub">看板可下钻到订单</span></div></div>
        <div class="table-wrap">
          <table class="tb">
            <thead><tr><th>订单号</th><th>车次</th><th>金额</th><th>状态</th></tr></thead>
            <tbody>
              <tr v-for="o in st.data.todayOrders" :key="o.id" class="clickable" @click="openDrawer(o.id)">
                <td class="mono" style="font-size:12px">{{ o.id }}</td>
                <td>{{ o.trainNo }}</td>
                <td class="num">{{ money(o.amount) }}</td>
                <td><Pill :status="o.status" /></td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
    <div class="banner info" style="margin-top:16px"><div>
      看板是辅助统计页；系统主体仍是车次管理、订单管理、座位区间占用这些"列表 / 详情 / 操作"页面。</div></div>
  </template>

  <OrderDrawer v-if="drawerOrder && drawerTrain" :order="drawerOrder" :train="drawerTrain" readonly @close="closeDrawer" />
</template>

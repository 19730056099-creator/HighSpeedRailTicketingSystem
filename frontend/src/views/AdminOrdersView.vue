<script setup>
import { ref, reactive, computed } from 'vue'
import { api } from '../api/index.js'
import { toast } from '../store.js'
import { useLoader } from '../composables.js'
import { money, fmtDate, fmtDT } from '../utils.js'
import { seatText } from '../rules.js'
import Pill from '../components/Pill.vue'
import Skeleton from '../components/Skeleton.vue'
import EmptyBlock from '../components/EmptyBlock.vue'
import ErrorBlock from '../components/ErrorBlock.vue'
import OrderDrawer from '../components/OrderDrawer.vue'

const ORDER_TABS = ['全部', '待支付', '已支付', '已乘车', '已退票', '已取消']
const form = reactive({ q: '', status: '全部', date: '' })
const applied = reactive({ q: '', status: '全部', date: '' })
const { st, load } = useLoader(() => api.adminOrders({ ...applied }))
const visible = ref(10)
const shown = computed(() => (st.data || []).slice(0, visible.value))

function query() { Object.assign(applied, form); visible.value = 10; load() }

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
  <div class="card">
    <div class="card-b">
      <div class="row">
        <div class="field"><label>订单号 / 用户</label>
          <input class="input sm" v-model="form.q" placeholder="输入订单号或用户名" @keyup.enter="query" /></div>
        <div class="field"><label>状态</label>
          <select class="input sm" v-model="form.status"><option v-for="s in ORDER_TABS" :key="s">{{ s }}</option></select></div>
        <div class="field"><label>下单日期</label><input class="input sm" type="date" v-model="form.date" /></div>
        <button class="btn primary" @click="query">查询</button>
        <div class="spacer"></div>
        <div class="t2" style="font-size:12px">共 {{ (st.data || []).length }} 条</div>
      </div>
    </div>
  </div>
  <div class="card">
    <div class="card-h"><div><h2>全部订单</h2><div class="sub">管理员只读查看，不做退款等资金操作</div></div><div></div></div>
    <Skeleton v-if="st.loading && st.slow" :rows="5" />
    <ErrorBlock v-else-if="st.error" :msg="st.error" @retry="load" />
    <EmptyBlock v-else-if="!st.loading && !(st.data || []).length" title="没有订单数据" desc="没有符合筛选条件的订单。" />
    <template v-else-if="(st.data || []).length">
      <div class="table-wrap">
        <table class="tb">
          <thead><tr>
            <th style="width:170px">订单号</th><th style="width:90px">用户</th><th>车次 / 区间</th>
            <th style="width:120px">座位</th><th style="width:100px">金额</th><th style="width:90px">状态</th>
            <th style="width:150px">下单时间</th><th style="width:80px">操作</th>
          </tr></thead>
          <tbody>
            <tr v-for="o in shown" :key="o.id">
              <td class="mono" style="font-size:12px">{{ o.id }}</td>
              <td>{{ o.pax[0] }}</td>
              <td>
                <div class="strong">{{ o.trainNo }}　{{ o.fromName }} → {{ o.toName }}</div>
                <div class="t2" style="font-size:12px">{{ fmtDate(o.departAt) }} {{ o.cls }}</div>
              </td>
              <td class="mono">{{ seatText(o) }}</td>
              <td class="num">{{ money(o.amount) }}</td>
              <td><Pill :status="o.status" /></td>
              <td class="mono t2" style="font-size:12px">{{ fmtDT(o.createdAt) }}</td>
              <td><button class="link" @click="openDrawer(o.id)">详情</button></td>
            </tr>
          </tbody>
        </table>
      </div>
      <div v-if="(st.data || []).length > visible" class="load-more">
        <button class="btn sm" @click="visible += 10">加载更多（还有 {{ st.data.length - visible }} 条）</button>
      </div>
    </template>
  </div>

  <OrderDrawer v-if="drawerOrder && drawerTrain" :order="drawerOrder" :train="drawerTrain" readonly @close="closeDrawer" />
</template>

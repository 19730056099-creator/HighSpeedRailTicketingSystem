<script setup>
import { ref, reactive, computed, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { api } from '../api/index.js'
import { store, toast, takeFlash } from '../store.js'
import { useLoader } from '../composables.js'
import { money, fmtDate, stopName } from '../utils.js'
import { seatText } from '../rules.js'
import Pill from '../components/Pill.vue'
import Banner from '../components/Banner.vue'
import Skeleton from '../components/Skeleton.vue'
import EmptyBlock from '../components/EmptyBlock.vue'
import ErrorBlock from '../components/ErrorBlock.vue'
import Modal from '../components/Modal.vue'
import OrderDrawer from '../components/OrderDrawer.vue'
import RefundModal from '../components/RefundModal.vue'

const route = useRoute()
const router = useRouter()
const ORDER_TABS = ['全部', '待支付', '已支付', '已乘车', '已退票', '已取消']
const form = reactive({ status: '全部', from: '', to: '' })
const applied = reactive({ status: '全部', from: '', to: '' })
const { st, load } = useLoader(() => api.myOrders({ ...applied }))
/* BUG-06 同源：巡检自动取消超时订单/兑现生成新订单后重取列表（保留筛选条件） */
watch(() => store.sweepTick, () => load())
const visible = ref(10)
const shown = computed(() => (st.data || []).slice(0, visible.value))
const banner = ref(takeFlash())
const highlight = ref(route.query.highlight || null)
const noFilter = computed(() => applied.status === '全部' && !applied.from && !applied.to)

function query() { Object.assign(applied, form); visible.value = 10; load() }
function clearFilter() { form.status = '全部'; form.from = ''; form.to = ''; query() }

/* 订单详情抽屉 */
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

/* 取消订单（二次确认） */
const cancelId = ref(null)
const cancelBusy = ref(false)
async function doCancel() {
  cancelBusy.value = true
  try {
    await api.cancelOrder(cancelId.value)
    toast('订单已取消，座位区间已释放', 'ok')
    cancelId.value = null
    closeDrawer()
    load()
  } catch (e) { toast(e.message, 'err') } finally { cancelBusy.value = false }
}

/* 退票（弹窗明示分档手续费） */
const refundQuote = ref(null)
const refundTrain = ref(null)
const refundBusy = ref(false)
async function openRefund(id) {
  try {
    const q = await api.refundQuote(id)
    /* Q1 拍板：开车后不可退票（防报价后、弹窗前刚好发车的竞态） */
    if (q.order.departAt <= Date.now()) { toast('列车已发车，不能退票', 'err'); load(); return }
    refundQuote.value = q
    refundTrain.value = await api.trainDetail(refundQuote.value.order.trainNo)
  } catch (e) { toast(e.message, 'err') }
}
async function doRefund() {
  refundBusy.value = true
  try {
    const r = await api.refundOrder(refundQuote.value.order.id)
    let text = `退票成功，实退 ${money(r.back)}（已扣手续费 ${money(r.fee)}，${r.tier.label}）。该座位 ${stopName(refundTrain.value, r.order.a)} → ${stopName(refundTrain.value, r.order.b)} 区间已释放，可再售出。`
    if (r.fulfilled.length) text += ` 同时触发候补兑现：已生成待支付订单 ${r.fulfilled[0].order.id}。`
    banner.value = { type: 'ok', text }
    toast('退票成功，区间已释放', 'ok')
    refundQuote.value = null
    closeDrawer()
    load()
  } catch (e) { toast(e.message, 'err') } finally { refundBusy.value = false }
}
</script>

<template>
  <Banner v-if="banner" :type="banner.type" :text="banner.text" @close="banner = null" />
  <div class="card">
    <div class="card-b">
      <div class="row">
        <div class="field"><label>订单状态</label>
          <div style="display:flex;gap:6px">
            <button v-for="s in ORDER_TABS" :key="s" class="btn sm" :class="{ primary: form.status === s }"
              @click="form.status = s">{{ s }}</button>
          </div>
        </div>
        <div class="field"><label>乘车日期从</label><input class="input sm" type="date" v-model="form.from" /></div>
        <div class="field"><label>到</label><input class="input sm" type="date" v-model="form.to" /></div>
        <button class="btn primary" @click="query">查询</button>
        <button class="btn" @click="clearFilter">清空筛选</button>
        <div class="spacer"></div>
        <div class="t2" style="font-size:12px">共 {{ (st.data || []).length }} 条订单</div>
      </div>
    </div>
  </div>
  <div class="card">
    <div class="card-h"><div><h2>订单列表</h2><div class="sub">点击任意一行查看订单详情</div></div><div></div></div>
    <Skeleton v-if="st.loading && st.slow" :rows="5" />
    <ErrorBlock v-else-if="st.error" :msg="st.error" @retry="load" />
    <EmptyBlock v-else-if="!st.loading && !(st.data || []).length && noFilter"
      title="还没有订单，去挑一趟车吧" desc="选好车次和座位后，订单会出现在这里。" btn-text="去查票" @action="router.push('/search')" />
    <EmptyBlock v-else-if="!st.loading && !(st.data || []).length"
      title="没有符合筛选条件的订单" desc="试试清空状态筛选或调整日期范围。" btn-text="清空筛选条件" @action="clearFilter" />
    <template v-else-if="(st.data || []).length">
      <div class="table-wrap">
        <table class="tb">
          <thead><tr>
            <th style="width:190px">订单号</th><th>车次 / 区间</th><th style="width:120px">乘车日期</th>
            <th style="width:90px">乘车人</th><th style="width:110px">金额</th>
            <th style="width:90px">状态</th><th style="width:190px">操作</th>
          </tr></thead>
          <tbody>
            <tr v-for="o in shown" :key="o.id" class="clickable" :class="{ on: highlight === o.id }" @click="openDrawer(o.id)">
              <td class="mono" style="font-size:12px">{{ o.id }}</td>
              <td>
                <div class="strong">{{ o.trainNo }}　{{ o.fromName }} → {{ o.toName }}</div>
                <div class="t2" style="font-size:12px">{{ o.cls }}　{{ seatText(o) }}</div>
              </td>
              <td class="mono">{{ fmtDate(o.departAt) }}</td>
              <td>{{ o.pax.join('、') }}</td>
              <td class="num">{{ money(o.amount) }}</td>
              <td><Pill :status="o.status" /></td>
              <td style="white-space:nowrap">
                <template v-if="o.status === '待支付'">
                  <button class="btn primary sm" @click.stop="router.push('/pay/' + o.id)">去支付</button>
                  <button class="btn sm danger" @click.stop="cancelId = o.id">取消</button>
                </template>
                <template v-if="o.status === '已支付'">
                  <button v-if="o.departAt > Date.now()" class="btn sm danger" @click.stop="openRefund(o.id)">退票</button>
                  <span v-else class="t2" style="font-size:12px">已发车，不可退票</span>
                  <button class="btn sm" @click.stop="router.push('/rebook/' + o.id)">改签</button>
                </template>
                <button v-if="o.status === '已退票'" class="link" @click.stop="openDrawer(o.id)">查看退款</button>
                <span v-if="o.status === '已乘车' || o.status === '已取消'" class="t2" style="font-size:12px">无可用操作</span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <div v-if="(st.data || []).length > visible" class="load-more">
        <button class="btn sm" @click="visible += 10">加载更多（还有 {{ st.data.length - visible }} 条）</button>
      </div>
    </template>
  </div>

  <OrderDrawer v-if="drawerOrder && drawerTrain" :order="drawerOrder" :train="drawerTrain"
    @close="closeDrawer"
    @pay="rid => { closeDrawer(); router.push('/pay/' + rid) }"
    @cancel="rid => { cancelId = rid }"
    @refund="rid => openRefund(rid)"
    @rebook="rid => { closeDrawer(); router.push('/rebook/' + rid) }" />

  <RefundModal v-if="refundQuote && refundTrain" :quote="refundQuote" :train="refundTrain" :busy="refundBusy"
    @close="refundQuote = null" @confirm="doRefund" />

  <Modal v-if="cancelId" title="取消订单" @close="cancelId = null">
    <div class="banner warn" style="margin:0"><div>
      取消后订单 {{ cancelId }} 将变为「已取消」，所占座位区间立即释放，可被其他乘客购买。确定取消吗？
    </div></div>
    <template #footer>
      <button class="btn" :disabled="cancelBusy" @click="cancelId = null">再想想</button>
      <button class="btn dangerfill" :disabled="cancelBusy" @click="doCancel">
        <span v-if="cancelBusy" class="spin"></span>{{ cancelBusy ? '取消中…' : '确认取消' }}
      </button>
    </template>
  </Modal>
</template>

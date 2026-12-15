<script setup>
import { ref, computed, watch, onMounted, onUnmounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { api } from '../api/index.js'
import { toast, flash } from '../store.js'
import { useLoader } from '../composables.js'
import { money, fmtDate, mmss, stopName } from '../utils.js'
import { seatText } from '../rules.js'
import Pill from '../components/Pill.vue'
import Banner from '../components/Banner.vue'
import Modal from '../components/Modal.vue'
import Skeleton from '../components/Skeleton.vue'
import EmptyBlock from '../components/EmptyBlock.vue'
import ErrorBlock from '../components/ErrorBlock.vue'

const route = useRoute()
const router = useRouter()
const id = route.params.id
const { st, load } = useLoader(() => api.getOrder(id))
const order = computed(() => st.data)
const train = ref(null)
const dead = computed(() => order.value && order.value.status !== '待支付')
const banner = ref(null)
const busy = ref(false)
const payMethod = ref('wallet')
const showCancel = ref(false)
const remain = ref('--:--')
const cdCls = ref('')
let timer = null
let expiredHandled = false

watch(() => st.data, async o => {
  if (o && (!train.value || train.value.no !== o.trainNo)) {
    try { train.value = await api.trainDetail(o.trainNo) } catch (e) { /* 详情缺车次不阻塞支付页 */ }
  }
}, { immediate: true })

function tick() {
  const o = st.data
  if (!o || o.status !== '待支付') return
  const ms = o.expireAt - Date.now()
  if (ms <= 0) {
    remain.value = '00:00'
    cdCls.value = 'danger'
    clearInterval(timer)
    timer = null
    if (!expiredHandled) { expiredHandled = true; handleExpire() }
    return
  }
  remain.value = mmss(ms)
  cdCls.value = ms < 60000 ? 'danger' : ms < 300000 ? 'warn' : ''
}
async function handleExpire() {
  /* INT-01：倒计时归零即执行（design-spec §8.5）——代用户调取消接口立即释放区间；
     若后端 30 秒巡检已先取消，cancel 返回 BAD_STATUS，忽略后刷新即可 */
  await api.cancelOrder(id).catch(() => {})
  await load()
  const o = st.data
  banner.value = { type: 'warn', text: `订单 ${id} 超过 30 分钟未支付，系统已自动取消该订单；座位 ${o ? seatText(o) : ''} 的区间已释放，可被其他乘客购买。` }
  toast('支付超时，订单已自动取消，区间已释放', 'warn')
}
watch(() => st.data?.status, s => {
  if (s === '待支付') {
    expiredHandled = false
    if (!timer) timer = setInterval(tick, 1000)
    tick()
  } else if (timer) { clearInterval(timer); timer = null }
})
onMounted(() => { if (st.data?.status === '待支付' && !timer) { timer = setInterval(tick, 1000); tick() } })
onUnmounted(() => clearInterval(timer))

async function pay() {
  busy.value = true
  try {
    const o = await api.payOrder(id)
    flash('ok', `支付成功，已出票。订单 ${o.id}：${seatText(o)}，${stopName(train.value, o.a)} → ${stopName(train.value, o.b)}。电子客票信息在订单详情中查看。`)
    toast('支付成功，出票完成', 'ok')
    router.replace('/orders?highlight=' + o.id)
  } catch (e) {
    if (e.code === 'ORDER_EXPIRED') {
      await load()
      banner.value = { type: 'warn', text: `订单 ${id} 已超过 30 分钟未支付，系统自动取消，座位区间已释放。请重新下单。` }
      toast('订单已超时，无法支付', 'err')
    } else if (e.code === 'ALREADY_PAID') {
      toast(e.message, 'warn')
      router.replace('/orders?highlight=' + id)
    } else if (e.code === 'ORDER_CANCELLED') {
      toast(e.message, 'err')
      await load()
    } else toast(e.message, 'err')
  } finally { busy.value = false }
}
async function abandon() {
  busy.value = true
  try {
    await api.cancelOrder(id)
    showCancel.value = false
    toast('已放弃支付，订单已取消，座位区间已释放', 'warn')
    router.replace('/orders')
  } catch (e) { toast(e.message, 'err'); showCancel.value = false } finally { busy.value = false }
}
function reorder() {
  const o = order.value
  flash('info', `原座位 ${seatText(o)} 的 ${stopName(train.value, o.a)} → ${stopName(train.value, o.b)} 区间已释放。请重新选座后提交订单。`)
  router.push({ path: '/confirm', query: { train: o.trainNo, date: fmtDate(o.departAt), a: o.a, b: o.b } })
}
</script>

<template>
  <Banner v-if="banner" :type="banner.type" :text="banner.text" @close="banner = null" />
  <div class="card">
    <Skeleton v-if="st.loading && st.slow" :rows="4" />
    <EmptyBlock v-else-if="st.error && st.error.includes('不存在')" title="没有待支付的订单"
      desc="订单可能已经支付或超时取消。" btn-text="查看我的订单" @action="router.replace('/orders')" />
    <ErrorBlock v-else-if="st.error" :msg="st.error" @retry="load" />
    <template v-else-if="order && train">
      <div class="card-h">
        <h2>{{ dead ? (order.status === '已取消' ? '订单已超时取消' : '订单状态已变化') : '订单提交成功，请在 30 分钟内完成支付' }}</h2>
        <div>
          <span v-if="dead" class="pill r"><i></i>{{ order.status === '已取消' ? '已超时取消' : order.status }}</span>
          <template v-else>剩余时间 <span class="cd" :class="cdCls">{{ remain }}</span></template>
        </div>
      </div>
      <div v-if="dead && order.status === '已取消'" style="padding:16px 20px 0">
        <div class="banner err" style="margin:0"><div>超过 30 分钟未支付，订单已自动取消。
          座位 <b style="white-space:nowrap">{{ seatText(order) }}</b>（{{ stopName(train, order.a) }} → {{ stopName(train, order.b) }}）区间已释放，可被其他乘客购买。</div></div>
      </div>
      <div class="card-b">
        <div style="display:flex;gap:32px;align-items:flex-start">
          <div style="flex:1">
            <dl class="dl">
              <dt>订单号</dt><dd class="mono">{{ order.id }}</dd>
              <dt>车次</dt><dd><b>{{ train.no }}</b>　{{ order.cls }}</dd>
              <dt>乘车日期</dt><dd>{{ fmtDate(order.departAt) }} {{ train.stops[order.a].dep }} 开</dd>
              <dt>区间</dt><dd>{{ stopName(train, order.a) }} → {{ stopName(train, order.b) }}</dd>
              <dt>座位</dt><dd><b>{{ seatText(order) }}</b></dd>
              <dt>乘车人</dt><dd>{{ order.pax.join('、') }}</dd>
              <dt>出票状态</dt><dd><Pill :status="order.status" /></dd>
            </dl>
            <div :style="{ opacity: dead ? 0.45 : 1, pointerEvents: dead ? 'none' : 'auto' }">
              <div class="sect-title">支付方式（模拟支付，不接真实渠道）</div>
              <div class="pay-row" :class="{ on: payMethod === 'wallet' }" @click="payMethod = 'wallet'">
                <span>◎ 模拟钱包支付</span><span class="t2">余额充足</span></div>
              <div class="pay-row" :class="{ on: payMethod === 'card' }" @click="payMethod = 'card'">
                <span>◎ 模拟银行卡</span><span class="t2">尾号 8888</span></div>
            </div>
          </div>
          <div style="width:300px;text-align:right">
            <div class="t2" style="font-size:12px">应付金额</div>
            <div class="pay-amt">{{ money(order.amount) }}</div>
            <div v-if="!dead" class="banner warn" style="margin:16px 0;text-align:left;font-size:12px">
              超过 30 分钟未支付，订单将自动取消，座位区间自动释放。倒计时归零时系统会立即取消订单。
            </div>
            <template v-if="dead">
              <button v-if="order.status === '已取消'" class="btn primary block" @click="reorder">重新下单</button>
              <button class="btn block" style="margin-top:10px" @click="router.replace('/orders')">查看我的订单</button>
            </template>
            <template v-else>
              <button class="btn primary block" :disabled="busy" @click="pay">
                <span v-if="busy" class="spin"></span>{{ busy ? '支付处理中…' : '确认支付 ' + money(order.amount) }}
              </button>
              <button class="btn block" style="margin-top:10px" :disabled="busy" @click="showCancel = true">放弃支付（取消订单）</button>
            </template>
          </div>
        </div>
      </div>
    </template>
  </div>

  <Modal v-if="showCancel" title="取消订单" @close="showCancel = false">
    <div class="banner warn" style="margin:0"><div>
      取消后订单 {{ id }} 将变为「已取消」，座位 {{ order ? seatText(order) : '' }} 的区间立即释放，可被其他乘客购买。确定放弃支付吗？
    </div></div>
    <template #footer>
      <button class="btn" :disabled="busy" @click="showCancel = false">再想想</button>
      <button class="btn dangerfill" :disabled="busy" @click="abandon">
        <span v-if="busy" class="spin"></span>{{ busy ? '取消中…' : '确认取消' }}
      </button>
    </template>
  </Modal>
</template>

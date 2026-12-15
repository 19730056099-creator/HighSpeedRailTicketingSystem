<script setup>
import { ref, computed, onMounted, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { api } from '../api/index.js'
import { store, toast, takeFlash, flash } from '../store.js'
import { money, fmtDate, durText, stopName, maskId, maskPhone, CLASSES } from '../utils.js'
import { priceOf, seatText, fullSeat } from '../rules.js'
import SeatMap from '../components/SeatMap.vue'
import Modal from '../components/Modal.vue'
import Banner from '../components/Banner.vue'
import Skeleton from '../components/Skeleton.vue'
import ErrorBlock from '../components/ErrorBlock.vue'

const route = useRoute()
const router = useRouter()
const q = {
  train: route.query.train, date: route.query.date || fmtDate(Date.now()),
  a: +route.query.a || 0, b: +route.query.b || 3,
  rebook: route.query.rebook || null // 改签模式：原订单号
}

const train = ref(null)
const seatData = ref(null)
const avail = ref({})
const paxs = ref([])
const origOrder = ref(null)
const cls = ref('二等座')
const seats = ref([])
const paxIds = ref([])
const agree = ref(false)
const busy = ref(false)
const loading = ref(true)
const loadErr = ref(null)
const banner = ref(takeFlash())
const showRebookModal = ref(false)

const price = computed(() => train.value ? priceOf(train.value, cls.value, q.a, q.b) : 0)
const paxCount = computed(() => paxIds.value.length)
const total = computed(() => Math.round(price.value * Math.max(paxCount.value, 1) * 100) / 100)
const rebookDiff = computed(() => origOrder.value ? Math.round((price.value * Math.max(paxCount.value, 1) - origOrder.value.amount) * 100) / 100 : 0)

async function refreshSeats() {
  seatData.value = await api.seatMap({ trainNo: q.train, cls: cls.value, a: q.a, b: q.b, date: q.date })
}
async function refreshAvail() {
  avail.value = await api.classAvailability({ trainNo: q.train, date: q.date, a: q.a, b: q.b })
}
async function loadAll() {
  loading.value = true
  loadErr.value = null
  try {
    const [t, p] = await Promise.all([api.trainDetail(q.train), api.listPax()])
    train.value = t
    paxs.value = p
    if (q.rebook) {
      origOrder.value = await api.getOrder(q.rebook)
      cls.value = origOrder.value.cls
      const ids = (origOrder.value.paxIds || []).filter(id => p.some(x => x.id === id))
      if (ids.length) paxIds.value = ids
    }
    if (!paxIds.value.length) {
      const self = p.find(x => x.self)
      if (self) paxIds.value = [self.id]
    }
    await Promise.all([refreshSeats(), refreshAvail()])
  } catch (e) { loadErr.value = e.message } finally { loading.value = false }
}
onMounted(loadAll)

/* INT-01：真后端无 localStorage 事件；随全局 5 秒信号刷新座位图/席别余票，
   另一个窗口下单/退票后本页及时可见（替代原跨窗口 storage 监听） */
watch(() => store.sweepTick, () => {
  if (!train.value) return
  refreshSeats().catch(() => {})
  refreshAvail().catch(() => {})
})

function pickCls(c) {
  if (q.rebook && c !== cls.value) { toast('改签保留原席别', 'warn'); return }
  if (c === cls.value) return
  cls.value = c
  seats.value = []
  refreshSeats().catch(e => toast(e.message, 'err'))
}
function pickSeat(code) {
  const arr = seats.value
  const need = Math.max(paxCount.value, 1)
  if (arr.includes(code)) seats.value = arr.filter(x => x !== code)
  else if (arr.length >= need) toast('每位乘车人一个座位，已选满 ' + need + ' 个；要先取消一个再选', 'warn')
  else seats.value = [...arr, code]
}
function togglePax(id, checked) {
  if (checked) { if (!paxIds.value.includes(id)) paxIds.value = [...paxIds.value, id] }
  else paxIds.value = paxIds.value.filter(x => x !== id)
  if (seats.value.length > paxIds.value.length) seats.value = seats.value.slice(0, paxIds.value.length)
}
function validate() {
  if (!seats.value.length) { toast('请先选一个座位', 'err'); return false }
  if (!paxIds.value.length) { toast('请至少勾选一位乘车人', 'err'); return false }
  if (seats.value.length !== paxIds.value.length) { toast(`请为每位乘车人各选一个座位（已选 ${seats.value.length}/${paxIds.value.length}）`, 'err'); return false }
  if (!agree.value) { toast('请先勾选同意《购票须知》', 'err'); return false }
  return true
}
async function submit() {
  if (!validate()) return
  if (q.rebook) { showRebookModal.value = true; return }
  busy.value = true
  try {
    const o = await api.createOrder({ trainNo: q.train, date: q.date, a: q.a, b: q.b, cls: cls.value, seats: seats.value, paxIds: paxIds.value })
    toast('订单已提交，请在 30 分钟内完成支付', 'ok')
    router.push('/pay/' + o.id)
  } catch (e) {
    if (e.code === 'SEAT_CONFLICT') {
      const d = e.data
      banner.value = { type: 'err', text: `座位 ${d.seat} 的 ${d.from} → ${d.to} 这段区间刚被其他乘客抢先下单（订单 ${d.order}），该区间已不可售。座位图已自动刷新，请重新选座；你已选的席别和乘车人已保留。` }
      seats.value = []
      await refreshSeats().catch(() => {})
      toast('抢座失败：该区间已被占用，请重新选座', 'err')
    } else toast(e.message, 'err')
  } finally { busy.value = false }
}
async function rebookConfirm() {
  busy.value = true
  try {
    const r = await api.rebookOrder(q.rebook, { trainNo: q.train, seats: seats.value })
    const diffText = r.diff > 0 ? '补差价 ' + money(r.diff) : r.diff < 0 ? '退还差价 ' + money(-r.diff) : '无差价'
    flash('ok', `改签成功：新 ${q.train}，${diffText}（模拟支付）。原车次座位区间已释放，新车次已按你选的座位重新占用区间。`)
    showRebookModal.value = false
    toast('改签成功', 'ok')
    router.replace('/orders?highlight=' + r.order.id)
  } catch (e) {
    showRebookModal.value = false
    if (e.code === 'SEAT_CONFLICT') {
      const d = e.data
      banner.value = { type: 'err', text: `座位 ${d.seat} 的 ${d.from} → ${d.to} 这段区间刚被其他乘客抢先下单（订单 ${d.order}）。座位图已自动刷新，请重新选座。` }
      seats.value = []
      await refreshSeats().catch(() => {})
      toast('抢座失败：该区间已被占用，请重新选座', 'err')
    } else toast(e.message, 'err')
  } finally { busy.value = false }
}
</script>

<template>
  <Banner v-if="banner" :type="banner.type" :text="banner.text" @close="banner = null" />
  <Skeleton v-if="loading && !train" :rows="5" />
  <ErrorBlock v-else-if="loadErr" :msg="loadErr" @retry="loadAll" />
  <template v-else-if="train && seatData">
    <div class="card">
      <div class="card-b" style="display:flex;align-items:center;gap:18px;padding:16px 20px">
        <div class="train-no" style="font-size:20px">{{ train.no }}</div>
        <div>
          <div style="font-weight:600">{{ q.date }}　{{ stopName(train, q.a) }} → {{ stopName(train, q.b) }}</div>
          <div class="t2" style="font-size:12px">{{ train.stops[q.a].dep }} 开 · {{ train.stops[q.b].arr }} 到 · {{ durText(train, q.a, q.b) }} · 全程 {{ train.stops.length - 1 }} 段区间</div>
        </div>
        <div class="spacer"></div>
        <button class="link" @click="router.push(q.rebook ? '/rebook/' + q.rebook : '/search')">← {{ q.rebook ? '返回改签车次列表' : '返回车次列表' }}</button>
      </div>
    </div>

    <div v-if="q.rebook && origOrder" class="card">
      <div class="card-b">
        <div class="banner info" style="margin:0"><div>
          改签原订单：<b>{{ origOrder.trainNo }}</b>　{{ origOrder.cls }}　{{ seatText(origOrder) }}　实付 <b>{{ money(origOrder.amount) }}</b>。
          请在新车次上重新选座，确认后差价多退少补，原区间立即释放。
        </div></div>
      </div>
    </div>

    <div class="card">
      <div class="card-h"><div><h2>1. 选择席别</h2><div class="sub">票价按 {{ stopName(train, q.a) }} → {{ stopName(train, q.b) }} 区间计算</div></div><div></div></div>
      <div class="card-b">
        <div class="cls-grid">
          <div v-for="c in CLASSES" :key="c" class="cls" :class="{ on: c === cls }" @click="pickCls(c)">
            <div class="n"><span>{{ c }}</span><span class="p">{{ money(priceOf(train, c, q.a, q.b)) }}</span></div>
            <div class="s">{{ avail[c] ? (avail[c].free ? `可售 ${avail[c].free} 个座位` : '该区间已售完') : '' }}</div>
          </div>
        </div>
      </div>
    </div>

    <div class="card">
      <div class="card-h"><div><h2>2. 选择座位</h2><div class="sub">{{ seatData.car }} · {{ cls }}</div></div><div></div></div>
      <div class="card-b">
        <SeatMap :rows="seatData.rows" :seats="seatData.seats" :selected="seats" :disabled="busy" @pick="pickSeat" />
        <div style="margin-top:16px;font-size:12.5px;color:#6B7280">
          <template v-if="seats.length">已选 <b style="color:#1668DC">{{ seats.length }} / {{ Math.max(paxCount, 1) }}</b> 个座位：
            <b style="color:#1668DC">{{ seats.map(s => fullSeat(cls, s)).join('、') }}</b>（{{ stopName(train, q.a) }} → {{ stopName(train, q.b) }}）</template>
          <template v-else>请在上方点选座位（每位乘车人各选 1 个）。白底灰框座位表示这段区间没被占用，可以购买。</template>
        </div>
        <div v-if="!seatData.seats.some(s => s.free)" class="banner warn" style="margin:14px 0 0">
          <div>这段区间的座位已被占满，可以先登记候补。</div>
        </div>
        <button v-if="!seatData.seats.some(s => s.free)" class="btn sm" style="margin-top:10px"
          @click="router.push({ path: '/waitlist', query: { from: stopName(train, q.a), to: stopName(train, q.b), date: q.date } })">登记候补</button>
      </div>
    </div>

    <div class="card">
      <div class="card-h"><div><h2>3. 选择乘车人</h2></div>
        <div><button class="link" @click="router.push('/passengers')">+ 维护常用乘车人</button></div></div>
      <div class="card-b">
        <div v-if="paxs.length" style="display:flex;flex-direction:column;gap:10px">
          <label v-for="p in paxs" :key="p.id" class="check" style="padding:8px 0">
            <input type="checkbox" :checked="paxIds.includes(p.id)" @change="togglePax(p.id, $event.target.checked)" />
            <span><b>{{ p.name }}</b>　<span class="t2">{{ p.type }} {{ maskId(p.idno) }}　{{ maskPhone(p.phone) }}</span></span>
          </label>
        </div>
        <div v-else class="err-tip">还没有乘车人，请先点右上「+ 维护常用乘车人」添加。</div>
        <div v-if="paxs.length && !paxCount" class="err-tip">请至少勾选一位乘车人。</div>
      </div>
    </div>

    <div class="card">
      <div class="card-b" style="display:flex;align-items:center;justify-content:space-between;gap:16px">
        <div>
          <div class="t2" style="font-size:12px">费用合计（{{ cls }} {{ money(price) }} × {{ Math.max(paxCount, 1) }} 人）</div>
          <div style="font-size:22px;font-weight:700;color:#B45309" class="mono">{{ money(total) }}</div>
        </div>
        <div style="display:flex;align-items:center;gap:16px">
          <span class="t2" style="font-size:12px">需为 {{ Math.max(paxCount, 1) }} 位乘车人各选一个座位，已选 {{ seats.length }} 个</span>
          <label class="check"><input type="checkbox" v-model="agree" /> 我已阅读并同意《购票须知》</label>
          <button class="btn primary" :disabled="busy" @click="submit">
            <span v-if="busy" class="spin"></span>{{ busy ? '提交中…' : (q.rebook ? '提交改签' : '提交订单') }}
          </button>
        </div>
      </div>
    </div>
  </template>

  <div v-if="busy" class="page-mask"><span><span class="spin dark"></span>提交中…</span></div>

  <Modal v-if="showRebookModal" title="确认改签" @close="showRebookModal = false">
    <dl class="dl">
      <dt>原车次</dt><dd>{{ origOrder.trainNo }}　{{ fmtDate(origOrder.departAt) }}　{{ money(origOrder.amount) }}</dd>
      <dt>新车次</dt><dd><b>{{ train.no }}</b>　{{ stopName(train, q.a) }} → {{ stopName(train, q.b) }}　{{ train.stops[q.a].dep }} 开</dd>
      <dt>席别</dt><dd>{{ cls }}（保留原席别）</dd>
      <dt>新座位</dt><dd><b>{{ seats.map(s => fullSeat(cls, s)).join('、') }}</b></dd>
      <dt>新票价</dt><dd class="mono">{{ money(total) }}</dd>
    </dl>
    <div style="margin-top:14px;padding:12px 14px;border-radius:6px"
      :style="{ background: rebookDiff > 0 ? '#FDECEC' : rebookDiff < 0 ? '#E7F7ED' : '#F1F3F5' }">
      <b v-if="rebookDiff > 0" style="color:#DC2626">需补差价 {{ money(rebookDiff) }}</b>
      <b v-else-if="rebookDiff < 0" style="color:#16A34A">退还差价 {{ money(-rebookDiff) }}</b>
      <b v-else>无差价，无需补款</b>
      <span class="t2" style="font-size:12px">（模拟支付，改签成功后立即结算；原区间释放，新区间按所选座位占用）</span>
    </div>
    <template #footer>
      <button class="btn" :disabled="busy" @click="showRebookModal = false">取消</button>
      <button class="btn primary" :disabled="busy" @click="rebookConfirm">
        <span v-if="busy" class="spin"></span>{{ busy ? '改签中…' : '确认改签' }}
      </button>
    </template>
  </Modal>
</template>

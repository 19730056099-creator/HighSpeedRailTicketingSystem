<script setup>
import { ref, reactive, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { api } from '../api/index.js'
import { store, toast, takeFlash } from '../store.js'
import { useLoader } from '../composables.js'
import { STATIONS, CLASSES, fmtDate, fmtDT, hoursLater } from '../utils.js'
import Pill from '../components/Pill.vue'
import Banner from '../components/Banner.vue'
import Skeleton from '../components/Skeleton.vue'
import EmptyBlock from '../components/EmptyBlock.vue'
import ErrorBlock from '../components/ErrorBlock.vue'

const route = useRoute()
const router = useRouter()
const form = reactive({
  from: route.query.from || '北京',
  to: route.query.to || '上海',
  date: route.query.date || fmtDate(hoursLater(48)),
  cls: '二等座',
  deadline: fmtDate(hoursLater(30))
})
const busy = ref(false)
const banner = ref(takeFlash())
const { st, load } = useLoader(() => api.myWaitlist())
/* BUG-06：全局巡检把过期候补作废/兑现后重取列表，停留在本页也能及时更新 */
watch(() => store.sweepTick, () => load())

async function submit() {
  if (STATIONS.indexOf(form.from) >= STATIONS.indexOf(form.to)) { toast('出发站必须在到达站之前', 'err'); return }
  if (!form.date || !form.deadline) { toast('请填写乘车日期和候补截止时间', 'err'); return }
  busy.value = true
  try {
    const w = await api.submitWaitlist({ ...form })
    toast(`候补登记成功，当前排在第 ${w.pos} 位。有人退票将按顺序自动兑现。`, 'ok')
    load()
  } catch (e) { toast(e.message, 'err') } finally { busy.value = false }
}
async function cancel(id) {
  try {
    await api.cancelWaitlist(id)
    toast('已取消候补', 'warn')
    load()
  } catch (e) { toast(e.message, 'err') }
}
</script>

<template>
  <Banner v-if="banner" :type="banner.type" :text="banner.text" @close="banner = null" />
  <div class="card">
    <div class="card-h"><div><h2>登记候补</h2><div class="sub">按登记顺序自动兑现</div></div><div></div></div>
    <div class="card-b">
      <div class="row">
        <div class="field"><label>出发站</label>
          <select class="input" v-model="form.from"><option v-for="s in STATIONS" :key="s">{{ s }}</option></select></div>
        <div class="field"><label>到达站</label>
          <select class="input" v-model="form.to"><option v-for="s in STATIONS" :key="s">{{ s }}</option></select></div>
        <div class="field"><label>乘车日期</label><input class="input" type="date" v-model="form.date" /></div>
        <div class="field"><label>席别</label>
          <select class="input" v-model="form.cls"><option v-for="c in CLASSES" :key="c">{{ c }}</option></select></div>
        <div class="field"><label>候补截止时间</label><input class="input" type="date" v-model="form.deadline" /></div>
        <button class="btn primary" :disabled="busy" @click="submit">
          <span v-if="busy" class="spin"></span>{{ busy ? '登记中…' : '登记候补' }}
        </button>
      </div>
    </div>
  </div>
  <div class="card">
    <div class="card-h"><div><h2>我的候补</h2><div class="sub">排队中 → 已兑现 / 超时作废</div></div><div></div></div>
    <Skeleton v-if="st.loading && st.slow" :rows="3" />
    <ErrorBlock v-else-if="st.error" :msg="st.error" @retry="load" />
    <EmptyBlock v-else-if="!st.loading && !(st.data || []).length" title="暂无候补记录"
      desc="没票时先登记候补，有人退票系统会按顺序自动兑现。" btn-text="去查票" @action="router.push('/search')" />
    <div v-else-if="(st.data || []).length" class="table-wrap">
      <table class="tb">
        <thead><tr>
          <th style="width:110px">候补单号</th><th>区间 / 席别</th><th style="width:110px">乘车日期</th>
          <th style="width:130px">截止时间</th><th style="width:120px">状态</th><th style="width:140px">操作</th>
        </tr></thead>
        <tbody>
          <tr v-for="w in st.data" :key="w.id">
            <td class="mono" style="font-size:12px">{{ w.id }}</td>
            <td>
              <div class="strong">{{ w.from }} → {{ w.to }}</div>
              <div class="t2" style="font-size:12px">{{ w.cls }}<template v-if="w.status === '排队中'">　当前排在第 {{ w.pos }} 位</template></div>
            </td>
            <td class="mono">{{ w.date }}</td>
            <td class="mono t2" style="font-size:12px">{{ fmtDT(w.deadline) }}</td>
            <td><Pill :status="w.status" /></td>
            <td>
              <button v-if="w.status === '排队中'" class="btn sm danger" @click="cancel(w.id)">取消</button>
              <button v-else-if="w.status === '已兑现' && w.orderId" class="btn primary sm" @click="router.push('/pay/' + w.orderId)">去支付</button>
              <span v-else class="t2" style="font-size:12px">—</span>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>

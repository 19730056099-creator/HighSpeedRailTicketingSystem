<script setup>
import { ref, reactive, computed } from 'vue'
import { useRouter } from 'vue-router'
import { api } from '../api/index.js'
import { toast, takeFlash } from '../store.js'
import { useLoader } from '../composables.js'
import { STATIONS, money, fmtDate, durText, stopName } from '../utils.js'
import Skeleton from '../components/Skeleton.vue'
import EmptyBlock from '../components/EmptyBlock.vue'
import ErrorBlock from '../components/ErrorBlock.vue'
import Banner from '../components/Banner.vue'
import TrainDrawer from '../components/TrainDrawer.vue'

const router = useRouter()
const q = reactive({ from: '北京', to: '上海', date: fmtDate(Date.now()) })
const applied = reactive({ ...q })
const banner = ref(takeFlash())
const drawerRow = ref(null)

const { st, load } = useLoader(() => api.searchTrains({ ...applied }))
const list = computed(() => st.data?.list || [])
const rejectedMsg = ref('')
const sub = computed(() => st.data && !st.error && !rejectedMsg.value ? `共 ${list.value.length} 趟车次 · 余票与票价按你选择的区间实时计算` : '')

/* BUG-05：查询被拒时清空旧结果，不能让上一次的车次冒充新查询 */
function rejectQuery(msg, type) {
  rejectedMsg.value = msg
  st.data = { a: -1, b: -1, date: q.date, list: [] }
  st.error = null
  toast(msg, type)
}
function query() {
  if (!q.from || !q.to) return rejectQuery('请选择出发站和到达站', 'err')
  if (q.from === q.to) return rejectQuery('出发站和到达站不能相同，请重新选择。', 'err')
  if (STATIONS.indexOf(q.from) >= STATIONS.indexOf(q.to)) {
    return rejectQuery('暂时只支持"北京→济南→南京→上海"方向的查询（演示数据）', 'warn')
  }
  rejectedMsg.value = ''
  Object.assign(applied, q)
  load()
  toast('已按 ' + q.date + ' 查询 ' + q.from + ' → ' + q.to)
}
function resetDirection() { q.from = '北京'; q.to = '上海'; query() }
function book(t) {
  drawerRow.value = null
  router.push({ path: '/confirm', query: { train: t.no, date: applied.date, a: t.a, b: t.b } })
}
function goWaitlist(t) {
  router.push({ path: '/waitlist', query: { from: applied.from, to: applied.to, date: applied.date, train: t ? t.no : '' } })
}
</script>

<template>
  <Banner v-if="banner" :type="banner.type" :text="banner.text" @close="banner = null" />
  <div class="card">
    <div class="card-h"><div><h2>车次查询</h2></div><div><span class="sub">演示数据</span></div></div>
    <div class="card-b">
      <div class="row">
        <div class="field"><label>出发站</label>
          <select class="input" v-model="q.from"><option v-for="s in STATIONS" :key="s">{{ s }}</option></select></div>
        <div class="field"><label>到达站</label>
          <select class="input" v-model="q.to"><option v-for="s in STATIONS" :key="s">{{ s }}</option></select></div>
        <div class="field"><label>乘车日期</label>
          <input class="input" type="date" v-model="q.date" /></div>
        <button class="btn primary" @click="query">查询</button>
        <div class="spacer"></div>
        <div class="t2" style="font-size:12px">区间票价按实际乘坐区间累加计算</div>
      </div>
    </div>
  </div>
  <div class="card">
    <div class="card-h"><div><h2>车次列表</h2><div v-if="sub" class="sub">{{ sub }}</div></div><div></div></div>
    <Skeleton v-if="st.loading && st.slow" :rows="4" />
    <ErrorBlock v-else-if="st.error" :msg="st.error" @retry="load" />
    <EmptyBlock v-else-if="!st.loading && !list.length && rejectedMsg"
      title="该查询暂不支持" :desc="rejectedMsg + ' 已清空上一次的结果，请调整出发/到达站后重新查询。'"
      btn-text="按 北京→上海 查询" @action="resetDirection" />
    <EmptyBlock v-else-if="!st.loading && !list.length"
      title="该日期这条线路暂时没有车次"
      :desc="`出发地「${applied.from}」到「${applied.to}」，${applied.date}。可以换个日期看看，或直接登记候补。`"
      btn-text="登记候补" @action="goWaitlist(null)" />
    <div v-else-if="list.length" class="table-wrap">
      <table class="tb">
        <thead><tr>
          <th style="width:130px">车次</th><th style="width:250px">出发 → 到达（含历时）</th>
          <th>乘坐区间</th><th style="width:120px">二等座票价</th><th style="width:100px">余票</th><th style="width:150px"></th>
        </tr></thead>
        <tbody>
          <tr v-for="t in list" :key="t.no" class="clickable" @click="drawerRow = t">
            <td>
              <span class="train-no">{{ t.no }}</span>
              <div class="avail" :class="t.freeByCls['二等座'] ? 'ok' : 'no'">{{ t.freeByCls['二等座'] ? '有票' : '无票' }}</div>
            </td>
            <td>
              <div class="timeline">
                <span class="arr">{{ t.stops[t.a]?.dep || '—' }}</span>
                <span class="dur">{{ durText(t, t.a, t.b) }}</span>
                <span class="arr">{{ t.stops[t.b]?.arr || '—' }}</span>
              </div>
              <div class="t2" style="font-size:12px">{{ t.stops[t.a]?.name }} → {{ t.stops[t.b]?.name }}</div>
            </td>
            <td>{{ stopName(t, t.a) }} → {{ stopName(t, t.b) }}</td>
            <td><span class="price">{{ money(t.priceByCls['二等座']) }}</span></td>
            <td>
              <span v-if="t.freeByCls['二等座']" class="avail ok">剩 {{ t.freeByCls['二等座'] }} 张</span>
              <span v-else class="avail no">已售完</span>
            </td>
            <td style="text-align:right">
              <button v-if="t.freeByCls['二等座']" class="btn primary sm" @click.stop="book(t)">选座购票</button>
              <button v-else class="btn sm" @click.stop="goWaitlist(t)">登记候补</button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
  <TrainDrawer v-if="drawerRow" :train="drawerRow" :a="drawerRow.a" :b="drawerRow.b"
    :price-by-cls="drawerRow.priceByCls" :free-by-cls="drawerRow.freeByCls"
    @close="drawerRow = null" @book="book(drawerRow)" />
</template>

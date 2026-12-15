<script setup>
import { ref, reactive, onMounted } from 'vue'
import { useRoute } from 'vue-router'
import { api } from '../api/index.js'
import { toast } from '../store.js'
import { useLoader } from '../composables.js'
import { CLASSES, fmtDate } from '../utils.js'
import Skeleton from '../components/Skeleton.vue'
import ErrorBlock from '../components/ErrorBlock.vue'
import OccTable from '../components/OccTable.vue'

const route = useRoute()
/* BUG-01：字段名统一为 trainNo，与 api/mock.seatOcc 及 backend/API_Spec.md §7 的 ?trainNo= 对齐 */
const sel = reactive({ trainNo: route.query.trainNo || route.query.train || 'G1', date: fmtDate(Date.now()), cls: '二等座' })
const applied = reactive({ ...sel })
const trainOptions = ref([])
const { st, load } = useLoader(() => api.seatOcc({ ...applied }))

onMounted(async () => {
  try { trainOptions.value = (await api.adminTrains()).filter(t => t.status === '运营中') }
  catch (e) { trainOptions.value = [{ no: 'G1' }, { no: 'G9' }, { no: 'D3' }] }
  if (!trainOptions.value.some(t => t.no === sel.trainNo) && trainOptions.value.length) {
    sel.trainNo = trainOptions.value[0].no
    applied.trainNo = sel.trainNo
    load()
  }
})
function query() {
  Object.assign(applied, sel)
  load()
  toast('已刷新区间占用')
}
</script>

<template>
  <div class="card">
    <div class="card-h"><div><h2>座位区间占用查看</h2><div class="sub">这是"同一座位不同区间重复卖"的直接证据</div></div><div></div></div>
    <div class="card-b">
      <div class="row" style="margin-bottom:16px">
        <div class="field"><label>车次</label>
          <select class="input" v-model="sel.trainNo"><option v-for="t in trainOptions" :key="t.no">{{ t.no }}</option></select></div>
        <div class="field"><label>乘车日期</label><input class="input" type="date" v-model="sel.date" /></div>
        <div class="field"><label>席别</label>
          <select class="input" v-model="sel.cls"><option v-for="c in CLASSES" :key="c">{{ c }}</option></select></div>
        <button class="btn primary" @click="query">查询</button>
        <div class="spacer"></div>
        <div class="t2" style="font-size:12px">
          <span style="color:#16A34A">● 可售</span>　<span style="color:#9AA3AF">● 已退/已取消/已改签（区间已释放）</span>　<span style="color:#C3C9D2">— 无人占用</span>
        </div>
      </div>
      <Skeleton v-if="st.loading && st.slow" :rows="4" />
      <ErrorBlock v-else-if="st.error" :msg="st.error" @retry="load" />
      <OccTable v-else-if="st.data" :segs="st.data.segs" :rows="st.data.rows" />
      <div class="banner info" style="margin:16px 0 0">
        <div><b>怎么读这张表：</b>一行是一个座位，一列是一段相邻区间。G1 的 3车05A 第 1 段（北京→济南）被张*买了、
          第 2 段（济南→南京）被李*买了、第 3 段（南京→上海）被王*买了——首尾相接不算冲突，同一把椅子卖给了 3 个人。
          而"北京→南京"这种跨段需求会同时占用第 1、2 段，与上面两条都冲突。灰色删除线表示已退票/已取消/已改签，区间已释放、可再售。</div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, reactive, watch, onMounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { api } from '../api/index.js'
import { toast } from '../store.js'
import { CLASSES } from '../utils.js'
import Banner from '../components/Banner.vue'
import Skeleton from '../components/Skeleton.vue'
import Modal from '../components/Modal.vue'

const route = useRoute()
const router = useRouter()
const no = route.params.no
const isNew = no === 'new'

const form = reactive({
  no: '',
  stops: [{ name: '', arr: '', dep: '' }, { name: '', arr: '', dep: '' }],
  price: { '二等座': [0], '一等座': [0], '商务座': [0] }
})
const status = ref('运营中')
const loading = ref(!isNew)
const busy = ref(false)
const err = ref('')
const showStop = ref(false)
const stopBusy = ref(false)

onMounted(async () => {
  if (isNew) return
  try {
    const t = await api.trainDetail(no)
    form.no = t.no
    form.stops = t.stops.map(s => ({ name: s.name, arr: s.arr || '', dep: s.dep || '' }))
    form.price = JSON.parse(JSON.stringify(t.price))
    status.value = t.status
  } catch (e) { err.value = e.message } finally { loading.value = false }
})

/* 经停站数量变化时，票价矩阵段数同步（保留已填值） */
watch(() => form.stops.length, n => {
  for (const c of CLASSES) {
    const arr = form.price[c]
    while (arr.length < n - 1) arr.push(0)
    if (arr.length > n - 1) arr.length = Math.max(0, n - 1)
  }
})
function addStop() { form.stops.push({ name: '', arr: '', dep: '' }) }
function removeStop(i) { if (form.stops.length > 2) form.stops.splice(i, 1) }
function dwell(s) {
  if (!s.arr || !s.dep) return '—'
  const m = t => +t.split(':')[0] * 60 + +t.split(':')[1]
  return Math.max(0, m(s.dep) - m(s.arr)) + ' 分钟'
}
async function save() {
  err.value = ''
  busy.value = true
  try {
    const stops = form.stops.map((s, i) => ({
      name: s.name.trim(),
      arr: i === 0 ? '' : s.arr,
      dep: i === form.stops.length - 1 ? '' : s.dep
    }))
    await api.saveTrain({ no: form.no, stops, price: form.price, isNew })
    toast('车次已保存', 'ok')
    router.push('/admin/trains')
  } catch (e) { err.value = e.message } finally { busy.value = false }
}
async function doStop() {
  stopBusy.value = true
  try {
    await api.setTrainStatus(form.no, '已停运')
    status.value = '已停运'
    showStop.value = false
    toast('车次 ' + form.no + ' 已停运', 'warn')
  } catch (e) { toast(e.message, 'err') } finally { stopBusy.value = false }
}
</script>

<template>
  <Banner v-if="err" type="err" :text="err" @close="err = ''" />
  <div class="card">
    <div class="card-h"><h2>{{ isNew ? '新增车次' : '车次详情：' + form.no }}</h2>
      <button class="link" @click="router.push('/admin/trains')">← 返回车次列表</button></div>
    <Skeleton v-if="loading" :rows="4" />
    <div v-else class="card-b">
      <div class="row" style="margin-bottom:20px">
        <div class="field"><label>车次号</label>
          <input class="input" v-model="form.no" placeholder="如 G1" :disabled="!isNew" :style="!isNew ? 'background:#F7F9FC' : ''" /></div>
        <div class="field"><label>始发站</label><input class="input" :value="form.stops[0].name" disabled style="background:#F7F9FC" /></div>
        <div class="field"><label>终到站</label><input class="input" :value="form.stops[form.stops.length - 1].name" disabled style="background:#F7F9FC" /></div>
        <div class="field"><label>状态</label><input class="input" :value="status" disabled style="background:#F7F9FC" /></div>
      </div>
      <div class="sect-title">经停站与时刻（在下方表格中编辑）</div>
      <div class="table-wrap">
        <table class="tb">
          <thead><tr><th>站序</th><th>站名</th><th>到达时刻</th><th>出发时刻</th><th>停留</th><th style="width:70px"></th></tr></thead>
          <tbody>
            <tr v-for="(s, i) in form.stops" :key="i">
              <td>{{ i }}</td>
              <td><input class="input sm" style="width:120px;min-width:120px" v-model="s.name" placeholder="站名" /></td>
              <td><input class="input sm" type="time" style="min-width:110px" v-model="s.arr" :disabled="i === 0" /></td>
              <td><input class="input sm" type="time" style="min-width:110px" v-model="s.dep" :disabled="i === form.stops.length - 1" /></td>
              <td class="t2">{{ dwell(s) }}</td>
              <td><button class="link danger" :disabled="form.stops.length <= 2" @click="removeStop(i)">删除</button></td>
            </tr>
          </tbody>
        </table>
      </div>
      <button class="btn sm" style="margin-top:10px" @click="addStop">＋ 添加经停站</button>
      <div class="sect-title">区间票价表（每段相邻站之间的单价，票价按区间累加）</div>
      <div class="table-wrap">
        <table class="tb">
          <thead><tr><th>席别</th>
            <th v-for="(s, i) in form.stops.slice(0, -1)" :key="i">{{ s.name || '站' + i }} → {{ form.stops[i + 1].name || '站' + (i + 1) }}</th>
          </tr></thead>
          <tbody>
            <tr v-for="c in CLASSES" :key="c">
              <td class="strong">{{ c }}</td>
              <td v-for="(p, i) in form.price[c]" :key="i">
                <input class="input sm" type="number" min="0" step="0.1" style="width:100px;min-width:100px" v-model.number="form.price[c][i]" />
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <div style="margin-top:22px;display:flex;gap:10px">
        <button class="btn primary" :disabled="busy" @click="save">
          <span v-if="busy" class="spin"></span>{{ busy ? '保存中…' : (isNew ? '保存新车次' : '保存车次') }}
        </button>
        <button v-if="!isNew" class="btn" @click="router.push('/admin/seats?trainNo=' + form.no)">查看座位区间占用</button>
        <button v-if="!isNew && status === '运营中'" class="btn danger" @click="showStop = true">停运该车次</button>
      </div>
    </div>
  </div>

  <Modal v-if="showStop" title="停运车次" @close="showStop = false">
    <div class="banner warn" style="margin:0"><div>
      停运后车次 <b>{{ form.no }}</b> 将从乘客端查票列表消失，不能再购票；已售出的车票仍然有效。确定停运吗？
    </div></div>
    <template #footer>
      <button class="btn" :disabled="stopBusy" @click="showStop = false">取消</button>
      <button class="btn dangerfill" :disabled="stopBusy" @click="doStop">
        <span v-if="stopBusy" class="spin"></span>{{ stopBusy ? '停运中…' : '确认停运' }}
      </button>
    </template>
  </Modal>
</template>

<script setup>
import { ref } from 'vue'
import { useRouter } from 'vue-router'
import { api } from '../api/index.js'
import { toast, takeFlash } from '../store.js'
import { useLoader } from '../composables.js'
import { durText } from '../utils.js'
import Pill from '../components/Pill.vue'
import Banner from '../components/Banner.vue'
import Skeleton from '../components/Skeleton.vue'
import EmptyBlock from '../components/EmptyBlock.vue'
import ErrorBlock from '../components/ErrorBlock.vue'
import Modal from '../components/Modal.vue'

const router = useRouter()
const { st, load } = useLoader(() => api.adminTrains())
const banner = ref(takeFlash())
const stopTarget = ref(null)
const stopBusy = ref(false)

async function doStop() {
  stopBusy.value = true
  try {
    const t = await api.setTrainStatus(stopTarget.value.no, '已停运')
    banner.value = { type: 'warn', text: `车次 ${t.no} 已停运。乘客端查票列表将不再显示该车次；已售出的车票仍然有效，管理员可在订单管理中查看到。` }
    toast('车次 ' + t.no + ' 已停运', 'warn')
    stopTarget.value = null
    load()
  } catch (e) { toast(e.message, 'err') } finally { stopBusy.value = false }
}
async function resume(t) {
  try {
    await api.setTrainStatus(t.no, '运营中')
    toast('车次已恢复运营', 'ok')
    load()
  } catch (e) { toast(e.message, 'err') }
}
</script>

<template>
  <Banner v-if="banner" :type="banner.type" :text="banner.text" @close="banner = null" />
  <div class="card">
    <div class="card-h">
      <div><h2>车次管理</h2><div class="sub">车次停运后在乘客端查票列表中不再出现，已售票不受影响</div></div>
      <div><button class="btn primary sm" @click="router.push('/admin/train/new')">＋ 新增车次</button></div>
    </div>
    <Skeleton v-if="st.loading && st.slow" :rows="3" />
    <ErrorBlock v-else-if="st.error" :msg="st.error" @retry="load" />
    <EmptyBlock v-else-if="!st.loading && !(st.data || []).length" title="还没有车次"
      desc="新增车次后可录入经停站与区间票价。" btn-text="新增车次" @action="router.push('/admin/train/new')" />
    <div v-else-if="(st.data || []).length" class="table-wrap">
      <table class="tb">
        <thead><tr>
          <th style="width:110px">车次号</th><th>始发 → 终到</th><th style="width:110px">经停站</th>
          <th style="width:140px">席别</th><th style="width:110px">状态</th><th style="width:200px">操作</th>
        </tr></thead>
        <tbody>
          <tr v-for="t in st.data" :key="t.no">
            <td><span class="train-no">{{ t.no }}</span></td>
            <td>
              <div class="strong">{{ t.stops[0].name }} → {{ t.stops[t.stops.length - 1].name }}</div>
              <div class="t2" style="font-size:12px">{{ t.stops[0].dep }} 开 · {{ durText(t) }}</div>
            </td>
            <td>{{ t.stops.length }} 站</td>
            <td class="t2" style="font-size:12px">二等 / 一等 / 商务</td>
            <td><Pill :status="t.status" /></td>
            <td>
              <button class="link" @click="router.push('/admin/train/' + t.no)">查看 / 编辑</button>
              <button v-if="t.status === '运营中'" class="link danger" @click="stopTarget = t">停运</button>
              <button v-else class="link" @click="resume(t)">恢复运营</button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>

  <Modal v-if="stopTarget" title="停运车次" @close="stopTarget = null">
    <div class="banner warn" style="margin:0"><div>
      停运后车次 <b>{{ stopTarget.no }}</b> 将从乘客端查票列表消失，不能再购票；已售出的车票仍然有效。确定停运吗？
    </div></div>
    <template #footer>
      <button class="btn" :disabled="stopBusy" @click="stopTarget = null">取消</button>
      <button class="btn dangerfill" :disabled="stopBusy" @click="doStop">
        <span v-if="stopBusy" class="spin"></span>{{ stopBusy ? '停运中…' : '确认停运' }}
      </button>
    </template>
  </Modal>
</template>

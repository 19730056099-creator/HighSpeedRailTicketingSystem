<script setup>
import { ref, reactive, nextTick } from 'vue'
import { api } from '../api/index.js'
import { toast, takeFlash } from '../store.js'
import { useLoader } from '../composables.js'
import { maskId, maskPhone } from '../utils.js'
import Banner from '../components/Banner.vue'
import Skeleton from '../components/Skeleton.vue'
import EmptyBlock from '../components/EmptyBlock.vue'
import ErrorBlock from '../components/ErrorBlock.vue'
import Modal from '../components/Modal.vue'

const { st, load } = useLoader(() => api.listPax())
const banner = ref(takeFlash())
const TYPES = ['居民身份证', '护照', '港澳居民来往内地通行证']

/* 新增 / 编辑弹窗 */
const showModal = ref(false)
const form = reactive({ id: null, name: '', type: '居民身份证', idno: '', phone: '' })
const errs = reactive({ name: '', idno: '', phone: '' })
const busy = ref(false)
const nameInput = ref(null)

function openNew() {
  Object.assign(form, { id: null, name: '', type: '居民身份证', idno: '', phone: '' })
  Object.assign(errs, { name: '', idno: '', phone: '' })
  showModal.value = true
  nextTick(() => nameInput.value?.focus())
}
function openEdit(p) {
  Object.assign(form, { id: p.id, name: p.name, type: p.type, idno: p.idno, phone: p.phone })
  Object.assign(errs, { name: '', idno: '', phone: '' })
  showModal.value = true
  nextTick(() => nameInput.value?.focus())
}
async function save() {
  errs.name = errs.idno = errs.phone = ''
  if (!form.name.trim()) errs.name = '请填写姓名。'
  if (form.type === '居民身份证' && !/^\d{17}[\dXx]$/.test(form.idno)) errs.idno = '居民身份证号应为 18 位（最后一位可为 X）。'
  if (!/^1\d{10}$/.test(form.phone)) errs.phone = '手机号应为 11 位数字。'
  if (errs.name || errs.idno || errs.phone) return
  busy.value = true
  try {
    await api.savePax({ ...form })
    toast('乘车人信息已保存。证件号在界面上以脱敏形式显示。', 'ok')
    showModal.value = false
    load()
  } catch (e) { toast(e.message, 'err') } finally { busy.value = false }
}

/* 删除（二次确认；本人不可删） */
const delTarget = ref(null)
const delBusy = ref(false)
function askDel(p) {
  if (p.self) { toast('本人乘车人信息不能删除', 'err'); return }
  delTarget.value = p
}
async function doDel() {
  delBusy.value = true
  try {
    await api.deletePax(delTarget.value.id)
    toast('已删除乘车人 ' + delTarget.value.name, 'ok')
    delTarget.value = null
    load()
  } catch (e) { toast(e.message, 'err') } finally { delBusy.value = false }
}
</script>

<template>
  <Banner v-if="banner" :type="banner.type" :text="banner.text" @close="banner = null" />
  <div class="card">
    <div class="card-h">
      <div><h2>常用乘车人</h2><div class="sub">证件号在库中加密/脱敏保存，界面只显示前后各 4 位</div></div>
      <div><button class="btn primary sm" @click="openNew">+ 新增乘车人</button></div>
    </div>
    <Skeleton v-if="st.loading && st.slow" :rows="3" />
    <ErrorBlock v-else-if="st.error" :msg="st.error" @retry="load" />
    <EmptyBlock v-else-if="!st.loading && !(st.data || []).length" title="还没有添加乘车人"
      desc="买票前需要先添加乘车人，证件号会脱敏保存与显示。" btn-text="新增乘车人" @action="openNew" />
    <div v-else-if="(st.data || []).length" class="table-wrap">
      <table class="tb">
        <thead><tr>
          <th style="width:120px">姓名</th><th style="width:110px">证件类型</th><th>证件号（脱敏显示）</th>
          <th style="width:150px">手机号</th><th style="width:150px">操作</th>
        </tr></thead>
        <tbody>
          <tr v-for="p in st.data" :key="p.id">
            <td class="strong">{{ p.name }} <span v-if="p.self" class="pill b" style="height:20px">本人</span></td>
            <td class="t2">{{ p.type }}</td>
            <td class="mono">{{ maskId(p.idno) }}</td>
            <td class="mono">{{ maskPhone(p.phone) }}</td>
            <td>
              <button class="link" @click="openEdit(p)">编辑</button>
              <button class="link danger" @click="askDel(p)">删除</button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>

  <Modal v-if="showModal" :title="form.id ? '编辑乘车人' : '新增乘车人'" @close="showModal = false">
    <div class="field" style="margin-bottom:14px"><label>姓名</label>
      <input ref="nameInput" class="input" :class="{ err: errs.name }" v-model="form.name" placeholder="与证件一致的真实姓名" />
      <span v-if="errs.name" class="err-tip">{{ errs.name }}</span></div>
    <div class="field" style="margin-bottom:14px"><label>证件类型</label>
      <select class="input" v-model="form.type"><option v-for="t in TYPES" :key="t">{{ t }}</option></select></div>
    <div class="field" style="margin-bottom:14px"><label>证件号</label>
      <input class="input" :class="{ err: errs.idno }" v-model="form.idno" placeholder="18 位身份证号" maxlength="18" />
      <span v-if="errs.idno" class="err-tip">{{ errs.idno }}</span>
      <span class="err-tip" style="color:#6B7280">演示环境请勿填写真实身份证号</span></div>
    <div class="field"><label>手机号</label>
      <input class="input" :class="{ err: errs.phone }" v-model="form.phone" placeholder="11 位手机号" maxlength="11" />
      <span v-if="errs.phone" class="err-tip">{{ errs.phone }}</span></div>
    <template #footer>
      <button class="btn" :disabled="busy" @click="showModal = false">取消</button>
      <button class="btn primary" :disabled="busy" @click="save">
        <span v-if="busy" class="spin"></span>{{ busy ? '保存中…' : '保存' }}
      </button>
    </template>
  </Modal>

  <Modal v-if="delTarget" title="删除乘车人" @close="delTarget = null">
    <div class="banner warn" style="margin:0"><div>确定删除乘车人「{{ delTarget.name }}」吗？删除后买票时不能再勾选该乘车人。</div></div>
    <template #footer>
      <button class="btn" :disabled="delBusy" @click="delTarget = null">取消</button>
      <button class="btn dangerfill" :disabled="delBusy" @click="doDel">
        <span v-if="delBusy" class="spin"></span>{{ delBusy ? '删除中…' : '确认删除' }}
      </button>
    </template>
  </Modal>
</template>

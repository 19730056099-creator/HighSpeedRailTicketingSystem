<script setup>
import { ref, computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { api } from '../api/index.js'
import { toast } from '../store.js'

const route = useRoute()
const router = useRouter()
const tab = ref('login')
const acc = ref('passenger')
const pwd = ref('123456')
const pwd2 = ref('')
const err = ref('')
const busy = ref(false)
const isReg = computed(() => tab.value === 'reg')

function switchTab(t) {
  tab.value = t
  err.value = ''
  if (t === 'reg') { acc.value = ''; pwd.value = ''; pwd2.value = '' }
  else { acc.value = 'passenger'; pwd.value = '123456' }
}
async function submit() {
  err.value = ''
  if (!acc.value.trim() || !pwd.value) { err.value = '账号和密码不能为空。'; return }
  if (pwd.value.length < 6) { err.value = '密码至少 6 位。'; return }
  if (isReg.value && pwd.value !== pwd2.value) { err.value = '两次输入的密码不一致。'; return }
  busy.value = true
  try {
    const s = isReg.value
      ? await api.register(acc.value.trim(), pwd.value)
      : await api.login(acc.value.trim(), pwd.value)
    toast(isReg.value ? '注册成功，欢迎使用' : '登录成功，欢迎 ' + s.name, 'ok')
    const redirect = route.query.redirect
    router.replace(redirect && redirect.startsWith('/') ? redirect : (s.role === 'admin' ? '/admin/trains' : '/search'))
  } catch (e) {
    err.value = e.message
  } finally { busy.value = false }
}
</script>

<template>
  <div class="login-wrap">
    <div class="login-card">
      <div class="brand">
        <span class="logo">铁</span>
        <div>
          <h1>高铁购票系统</h1>
          <p class="t2" style="font-size:12.5px">软件工程课程设计 · 全部为演示数据</p>
        </div>
      </div>
      <div class="tabs">
        <button class="tab" :class="{ on: !isReg }" @click="switchTab('login')">登录</button>
        <button class="tab" :class="{ on: isReg }" @click="switchTab('reg')">注册</button>
      </div>
      <div v-if="err" class="banner err"><div>{{ err }}</div></div>
      <div class="field"><label>账号</label>
        <input class="input" v-model="acc" placeholder="请输入账号" @keyup.enter="submit" /></div>
      <div class="field"><label>密码</label>
        <input class="input" v-model="pwd" type="password" placeholder="请输入密码" @keyup.enter="submit" /></div>
      <div v-if="isReg" class="field"><label>确认密码</label>
        <input class="input" v-model="pwd2" type="password" placeholder="请再次输入密码" @keyup.enter="submit" /></div>
      <button class="btn primary block" :disabled="busy" style="margin-top:4px" @click="submit">
        <span v-if="busy" class="spin"></span>{{ busy ? '提交中…' : (isReg ? '注册并登录' : '登录') }}
      </button>
      <div class="demo-acc">
        <b>演示账号</b><br />
        乘客：<b>passenger</b> / 123456　管理员：<b>admin</b> / 123456<br />
        密码在真实系统中以加盐哈希方式存储；本演示环境同样不存明文密码。
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed } from 'vue'
import { useRouter } from 'vue-router'
import { store, toast } from '../store.js'
import { api } from '../api/index.js'

const router = useRouter()
const isAdmin = computed(() => store.session?.role === 'admin')
function switchAccount() {
  api.logout()
  toast('请重新登录', 'warn')
  router.push('/login')
}
</script>

<template>
  <div class="card">
    <div class="empty" style="padding:80px 20px">
      <div class="ico" style="background:#FDECEC;color:#DC2626">403</div>
      <h3>没有访问权限</h3>
      <p>当前账号角色为「{{ isAdmin ? '管理员' : '乘客' }}」，不能访问{{ isAdmin ? '乘客端' : '管理端' }}页面。</p>
      <div style="display:flex;gap:10px;justify-content:center">
        <button class="btn primary" @click="router.push(isAdmin ? '/admin/trains' : '/search')">
          {{ isAdmin ? '返回车次管理' : '返回查票页' }}
        </button>
        <button class="btn" @click="switchAccount">切换账号</button>
      </div>
    </div>
  </div>
</template>

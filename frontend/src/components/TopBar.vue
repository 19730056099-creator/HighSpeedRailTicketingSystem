<script setup>
import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { store, toast } from '../store.js'
import { api } from '../api/index.js'

const route = useRoute()
const router = useRouter()
const menus = computed(() => store.session?.role === 'admin'
  ? [['/admin/trains', '车次管理'], ['/admin/orders', '订单管理'], ['/admin/seats', '座位区间占用'], ['/admin/dashboard', '运营数据看板']]
  : [['/search', '查票'], ['/orders', '我的订单'], ['/waitlist', '候补'], ['/passengers', '常用乘车人']])
function isOn(path) {
  if (path === '/admin/trains') return route.path.startsWith('/admin/train')
  return route.path === path
}
function logout() {
  api.logout()
  toast('已退出登录', 'ok')
  router.push('/login')
}
</script>

<template>
  <header class="topbar">
    <div class="container bar">
      <div class="brand-sm"><span class="logo">铁</span><b>高铁购票系统</b></div>
      <nav class="nav">
        <button v-for="[path, label] in menus" :key="path" class="navitem" :class="{ on: isOn(path) }"
          @click="router.push(path)">{{ label }}</button>
      </nav>
      <div class="who">
        <span class="pill role">{{ store.session.role === 'admin' ? '管理员' : '乘客' }}</span>
        <b>{{ store.session.name }}</b>
        <button class="link" @click="logout">退出登录</button>
      </div>
    </div>
  </header>
</template>

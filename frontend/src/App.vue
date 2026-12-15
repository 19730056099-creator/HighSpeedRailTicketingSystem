<script setup>
import { watch, onMounted, onUnmounted } from 'vue'
import { useRoute } from 'vue-router'
import { store } from './store.js'
import { router } from './router.js'
import TopBar from './components/TopBar.vue'
import Toasts from './components/Toasts.vue'

const route = useRoute()

/* 登录过期（api 层 401 清会话）→ 提示后回登录页，登录后回原页面 */
watch(() => store.session, s => {
  if (!s && !route.meta.public && route.path !== '/login') {
    router.replace({ path: '/login', query: { redirect: route.fullPath } })
  }
})

/* INT-01：超时取消/候补作废/兑现由后端 30 秒定时巡检完成；
   前端每 5 秒 bump 信号，已挂载的列表页（订单/候补）watch 重取、
   选座页刷新座位图，保留 BUG-06 的及时刷新机制 */
let timer = null
onMounted(() => { timer = setInterval(() => { store.sweepTick++ }, 5000) })
onUnmounted(() => clearInterval(timer))
</script>

<template>
  <TopBar v-if="store.session" />
  <main class="container">
    <router-view />
  </main>
  <div class="watermark">界面数据均为课程演示数据</div>
  <Toasts />
</template>

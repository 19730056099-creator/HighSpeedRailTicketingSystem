<script setup>
import { ref, watch, onMounted, onUnmounted } from 'vue'
import { useRoute } from 'vue-router'
import { store, setSession, toast } from './store.js'
import { checkRealHealth } from './api/index.js'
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

/* 作业 1-2 / BUG-23：后端/数据库不可用时 api 层会降级到本地 Mock 数据。
   点击“重试连接后端”先探测真实 /api/health：
   - 仍不可用 → 保留 mock 会话，不清登录态；
   - 已恢复   → 清掉 mock 假凭证（真实会话则保留）与 mock 标记后刷新，回到真实链路。 */
const retrying = ref(false)
async function retryReal() {
  if (retrying.value) return
  retrying.value = true
  try {
    const ok = await checkRealHealth()
    if (!ok) {
      toast('后端/数据库仍不可用，继续使用 Mock 演示数据', 'warn')
      return
    }
    if (store.session?.token === 'mock-local') setSession(null)
    store.mockMode = false
    store.mockReason = ''
    window.location.reload()
  } finally {
    retrying.value = false
  }
}
</script>

<template>
  <TopBar v-if="store.session" />
  <div v-if="store.mockMode" class="container" style="padding-top:12px">
    <div class="banner warn">
      <div>后端或数据库暂不可用，当前已自动切换为 <b>本地 Mock 演示数据</b>（数据保存在浏览器，不写入 MySQL）。
        后端恢复后点击右侧按钮检测并重连。</div>
      <button class="btn sm" style="margin-left:auto;white-space:nowrap" :disabled="retrying" @click="retryReal">
        {{ retrying ? '检测中…' : '重试连接后端' }}
      </button>
    </div>
  </div>
  <main class="container">
    <router-view />
  </main>
  <div class="watermark">界面数据均为课程演示数据</div>
  <Toasts />
</template>

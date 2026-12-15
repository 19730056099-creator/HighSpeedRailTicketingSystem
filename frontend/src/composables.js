import { reactive, onMounted, onUnmounted } from 'vue'

/* 列表加载四态：loading（超 300ms 才显示骨架，避免闪烁）/ data / error / 空由视图判断 */
export function useLoader(fn, { immediate = true } = {}) {
  const st = reactive({ loading: false, slow: false, error: null, data: null })
  let timer = null
  let seq = 0
  async function load() {
    const my = ++seq
    st.loading = true
    st.error = null
    clearTimeout(timer)
    timer = setTimeout(() => { if (st.loading) st.slow = true }, 300)
    try {
      const d = await fn()
      if (my === seq) st.data = d
    } catch (e) {
      if (my === seq) st.error = e.message || '加载失败'
    } finally {
      if (my === seq) { st.loading = false; st.slow = false; clearTimeout(timer) }
    }
  }
  if (immediate) onMounted(load)
  onUnmounted(() => { clearTimeout(timer); seq++ })
  return { st, load }
}

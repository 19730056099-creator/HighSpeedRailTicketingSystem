<script setup>
import { onMounted, onUnmounted } from 'vue'
defineProps({ title: String })
const emit = defineEmits(['close'])
function onKey(e) { if (e.key === 'Escape') emit('close') }
onMounted(() => document.addEventListener('keydown', onKey))
onUnmounted(() => document.removeEventListener('keydown', onKey))
</script>

<template>
  <div>
    <div class="drawer-mask" @click="$emit('close')"></div>
    <aside class="drawer">
      <div class="drawer-h"><h3>{{ title }}</h3><button class="link" @click="$emit('close')">关闭 ✕</button></div>
      <div class="drawer-b"><slot /></div>
    </aside>
  </div>
</template>

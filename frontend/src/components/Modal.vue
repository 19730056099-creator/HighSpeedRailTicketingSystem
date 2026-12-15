<script setup>
import { onMounted, onUnmounted } from 'vue'
defineProps({ title: String })
const emit = defineEmits(['close'])
function onKey(e) { if (e.key === 'Escape') emit('close') }
onMounted(() => document.addEventListener('keydown', onKey))
onUnmounted(() => document.removeEventListener('keydown', onKey))
</script>

<template>
  <div class="mask" @click.self="$emit('close')">
    <div class="modal">
      <div class="modal-h"><span>{{ title }}</span><button class="x" @click="$emit('close')">✕</button></div>
      <div class="modal-b"><slot /></div>
      <div class="modal-f"><slot name="footer" /></div>
    </div>
  </div>
</template>

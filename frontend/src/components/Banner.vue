<script setup>
defineProps({ type: { type: String, default: 'info' }, text: { type: String, default: '' } })
defineEmits(['close'])
</script>

<template>
  <div class="banner" :class="type">
    <div><slot>{{ text }}</slot></div>
    <button class="x" @click="$emit('close')">✕</button>
  </div>
</template>

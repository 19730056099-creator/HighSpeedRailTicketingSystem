<script setup>
defineProps({ msg: { type: String, default: '网络连接超时，请检查网络后重试。' } })
defineEmits(['retry'])
</script>

<template>
  <div class="errblock">
    <h3>数据加载失败</h3>
    <p>{{ msg }}</p>
    <button class="btn" @click="$emit('retry')">重试</button>
  </div>
</template>

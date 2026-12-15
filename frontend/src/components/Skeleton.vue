<script setup>
defineProps({ rows: { type: Number, default: 4 } })
</script>

<template>
  <div>
    <div v-for="i in rows" :key="i" class="sk-row">
      <div class="sk"></div><div class="sk"></div><div class="sk"></div><div class="sk"></div>
    </div>
  </div>
</template>

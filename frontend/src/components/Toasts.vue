<script setup>
import { store } from '../store.js'
</script>

<template>
  <div id="toast-wrap">
    <div v-for="t in store.toasts" :key="t.id" class="toast" :class="t.type">{{ t.text }}</div>
  </div>
</template>

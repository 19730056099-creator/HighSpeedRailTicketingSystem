<script setup>
defineProps({ title: String, desc: { type: String, default: '' }, btnText: { type: String, default: '' } })
defineEmits(['action'])
</script>

<template>
  <div class="empty">
    <div class="ico">◎</div>
    <h3>{{ title }}</h3>
    <p v-if="desc">{{ desc }}</p>
    <button v-if="btnText" class="btn primary" @click="$emit('action')">{{ btnText }}</button>
  </div>
</template>

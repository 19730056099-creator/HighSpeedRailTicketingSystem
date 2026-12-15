<script setup>
import { computed } from 'vue'
const props = defineProps({ status: String })
const cls = computed(() => ({
  '待支付': 'a', '已支付': 'g', '已乘车': 'b', '已退票': 'r', '已取消': 'n',
  '排队中': 'a', '已兑现': 'g', '已作废': 'n', '运营中': 'g', '已停运': 'n'
}[props.status] || 'n'))
</script>

<template>
  <span class="pill" :class="cls"><i></i>{{ status }}</span>
</template>

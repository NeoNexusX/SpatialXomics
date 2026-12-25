<script setup lang="ts">
/**
 * 文件名：一行放不下时优先在 _ 或 - 后面换行，不从单词中间断开。
 * 限制行数用 line-clamp-*，不能用 truncate：<wbr> 在 nowrap 里照样换行。
 */
defineProps<{ name: string }>()
</script>

<template>
  <template v-for="(part, i) in name.split(/(?<=[_-])/)" :key="i"
    ><wbr v-if="i" />{{ part }}</template
  >
</template>

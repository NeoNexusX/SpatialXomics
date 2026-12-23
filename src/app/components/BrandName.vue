<script setup lang="ts">
import { getBrandParts } from '@/shared/config/appName'

/** 导航里的应用名：大写 X 用渐变色，并比其余字母大 1.2 倍 */
const { pre, x, post } = getBrandParts()
</script>

<template>
  <!-- 必须包在单个 span 里：.btn 是带 gap 的 flex 容器，裸文本会被拆成多个 flex item -->
  <span class="font-medium leading-none">
    {{ pre
    }}<span
      class="brand-text bg-gradient-to-bl from-[var(--brand-accent)] to-primary font-['Outfit',sans-serif] text-[1.2em]"
      style="font-synthesis: style"
      >{{ x }}</span
    >{{ post }}
  </span>
</template>

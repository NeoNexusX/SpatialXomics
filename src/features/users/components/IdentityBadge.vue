<script setup lang="ts">
import { identityLabel } from '../utils/identityLabel'

/** 用户身份徽标，管理员和普通用户颜色不同 */
defineProps<{ identity: string }>()
</script>

<template>
  <span
    class="badge uppercase font-medium border-0"
    :class="identity === 'admin' ? 'bg-info/15 text-info' : 'bg-success/15 text-success'"
  >
    {{ identityLabel(identity) }}
  </span>
</template>

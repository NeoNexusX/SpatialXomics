<script setup lang="ts">
/** 标题栏右侧的字号控件：缩小 / 放大两个按钮，每次走一档 kawaru-text 阶梯 */
import { AArrowDownIcon, AArrowUpIcon } from '@lucide/vue'
import { useI18n } from 'vue-i18n'
import { useAgentTextScale } from '../../composables/useAgentTextScale'
import IconButton from './IconButton.vue'

const { increase, decrease, canIncrease, canDecrease } = useAgentTextScale()
const { t } = useI18n()
</script>

<template>
  <div class="flex items-center gap-0.5">
    <IconButton
      :label="t('common.agent.textScale.decrease')"
      :disabled="!canDecrease"
      @click="decrease"
    >
      <AArrowDownIcon class="size-4.5" />
    </IconButton>
    <IconButton
      :label="t('common.agent.textScale.increase')"
      :disabled="!canIncrease"
      @click="increase"
    >
      <AArrowUpIcon class="size-4.5" />
    </IconButton>
  </div>
</template>
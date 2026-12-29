<script setup lang="ts">
/** 回答里的 m/z 数值：页面可用时点击切到最近的峰，否则是纯文本 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { pageActionsRef } from '../../bridge/pageActions'

const props = defineProps<{ mz?: string | number }>()
const { t } = useI18n()
const actions = pageActionsRef()

const value = computed(() => String(props.mz ?? ''))
const target = computed(() => Number(value.value))
const enabled = computed(() => !!actions.value && Number.isFinite(target.value) && target.value > 0)
/** 标记原样显示（含箭头），模型省略 m/z 时也补上，让人一眼看出这是跳转入口 */
const label = computed(() => `m/z -> ${value.value}`)
const title = computed(() =>
  enabled.value ? t('common.agent.mzJump.jumpTo', { mz: value.value }) : undefined,
)

function jump(): void {
  // 落点与写的值不同（四舍五入、理论值）时由页面侧提示，这里只负责触发
  if (enabled.value) void actions.value!.jumpToMz(target.value)
}
</script>

<template>
  <button
    v-if="enabled"
    type="button"
    class="mz-jump inline rounded-xs border-b border-dashed border-(--sxo-accent) font-inherit text-(--sxo-accent) tabular-nums hover:bg-muted"
    :title="title"
    :aria-label="title"
    @click="jump"
  >
    {{ label }}
  </button>
  <span v-else class="tabular-nums">{{ label }}</span>
</template>

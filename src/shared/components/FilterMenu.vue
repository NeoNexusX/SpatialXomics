<script setup lang="ts">
import { onClickOutside } from '@vueuse/core'
import { computed, ref } from 'vue'
import { useAnchoredPosition } from '@/shared/composables/useAnchoredPosition'
import TagInput from './TagInput.vue'

export interface FilterField {
  /** 发给后端的筛选参数名 */
  key: string
  label: string
  /** 有词表的字段多选（同一字段多个值是 OR），没有的按文本模糊匹配 */
  options?: readonly string[]
  groupOf?: (value: string) => string | undefined
  /** 文本字段的输入提示，缺省用 label */
  placeholder?: string
}

export type FilterValues = Record<string, string | string[]>

/** 「添加筛选」按钮和它的下拉面板 */
const props = defineProps<{
  fields: FilterField[]
  /** 词表选项的显示文字 */
  labelOf: (value: string) => string
}>()
const emit = defineEmits<{ (e: 'apply', values: FilterValues): void }>()

const button = ref<HTMLElement | null>(null)
const panel = ref<HTMLElement | null>(null)
const open = ref(false)
const style = useAnchoredPosition(button, open, {
  gap: 8,
  width: 650,
  maxHeight: () => Math.round(window.innerHeight * 0.75),
})
// 词表下拉也挂在 body 上，点选项不能把面板关掉
onClickOutside(panel, () => (open.value = false), { ignore: [button, '[data-taginput-menu]'] })

const blankValues = computed<FilterValues>(() =>
  Object.fromEntries(props.fields.map(({ key, options }) => [key, options ? [] : ''])),
)
const values = ref<FilterValues>({ ...blankValues.value })

function submit(source: FilterValues) {
  // 只留当前显示的字段，已隐藏的字段不能变成看不见的筛选条件
  values.value = Object.fromEntries(
    Object.entries(blankValues.value).map(([key, blank]) => [key, source[key] ?? blank]),
  )
  emit('apply', { ...values.value })
  open.value = false
}
</script>

<template>
  <button
    ref="button"
    class="flex w-full sm:w-auto items-center justify-center gap-2 bg-base-100 dark:bg-slate-800 border border-base-300 text-base-content h-10 px-4 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors kawaru-text-100 font-medium"
    @click="open = !open"
  >
    <SvgIcon type="plus" class="w-[1.1em] h-[1.1em]" />
    {{ $t('common.filter.add') }}
  </button>

  <teleport to="body">
    <!-- z 必须低于 TagInput 词表下拉的 z-[1000]，否则建议列表会被面板盖住。
         面板在 body 下，继承不到页面外壳的字号，要自己挂档位 -->
    <div
      v-show="open"
      ref="panel"
      :style="style"
      class="bg-base-100 dark:bg-slate-800 border border-base-300 rounded-lg p-5 shadow-2xl overflow-y-auto z-[900]"
    >
      <div class="flex flex-wrap gap-4">
        <div
          v-for="field in fields"
          :key="field.key"
          class="kawaru-text-87 text-base-content/60 flex flex-col w-full sm:w-[calc(50%-8px)]"
        >
          {{ field.label }}
          <TagInput
            v-if="field.options"
            :model-value="(values[field.key] as string[]) ?? []"
            :options="field.options"
            :group-of="field.groupOf"
            :label-of="labelOf"
            :name="field.label"
            :placeholder="$t('common.filter.any')"
            @update:model-value="values[field.key] = $event"
          />
          <input
            v-else
            v-model="values[field.key]"
            class="w-full mt-1 p-2 rounded border border-base-300 bg-base-200 kawaru-text-87"
            :placeholder="field.placeholder ?? field.label"
          />
        </div>
      </div>
      <div class="mt-3 flex justify-end gap-2">
        <button
          class="btn btn-outline kawaru-text-87 border border-base-300 hover:bg-base-300"
          @click="submit({})"
        >
          {{ $t('common.action.reset') }}
        </button>
        <button
          class="btn btn-primary kawaru-text-87 border border-base-300 hover:bg-base-300"
          @click="submit(values)"
        >
          {{ $t('common.action.apply') }}
        </button>
      </div>
    </div>
  </teleport>
</template>

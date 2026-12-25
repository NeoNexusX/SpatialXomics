<script setup lang="ts">
import { computed } from 'vue'
import IconSelect from '@/shared/components/IconSelect.vue'
import MzText from '@/shared/components/MzText.vue'
import {
  buildParamKey,
  type MethodGroup,
  type MethodParam,
} from '@/features/workspace/analysis/composables/usePreprocessingMethods'

/** 新建分析第 2 步：每组选一个预处理方法并填参数 */
const props = defineProps<{
  groups: MethodGroup[]
  /** 数据集的模式对可用方法有什么影响；没选数据集时为空串 */
  modeNotice: string
  selectedMethods: Record<string, string>
  params: Record<string, string | number>
  /** 参数不合法时的原因文案，合法时为空串 */
  getParamError: (groupKey: string, methodId: string, param: MethodParam) => string
}>()

const emit = defineEmits<{
  (e: 'toggle-method', groupKey: string, methodId: string): void
  (e: 'change-param', key: string, value: string | number): void
}>()

/** 每组附上所选方法的参数输入框 */
const sections = computed(() =>
  props.groups.map((group) => {
    const methodId = props.selectedMethods[group.key]
    const method = group.methods.find((item) => item.id === methodId)
    return {
      group,
      methodId,
      fields: (method?.params ?? []).map((param) => ({
        param,
        key: buildParamKey(group.key, method!.id, param.key),
        error: props.getParamError(group.key, method!.id, param),
      })),
    }
  }),
)

const INPUT_MODES: Partial<Record<MethodParam['type'], 'numeric' | 'decimal'>> = {
  number: 'numeric',
  float: 'decimal',
}

/** 只留下数字（小数还有一个小数点）。直接改输入框：清理后与原值相同时 Vue 不会重新渲染 */
function onInput(key: string, { type }: MethodParam, event: Event) {
  const input = event.target as HTMLInputElement
  if (type === 'number') input.value = input.value.replace(/[^0-9]/g, '')
  if (type === 'float') {
    input.value = input.value.replace(/[^0-9.]/g, '').replace(/(\..*)\./g, '$1')
  }
  emit('change-param', key, input.value)
}

/** 失焦时把数值参数从字符串转成数字；留空、只有小数点的保持原样，由校验提示 */
function onBlur(key: string, { type }: MethodParam) {
  const raw = props.params[key]
  if (type === 'text' || raw === '' || Number.isNaN(Number(raw))) return
  emit('change-param', key, Number(raw))
}
</script>

<template>
  <details open class="bg-base-100 rounded-lg border border-base-200 p-4 sm:p-6 shadow-sm">
    <summary class="kawaru-text-150 font-medium mb-4 list-none">
      {{ $t('workspace.pipeline.title') }}
    </summary>

    <div class="space-y-4 mt-2">
      <div
        v-if="modeNotice"
        class="flex items-start gap-2 p-3 rounded-md bg-blue-50 dark:bg-blue-950 border border-blue-200 dark:border-blue-800 kawaru-text-112 text-blue-700 dark:text-blue-300"
      >
        <SvgIcon type="info" class="mt-0.5 shrink-0" />
        <MzText :text="modeNotice" />
      </div>
      <div
        v-for="{ group, methodId, fields } in sections"
        :key="group.key"
        class="@container border border-base-200 rounded-md p-4"
      >
        <div class="font-medium kawaru-text-125">{{ group.title() }}</div>
        <div class="kawaru-text-100 text-base-content/60 mt-1">{{ group.hint() }}</div>
        <div class="mt-3 flex flex-wrap gap-3">
          <label
            v-for="method in group.methods"
            :key="method.id"
            class="flex items-center gap-2 h-10 px-4 rounded-md kawaru-text-112 border transition-colors cursor-pointer select-none"
            :class="
              method.id === methodId
                ? 'bg-blue-50 dark:bg-blue-950 border-blue-200 dark:border-blue-800 text-blue-800 dark:text-blue-300'
                : 'bg-base-100 border-base-300 text-base-content hover:bg-base-200'
            "
            @click.prevent="emit('toggle-method', group.key, method.id)"
          >
            <input
              type="radio"
              class="sr-only"
              :name="group.key"
              :value="method.id"
              :checked="method.id === methodId"
            />
            <SvgIcon
              v-if="method.id === methodId"
              type="check"
              class="shrink-0 text-blue-600 dark:text-blue-400"
            />
            <span class="truncate">{{ method.label }}</span>
          </label>
        </div>

        <!-- 参数面板跟在按钮行下方，不参与按钮行的换行（否则面板一宽，后面的方法按钮就被挤到面板下面）。
             列数按分组框的实际宽度定（容器查询），不按视口：页面在 lg 处由单栏变成 3/4 宽，
             可用宽度会突然变小，按视口断点切两列会有一段宽度挤不下。 -->
        <div
          v-if="fields.length"
          class="mt-3 ml-4 grid grid-flow-dense grid-cols-1 gap-x-8 gap-y-3 @3xl:grid-cols-[repeat(2,max-content)]"
        >
          <!-- 标签列宽按最长的参数名（Min Frequency）留足，否则文字会伸到后面的输入框下面被盖住。
               文本参数占满整行，占位提示才放得下整句。窄于 @sm 时标签与输入框上下排列。 -->
          <div
            v-for="{ key, param, error } in fields"
            :key="key"
            class="flex flex-col gap-1 @sm:flex-row @sm:items-start @sm:gap-3"
            :class="{ '@3xl:col-span-2': param.type === 'text' }"
            :title="param.hint?.()"
          >
            <!-- 行高取输入框的高度（40px），标签自然垂直居中；出错提示出现在输入框下方时标签也不移动 -->
            <MzText
              :text="param.label"
              class="kawaru-text-112 text-base-content/60 @sm:w-44 @sm:leading-10 shrink-0 whitespace-nowrap"
            />
            <div
              class="flex min-w-0 flex-1 flex-col gap-1"
              :class="param.type === 'text' ? '@sm:max-w-md' : '@sm:w-40 @sm:flex-none'"
            >
              <IconSelect
                v-if="param.options"
                class="w-full"
                :model-value="params[key]"
                :options="param.options"
                :label="param.label"
                hide-label
                required
                @update:model-value="emit('change-param', key, $event)"
              />
              <input
                v-else
                class="input input-bordered w-full kawaru-text-112 font-mono"
                :class="{ 'input-error': error }"
                type="text"
                :inputmode="INPUT_MODES[param.type]"
                :aria-label="param.label"
                :placeholder="
                  param.placeholder?.() ?? param.hint?.() ?? String(param.default ?? '')
                "
                :value="params[key]"
                @input="onInput(key, param, $event)"
                @blur="onBlur(key, param)"
              />
              <div v-if="error" class="kawaru-text-75 text-error text-balance">{{ error }}</div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </details>
</template>

<script setup lang="ts">
import IconSelect from '@/shared/components/IconSelect.vue'
import MzText from '@/shared/components/MzText.vue'
import type {
  MethodGroup,
  MethodParam,
} from '@/features/workspace/analysis/composables/usePreprocessingMethods'

defineProps<{
  availableMethods: MethodGroup[]
  modeNotice: string
  methodParams: Record<string, string | number>
  buildParamKey: (groupKey: string, methodId: string, paramKey: string) => string
  getParam: (groupKey: string, methodId: string, paramKey: string) => string | number | undefined
  /** 参数不合法时的原因文案，合法时为空串 */
  getParamError: (groupKey: string, methodId: string, param: MethodParam) => string
  isSelected: (groupKey: string, methodId: string) => boolean
  toggleSingle: (groupKey: string, methodId: string, event?: MouseEvent) => void
  onIntInput: (groupKey: string, methodId: string, paramKey: string, event: Event) => void
  onFloatInput: (groupKey: string, methodId: string, paramKey: string, event: Event) => void
  onNumBlur: (groupKey: string, methodId: string, paramKey: string, kind: 'int' | 'float') => void
}>()
</script>

<template>
  <details open class="bg-base-100 rounded-lg border border-base-200 p-6 shadow-sm">
    <summary class="kawaru-text-187 font-medium mb-4 list-none">
      {{ $t('workspace.pipeline.title') }}
    </summary>

    <div class="space-y-4 mt-2">
      <div
        v-if="modeNotice"
        class="flex items-start gap-2 p-3 rounded-md bg-blue-50 dark:bg-blue-950 border border-blue-200 dark:border-blue-800 kawaru-text-112 text-blue-700 dark:text-blue-300"
      >
        <span class="mt-0.5">ℹ</span>
        <span><MzText :text="modeNotice" /></span>
      </div>
      <div
        v-for="group in availableMethods"
        :key="group.key"
        class="@container border border-base-200 rounded-md p-4"
      >
        <div class="font-medium kawaru-text-125"><MzText :text="group.title()" /></div>
        <div v-if="group.hint" class="kawaru-text-100 text-base-content/60 mt-1">
          <MzText :text="group.hint()" />
        </div>
        <div class="mt-3 flex flex-wrap gap-3">
          <label
            v-for="method in group.methods"
            :key="method.id"
            :class="[
              'flex items-center gap-2 h-10 px-4 rounded-md kawaru-text-112 transition-colors cursor-pointer select-none',
              isSelected(group.key, method.id)
                ? 'bg-blue-50 dark:bg-blue-950 border border-blue-200 dark:border-blue-800 text-blue-800 dark:text-blue-300'
                : 'bg-base-100 border border-base-300 text-base-content hover:bg-base-200',
            ]"
            @click="toggleSingle(group.key, method.id, $event)"
          >
            <input
              type="radio"
              class="sr-only"
              :name="group.key"
              :value="method.id"
              :checked="isSelected(group.key, method.id)"
            />
            <span v-if="isSelected(group.key, method.id)" class="text-blue-600 dark:text-blue-400"
              >✔</span
            >
            <span class="truncate"><MzText :text="method.label" /></span>
            <span v-if="method.note" class="ml-2 kawaru-text-100 text-base-content/50">
              <MzText :text="method.note" />
            </span>
          </label>
        </div>

        <!-- 参数面板跟在按钮行下方，不参与按钮行的换行（否则面板一宽，后面的方法按钮就被挤到面板下面）。
             列数按分组框的实际宽度定（容器查询），不按视口：页面在 lg 处由单栏变成 3/4 宽，
             可用宽度会突然变小，按视口断点切两列会有一段宽度挤不下。 -->
        <template v-for="method in group.methods" :key="method.id">
          <div
            v-if="isSelected(group.key, method.id) && method.params?.length"
            class="mt-3 ml-4 grid grid-flow-dense grid-cols-1 gap-x-8 gap-y-3 @3xl:grid-cols-[repeat(2,max-content)]"
          >
            <!-- 标签列宽按最长的参数名（Min Frequency）留足，否则文字会伸到后面的输入框下面被盖住。
                 文本参数占满整行，占位提示才放得下整句。窄于 @sm 时标签与输入框上下排列。 -->
            <div
              v-for="param in method.params"
              :key="param.key"
              class="flex flex-col gap-1 @sm:flex-row @sm:items-start @sm:gap-3"
              :class="{ '@3xl:col-span-2': param.type === 'text' }"
            >
              <!-- 行高取输入框的高度（40px），标签自然垂直居中；出错提示出现在输入框下方时标签也不移动 -->
              <span
                class="kawaru-text-112 text-base-content/60 @sm:w-44 @sm:leading-10 shrink-0 whitespace-nowrap"
                :title="param.hint?.()"
                ><MzText :text="param.label"
              /></span>
              <div
                class="flex min-w-0 flex-1 flex-col gap-1"
                :class="param.type === 'text' ? '@sm:max-w-md' : '@sm:w-40 @sm:flex-none'"
              >
                <template v-if="param.type === 'select'">
                  <IconSelect
                    class="w-full"
                    :model-value="String(getParam(group.key, method.id, param.key) ?? '')"
                    :options="[...new Set(param.options!.map((o) => o.value))]"
                    :placeholder="param.hint?.() || $t('common.input.selectShort')"
                    hide-label
                    required
                    @update:model-value="
                      methodParams[buildParamKey(group.key, method.id, param.key)] = $event
                    "
                  />
                </template>
                <template v-else-if="param.type === 'text'">
                  <input
                    class="input input-bordered w-full kawaru-text-112 font-mono"
                    type="text"
                    :title="param.hint?.()"
                    :placeholder="
                      param.placeholder?.() || param.hint?.() || String(param.default ?? '')
                    "
                    :value="getParam(group.key, method.id, param.key)"
                    @input="
                      methodParams[buildParamKey(group.key, method.id, param.key)] = (
                        $event.target as HTMLInputElement
                      ).value
                    "
                  />
                </template>
                <template v-else-if="param.type === 'number'">
                  <input
                    class="input input-bordered w-full kawaru-text-112 font-mono"
                    :class="{ 'input-error': getParamError(group.key, method.id, param) }"
                    type="text"
                    inputmode="numeric"
                    :placeholder="param.hint?.() || String(param.default ?? '')"
                    :value="getParam(group.key, method.id, param.key)"
                    @input="onIntInput(group.key, method.id, param.key, $event)"
                    @blur="onNumBlur(group.key, method.id, param.key, 'int')"
                  />
                </template>
                <template v-else-if="param.type === 'float'">
                  <input
                    class="input input-bordered w-full kawaru-text-112 font-mono"
                    :class="{ 'input-error': getParamError(group.key, method.id, param) }"
                    type="text"
                    inputmode="decimal"
                    :placeholder="param.hint?.() || String(param.default ?? '')"
                    :value="getParam(group.key, method.id, param.key)"
                    @input="onFloatInput(group.key, method.id, param.key, $event)"
                    @blur="onNumBlur(group.key, method.id, param.key, 'float')"
                  />
                </template>
                <div
                  v-if="getParamError(group.key, method.id, param)"
                  class="kawaru-text-75 text-error text-balance"
                >
                  {{ getParamError(group.key, method.id, param) }}
                </div>
              </div>
            </div>
          </div>
        </template>
      </div>
    </div>
  </details>
</template>

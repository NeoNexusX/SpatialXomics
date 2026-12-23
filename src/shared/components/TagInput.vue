<template>
  <!-- 标签输入 + 可选词表下拉（同一个控件，不分模式）：
       - 始终可自由输入：回车/逗号/失焦确认追加 chip，chip 上 ✕ 移除；
       - 调用方传了 options 时，聚焦/输入即展开下拉（按值与译文过滤），
         已选项打勾、再点取消；不传或为空时没有下拉，就是纯标签输入。
       用于编辑 string[] 型字段（collection 元数据的 doi/organism/analyzer…），
       无状态：值由父级持有（v-model），去重后整体替换。
       下拉 Teleport 到 body，不会被父级 overflow / 弹窗裁掉。 -->
  <div class="w-full min-w-0">
    <!-- 容器直接用 daisyUI 的 input 类：边框色、内阴影、圆角、聚焦外轮廓都与站内其他
         输入框同源；只把固定高度改成最小高度，让 chip 多了能换行增高 -->
    <div
      ref="boxRef"
      class="input input-bordered w-full h-auto min-h-(--size) flex-wrap whitespace-normal gap-1.5 py-1 kawaru-text-95"
      :class="{ 'input-error': error }"
      :data-field="name"
      @click="inputRef?.focus()"
    >
      <span
        v-for="(tag, i) in model"
        :key="`${tag}-${i}`"
        class="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 kawaru-text-87 font-medium bg-base-200/80 text-base-content/80 border border-base-300 dark:bg-slate-700 dark:text-slate-300 dark:border-slate-600"
      >
        {{ display(tag) }}
        <button
          type="button"
          class="text-base-content/40 hover:text-error transition-colors"
          :aria-label="$t('common.input.removeTag', { tag: display(tag) })"
          @click.stop="remove(i)"
        >
          <SvgIcon type="close" class="w-[0.9em] h-[0.9em]" />
        </button>
      </span>

      <input
        ref="inputRef"
        v-model="input"
        type="text"
        role="combobox"
        aria-autocomplete="list"
        :aria-expanded="menuOpen"
        :aria-controls="hasOptions ? listboxId : undefined"
        :aria-activedescendant="activeIndex >= 0 ? optionId(activeIndex) : undefined"
        :aria-invalid="error ? true : undefined"
        class="flex-1 min-w-[6em] h-auto kawaru-text-95"
        :placeholder="model.length ? '' : (placeholder ?? defaultPlaceholder)"
        :aria-label="name ? $t('common.input.addNamedTag', { name }) : $t('common.input.addTag')"
        @focus="open = true"
        @input="onInput"
        @keydown.enter.prevent="onEnter"
        @keydown.,.prevent="commit"
        @keydown.backspace="onBackspace"
        @keydown.down.prevent="move(1)"
        @keydown.up.prevent="move(-1)"
        @keydown.esc="onEscape"
        @blur="onBlur"
      />
    </div>

    <p v-if="error" class="kawaru-text-75 text-error mt-1">{{ error }}</p>

    <Teleport to="body">
      <!-- mousedown.prevent：点选项时输入框不失焦，避免 blur 把半截输入提交成标签 -->
      <ul
        v-if="menuOpen"
        :id="listboxId"
        ref="menuRef"
        role="listbox"
        aria-multiselectable="true"
        data-taginput-menu
        :style="menuStyle"
        class="z-[1000] overflow-y-auto py-1 bg-base-100 border border-base-300 rounded-box shadow-lg"
        @mousedown.prevent
      >
        <template v-for="(option, i) in filtered" :key="option">
          <li
            v-if="groupOf && (!i || groupOf(option) !== groupOf(filtered[i - 1]!))"
            role="presentation"
            class="px-3 pt-2 pb-1 font-semibold text-base-content/70 kawaru-text-81"
          >
            {{ groupOf(option) }}
          </li>
          <li
            :id="optionId(i)"
            role="option"
            :aria-selected="isSelected(option)"
            class="flex items-center gap-2 px-3 py-1.5 cursor-pointer kawaru-text-87 text-base-content"
            :class="
              i === activeIndex
                ? 'bg-base-200 dark:bg-slate-700'
                : 'hover:bg-base-200/60 dark:hover:bg-slate-700/60'
            "
            @mousemove="activeIndex = i"
            @click="toggle(option)"
          >
            <SvgIcon
              type="check"
              class="w-[1em] h-[1em] shrink-0 text-primary"
              :class="isSelected(option) ? '' : 'invisible'"
            />
            <span class="truncate">{{ display(option) }}</span>
          </li>
        </template>
      </ul>
    </Teleport>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, shallowRef, useId, useTemplateRef, watch } from 'vue'
import { t } from '@/i18n'
import SvgIcon from '@/shared/components/SvgIcon.vue'
import { useAnchoredPosition } from '@/shared/composables/useAnchoredPosition'
import { englishOnlyError, normalizeOtherInput } from '@/shared/utils/normalizeOtherInput'

const props = withDefaults(
  defineProps<{
    /** 词表（调用方提供）：有则展开下拉建议，自由输入始终可用 */
    options?: readonly string[]
    /** 选项/chip 的显示文字（如词表译文）；只影响显示，收发的始终是原值 */
    groupOf?: (value: string) => string | undefined
    labelOf?: (value: string) => string
    /**
     * 自由输入值的格式校验（如 DOI）。只校验手输的值，词表选项不受约束；
     * 不匹配时不追加，保留输入并提示 patternMessage。
     */
    pattern?: RegExp
    patternMessage?: string
    /** 手输值只收英文，可对应的字符（全角标点等）先替换；词表选项不受约束 */
    englishOnly?: boolean
    placeholder?: string
    /** 可访问性标签（如字段名 "DOI"） */
    name?: string
  }>(),
  {
    options: () => [],
    name: '',
  },
)

const model = defineModel<string[]>({ required: true })

const input = shallowRef('')
const open = shallowRef(false)
const activeIndex = shallowRef(-1)
const error = shallowRef('')
const boxRef = useTemplateRef<HTMLElement>('boxRef')
const inputRef = useTemplateRef<HTMLInputElement>('inputRef')
const menuRef = useTemplateRef<HTMLElement>('menuRef')

const listboxId = useId()
const optionId = (i: number) => `${listboxId}-${i}`

const display = (value: string) => props.labelOf?.(value) ?? value
const lower = (s: string) => s.toLowerCase()

// 数据集词表里的 'Other' 是给单选 SelectWithOther 切自由输入用的；
// 这里本来就能自由输入，留着它只会被当成真实取值存进去
const vocabulary = computed(() => props.options.filter((o) => o !== 'Other'))
const hasOptions = computed(() => vocabulary.value.length > 0)
// 有词表时点选即生效，不需要回车；只有纯手输才需要回车确认
const defaultPlaceholder = computed(() =>
  hasOptions.value ? t('common.input.tagSelectPlaceholder') : t('common.input.tagPlaceholder'),
)

const filtered = computed(() => {
  const q = lower(input.value.trim())
  if (!q) return vocabulary.value
  return vocabulary.value.filter(
    (o) =>
      lower(o).includes(q) ||
      lower(display(o)).includes(q) ||
      lower(props.groupOf?.(o) ?? '').includes(q),
  )
})

const menuOpen = computed(() => open.value && filtered.value.length > 0)
const { style: menuStyle } = useAnchoredPosition(boxRef, menuOpen)

// 过滤结果变了，旧的高亮下标就不再指向同一项
watch(filtered, () => (activeIndex.value = -1))

const isSelected = (option: string) => model.value.some((v) => lower(v) === lower(option))

/** 手输值与词表对齐：值或译文忽略大小写相同即取词表原值（"positive"/"正离子" → "Positive"） */
function canonical(text: string): string {
  const q = lower(text)
  return vocabulary.value.find((o) => lower(o) === q || lower(display(o)) === q) ?? text
}

function onInput() {
  open.value = true
  error.value = ''
}

/** 手输值的校验提示，合规返回 ''；词表选项不受约束 */
function freeTextError(value: string): string {
  if (vocabulary.value.includes(value)) return ''
  const message = props.englishOnly ? englishOnlyError(value) : ''
  const pattern = props.pattern
  if (message || !pattern) return message
  pattern.lastIndex = 0 // 带 g/y 标志的正则 test 有状态
  return pattern.test(value)
    ? ''
    : (props.patternMessage ?? t('common.input.patternMismatch', { value }))
}

/** 确认追加手输内容：trim、按逗号拆（支持一次粘贴 "a, b"）、对齐词表、校验、去重；无新增时不 emit */
function commit() {
  // englishOnly 先换掉全角逗号等，再按逗号拆
  const text = props.englishOnly ? normalizeOtherInput(input.value) : input.value
  const parts = text
    .split(',')
    .map((s) => canonical(s.trim()))
    .filter(Boolean)
  if (!parts.length) return

  const next = [...model.value]
  const seen = new Set(next.map(lower))
  for (const part of parts) {
    error.value = freeTextError(part)
    if (error.value) return
    const key = lower(part)
    if (seen.has(key)) continue
    seen.add(key)
    next.push(part)
  }
  input.value = ''
  if (next.length !== model.value.length) model.value = next
}

/** 词表选项：未选则追加，已选则取消（多选下拉的常规行为） */
function toggle(option: string) {
  model.value = isSelected(option)
    ? model.value.filter((v) => lower(v) !== lower(option))
    : [...model.value, option]
  input.value = ''
  error.value = ''
}

function remove(index: number) {
  model.value = model.value.filter((_, i) => i !== index)
}

/** 有高亮项就切换它，否则提交手输内容（不自动高亮首项，避免把手输值误吞成某个词表项） */
function onEnter() {
  const option = filtered.value[activeIndex.value]
  if (menuOpen.value && option !== undefined) toggle(option)
  else commit()
}

function move(step: number) {
  open.value = true
  const count = filtered.value.length
  if (!count) return
  activeIndex.value = (activeIndex.value + step + count) % count
  nextTick(() => {
    // 只滚动菜单自身：scrollIntoView 会连带滚动页面，选项滑到静止的鼠标下，
    // 高亮又被 hover 抢回去
    const menu = menuRef.value
    const item = document.getElementById(optionId(activeIndex.value))
    if (!menu || !item) return
    if (item.offsetTop < menu.scrollTop) menu.scrollTop = item.offsetTop
    else if (item.offsetTop + item.offsetHeight > menu.scrollTop + menu.clientHeight) {
      menu.scrollTop = item.offsetTop + item.offsetHeight - menu.clientHeight
    }
  })
}

function onEscape(e: KeyboardEvent) {
  // 下拉开着时 Esc 只收起下拉，不冒泡去关外层弹窗
  if (menuOpen.value) {
    e.stopPropagation()
    open.value = false
  }
}

/** 输入框为空时按退格 = 移除最后一个 chip（常见标签输入习惯） */
function onBackspace() {
  if (input.value === '' && model.value.length) {
    model.value = model.value.slice(0, -1)
  }
}

function onBlur() {
  open.value = false
  commit()
}
</script>

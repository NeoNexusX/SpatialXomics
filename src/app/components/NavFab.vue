<script setup lang="ts">
import { computed } from 'vue'
import SxoLogo from '@/features/agent/components/brand/SxoLogo.vue'
import { useLocale } from '@/shared/composables/useLocale'
import { useTheme } from '@/shared/composables/useTheme'
import { localized } from '@/shared/config/localizedText'
import { getConfig, isNavVisible, type FabActionKind } from '@/shared/config/runtimeConfig'
import { useNavSession } from '../composables/useNavSession'

const emit = defineEmits<{ 'toggle-ai': [] }>()
const open = defineModel<boolean>('open', { default: false })

const { viewer, logout } = useNavSession()
const { isDark, toggleTheme } = useTheme()
const { nextLocale, toggleLocale } = useLocale()

const fab = getConfig().fab!
const items = computed(() => fab.items.filter((item) => isNavVisible(item, viewer.value)))

const actions: Record<FabActionKind, (e: MouseEvent) => unknown> = {
  'toggle-theme': toggleTheme,
  'toggle-locale': toggleLocale,
  // 接下来要看的是助手旁的页面或登录页，抽屉和菜单不能再挡着
  'toggle-ai': (e) => {
    closeMenu(e)
    emit('toggle-ai')
  },
  logout: (e) => {
    closeMenu(e)
    return logout()
  },
}

/** 点击后要主动 blur，否则 :focus-within 仍为真，按钮视觉上不会收起 */
function closeMenu(e: MouseEvent) {
  open.value = false
  ;(e.currentTarget as HTMLElement).blur()
}
</script>

<template>
  <!-- 尺寸与边距集中在底部 <style> 里调,--fab-size 是唯一开关 -->
  <div class="fab z-[9999]">
    <!-- 关闭态主按钮。daisyui 的 fab 用 :focus-within 驱动展开视觉，且聚焦后会给自己加
         pointer-events:none——必须用 mousedown（在该样式生效前触发），用 click 首次点击不会展开。 -->
    <div
      tabindex="0"
      role="button"
      class="btn btn-circle btn-primary kawaru-text-87"
      :aria-label="$t('common.nav.openMenu')"
      @mousedown="open = true"
    >
      <SvgIcon :type="fab.main.iconClosed" />
    </div>

    <button
      class="fab-main-action btn btn-circle btn-primary kawaru-text-87"
      :aria-label="$t('common.nav.closeMenu')"
      @click="closeMenu"
    >
      <SvgIcon :type="fab.main.iconOpen" />
    </button>

    <template v-for="(item, i) in items" :key="i">
      <RouterLink
        v-if="item.kind === 'link'"
        :to="item.to"
        class="btn btn-circle child-btn tooltip tooltip-left kawaru-text-87"
        :data-tip="localized(item.label)"
      >
        <SvgIcon :type="item.icon" />
      </RouterLink>

      <!-- 主题按钮的图标随当前主题切换，语言按钮显示将要切到的语言简称，其余用配置里的图标 -->
      <button
        v-else
        class="btn btn-circle child-btn tooltip tooltip-left kawaru-text-87"
        :class="{ 'btn-error': item.action === 'logout' }"
        :data-tip="localized(item.label)"
        @click="actions[item.action]?.($event)"
      >
        <template v-if="item.action === 'toggle-theme'">
          <SvgIcon v-if="!isDark" type="sun" class="text-yellow-400" />
          <SvgIcon v-else type="moon" class="text-indigo-300" />
        </template>
        <span v-else-if="item.action === 'toggle-locale'" class="locale-short">{{
          nextLocale.short
        }}</span>
        <SxoLogo v-else-if="item.action === 'toggle-ai'" class="h-[0.62em] w-auto" />
        <SvgIcon v-else :type="item.icon" />
      </button>
    </template>
  </div>
</template>

<style scoped>
/* 尺寸集中在这里调:--fab-size 一个值控制按钮直径,图标自动取其一半。
   scoped 样式不在 @layer 内,天然覆盖 daisyui 的 .fab/.btn 层内声明。 */
.fab {
  --fab-size: 3rem;
  bottom: 0.75rem;
  inset-inline-end: 0.75rem;
  gap: 0.5rem;
}

/* md 及以上:更大按钮、更宽边距 */
@media (min-width: 768px) {
  .fab {
    --fab-size: 4rem;
    bottom: 1rem;
    inset-inline-end: 1rem;
    gap: 0.75rem;
  }
}

.fab .btn {
  --size: var(--fab-size);
}

.fab .btn :deep(svg) {
  width: calc(var(--fab-size) / 2);
  height: calc(var(--fab-size) / 2);
}

/* 语言简称与图标同一视觉重量：字号取按钮直径的 1/3（「中」比 EN 宽，1/3 两者都放得下） */
.locale-short {
  font-size: calc(var(--fab-size) / 3);
  font-weight: 600;
  line-height: 1;
}
</style>

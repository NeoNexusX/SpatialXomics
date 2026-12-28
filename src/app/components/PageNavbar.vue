<script setup lang="ts">
import { computed, onBeforeUnmount, useTemplateRef } from 'vue'
import { useResizeObserver } from '@vueuse/core'
import { t } from '@/i18n'
import { useLocale } from '@/shared/composables/useLocale'
import { useTheme } from '@/shared/composables/useTheme'
import { localized } from '@/shared/config/localizedText'
import { filterNavItems, getConfig, isNavVisible } from '@/shared/config/runtimeConfig'
import { useNavSession } from '../composables/useNavSession'
import BrandName from './BrandName.vue'
import NavLink from './NavLink.vue'

const emit = defineEmits<{ resize: [height: number] }>()
const navbarElement = useTemplateRef<HTMLElement>('navbarElement')
useResizeObserver(
  navbarElement,
  () => {
    emit('resize', navbarElement.value?.getBoundingClientRect().height ?? 0)
  },
  { box: 'border-box' },
)
onBeforeUnmount(() => emit('resize', 0))

const { user, viewer, logout } = useNavSession()
const { isDark, toggleTheme } = useTheme()
const { nextLocale, toggleLocale } = useLocale()

const nav = getConfig().nav!
const guestHint = computed(() => localized(nav.guestHint) || t('common.action.signIn'))
const items = computed(() => filterNavItems(nav.items, viewer.value))
const userItems = computed(() => nav.userMenu.filter((item) => isNavVisible(item, viewer.value)))
const guestLinks = computed(() => nav.guestLinks.filter((link) => isNavVisible(link, viewer.value)))

/** details 不会因路由跳转自动收起，点击子项后手动收起 */
function closeDetails(e: MouseEvent) {
  ;(e.currentTarget as HTMLElement).closest('details')?.removeAttribute('open')
}

/** daisyUI 的 dropdown 靠 :focus-within 展开，跳转后焦点仍在菜单里，需主动 blur */
function closeDropdown() {
  ;(document.activeElement as HTMLElement | null)?.blur()
}

function onMenuToggleLocale() {
  closeDropdown()
  void toggleLocale()
}

function onLogout() {
  closeDropdown()
  void logout()
}
</script>

<template>
  <!-- sticky z-40：顶栏随滚动保持在顶部，下拉菜单盖过页面内容的 stacking context。

       字号一律挂档位，逐处独立。daisyUI 的 .btn / .menu-title 自带固定 font-size，
       所以每处都要显式覆盖。尺寸（[--size:…em]、w-[16em]）继续用 em，
       读所在元素字号，换档时自动跟着缩放。 -->
  <div
    ref="navbarElement"
    class="navbar page-navbar sticky top-0 z-40 shrink-0 px-2 md:px-6 kawaru-text-100"
  >
    <!-- start: 品牌 + 移动端汉堡菜单 -->
    <div class="navbar-start">
      <div class="dropdown">
        <div
          tabindex="0"
          role="button"
          class="btn btn-ghost lg:hidden px-3.5 kawaru-text-100 [--size:2.6em]"
          :aria-label="$t('common.nav.openMenu')"
        >
          <SvgIcon type="bars3" class="size-[1.4em]" />
        </div>
        <ul
          tabindex="0"
          class="menu dropdown-content nav-glass-panel rounded-box z-[1] mt-5 w-[16em] max-h-[calc(100dvh-6rem)] flex-nowrap overflow-y-auto overscroll-contain p-2 shadow-lg kawaru-text-95"
        >
          <!-- 只放导航分组：Profile / Sign in 等入口由右侧头像下拉承担，这里不重复。
               分段大标题比内容字号大一档；独立链接（如 Documentation）按同级大标题样式渲染。
               横屏手机上菜单比屏幕高，又跟着 sticky 顶栏固定，所以在菜单内滚动 -->
          <template v-for="(item, i) in items" :key="i">
            <template v-if="item.kind === 'group'">
              <li
                class="menu-title kawaru-text-100 font-semibold text-base-content/80"
                :class="{ 'mt-3': i > 0 }"
              >
                {{ localized(item.label) }}
              </li>
              <li v-for="child in item.children" :key="child.to">
                <NavLink
                  :item="child"
                  class="rounded-lg transition-colors"
                  active-class="!bg-primary/10 !text-primary font-medium"
                  @click="closeDropdown"
                />
              </li>
            </template>
            <li v-else :class="{ 'mt-3': i > 0 }">
              <NavLink
                :item="item"
                class="rounded-lg kawaru-text-100 font-semibold transition-colors"
                active-class="!bg-primary/10 !text-primary"
                @click="closeDropdown"
              />
            </li>
          </template>
          <!-- 手机宽度下右侧放不下语言按钮（会顶到品牌名），改在菜单底部提供；sm 及以上回到右侧圆形按钮 -->
          <li
            v-if="nav.localeToggle !== false"
            class="mt-3 border-t border-base-200 pt-2 sm:hidden"
          >
            <a class="rounded-lg transition-colors" @click="onMenuToggleLocale">
              <SvgIcon type="region" class="text-base-content/60" />
              {{ nextLocale.label }}
            </a>
          </li>
        </ul>
      </div>

      <RouterLink
        to="/"
        class="btn btn-ghost h-auto min-h-0 px-2 py-[0.2em] kawaru-text-150 max-[360px]:kawaru-text-125"
      >
        <BrandName />
      </RouterLink>
    </div>

    <!-- center: 大屏水平菜单（details/summary 原生下拉）。
         1024–1279 px 放不下英文整行，收紧字号和内边距，否则头像会被挤出屏幕 -->
    <div class="navbar-center hidden lg:flex">
      <ul class="menu menu-horizontal gap-[0.25em] px-1 kawaru-text-87 xl:kawaru-text-100">
        <li v-for="(item, i) in items" :key="i">
          <details v-if="item.kind === 'group'">
            <summary
              class="rounded-lg px-[0.5em] xl:px-[1em] py-[0.45em] font-medium transition-colors hover:bg-base-200/70"
            >
              {{ localized(item.label) }}
            </summary>
            <ul
              class="z-[1] mt-2 w-[13em] whitespace-nowrap rounded-box nav-glass-panel p-2 shadow-lg kawaru-text-87"
            >
              <li v-for="child in item.children" :key="child.to">
                <NavLink
                  :item="child"
                  class="rounded-lg py-[0.55em] transition-colors hover:bg-base-200/60"
                  active-class="!bg-primary/10 !text-primary font-medium"
                  @click="closeDetails"
                />
              </li>
            </ul>
          </details>
          <NavLink
            v-else
            :item="item"
            class="rounded-lg px-[0.5em] xl:px-[1em] py-[0.45em] font-medium transition-colors hover:bg-base-200/70"
            active-class="!bg-primary/10 !text-primary"
          />
        </li>
      </ul>
    </div>

    <!-- end: 语言切换 + 主题切换 + 头像下拉（登录后是用户菜单，未登录是登录/注册入口） -->
    <div class="navbar-end gap-[0.4em]">
      <!-- 显示「将要切换到」的语言简称（中文界面显示 EN，英文界面显示 中），与主题按钮同尺寸。
           手机宽度下隐藏，入口移到左侧汉堡菜单底部。 -->
      <button
        v-if="nav.localeToggle !== false"
        class="btn btn-ghost btn-circle kawaru-text-100 [--size:2.6em] hidden sm:inline-flex"
        :aria-label="$t('common.language.switch')"
        :title="nextLocale.label"
        @click="toggleLocale"
      >
        <span class="kawaru-text-87 font-semibold leading-none">{{ nextLocale.short }}</span>
      </button>

      <button
        v-if="nav.themeToggle !== false"
        class="btn btn-ghost btn-circle kawaru-text-100 [--size:2.6em]"
        :aria-label="$t('common.nav.toggleTheme')"
        @click="toggleTheme"
      >
        <SvgIcon v-if="!isDark" type="sun" class="text-yellow-400" />
        <SvgIcon v-else type="moon" class="text-indigo-300" />
      </button>

      <div class="dropdown dropdown-end">
        <!-- daisyui 5 里占位头像类是 avatar-placeholder（旧版 placeholder 不再居中内容） -->
        <div
          tabindex="0"
          role="button"
          class="btn btn-ghost btn-circle avatar avatar-placeholder kawaru-text-100 [--size:2.6em]"
          :class="{ 'tooltip tooltip-bottom': !user }"
          :data-tip="user ? undefined : guestHint"
          :aria-label="user?.username ?? guestHint"
        >
          <div
            v-if="user"
            class="w-[2.2em] rounded-full bg-gradient-to-br from-[var(--brand-accent)] to-primary text-primary-content"
          >
            <span class="kawaru-text-87 font-medium">{{
              user.username.slice(0, 2).toUpperCase()
            }}</span>
          </div>
          <div v-else class="w-[2.2em] rounded-full bg-base-200 text-base-content/60">
            <SvgIcon type="user-circle" />
          </div>
        </div>
        <ul
          tabindex="0"
          class="menu dropdown-content nav-glass-panel rounded-box z-[1] mt-3 w-[14em] p-2 shadow-lg kawaru-text-95"
        >
          <li class="menu-title kawaru-text-75">
            {{ user?.username ?? $t('common.nav.notSignedIn') }}
          </li>
          <template v-if="user">
            <li v-for="(item, i) in userItems" :key="i">
              <NavLink
                v-if="item.kind === 'link'"
                :item="item"
                class="rounded-lg transition-colors"
                @click="closeDropdown"
              />
              <a
                v-else-if="item.action === 'logout'"
                class="rounded-lg transition-colors"
                @click="onLogout"
                >{{ localized(item.label) }}</a
              >
            </li>
          </template>
          <template v-else>
            <li v-for="link in guestLinks" :key="link.to">
              <NavLink
                :item="link"
                class="rounded-lg transition-colors"
                :class="{ '!text-primary font-medium': link.primary }"
                @click="closeDropdown"
              />
            </li>
          </template>
        </ul>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* Hero's cool surface colours, with a translucent finish for navigation. */
.page-navbar {
  --nav-glass-surface: #edf1f4;
  --nav-glass-highlight: rgb(255 255 255 / 0.5);
  --nav-glass-line: color-mix(in oklab, var(--color-base-content) 10%, transparent);
  --nav-glass-shadow: rgb(28 45 64 / 0.12);
  border-bottom: 1px solid var(--nav-glass-line);
  box-shadow:
    inset 0 1px var(--nav-glass-highlight),
    0 4px 18px -12px var(--nav-glass-shadow);
}
/* 顶栏的磨砂底放在伪元素上：backdrop-filter 写在顶栏本身时，里面的下拉菜单模糊不到页面内容 */
.page-navbar::before {
  content: '';
  position: absolute;
  inset: 0;
  z-index: -1;
}
.page-navbar::before,
.nav-glass-panel {
  /* Opaque fallback where backdrop filtering is unavailable. */
  background: var(--nav-glass-surface);
}
.nav-glass-panel {
  border: 1px solid var(--nav-glass-line);
  box-shadow:
    inset 0 1px var(--nav-glass-highlight),
    0 12px 32px -12px var(--nav-glass-shadow);
}
[data-theme='dark'] .page-navbar {
  --nav-glass-surface: #232a33;
  --nav-glass-highlight: rgb(255 255 255 / 0.06);
  --nav-glass-line: rgb(230 239 250 / 0.12);
  --nav-glass-shadow: rgb(0 0 0 / 0.4);
}
@supports ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px))) {
  .page-navbar::before,
  .nav-glass-panel {
    background:
      linear-gradient(115deg, var(--nav-glass-highlight), transparent 65%),
      color-mix(in oklab, var(--nav-glass-surface) 82%, transparent);
    -webkit-backdrop-filter: blur(24px) saturate(0.85);
    backdrop-filter: blur(24px) saturate(0.85);
  }
}
</style>

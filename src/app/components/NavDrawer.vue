<script setup lang="ts">
import { computed } from 'vue'
import { localized } from '@/shared/config/localizedText'
import { filterNavItems, getConfig } from '@/shared/config/runtimeConfig'
import { useNavSession } from '../composables/useNavSession'
import BrandName from './BrandName.vue'
import NavLink from './NavLink.vue'

const open = defineModel<boolean>('open', { default: false })
const { user, viewer } = useNavSession()

// 登录后把账户链接接在主菜单后面；登录入口和退出不进抽屉，退出由 FAB 承担
const items = computed(() => {
  const nav = getConfig().nav!
  const account = user.value ? nav.userMenu.filter((item) => item.kind === 'link') : []
  return filterNavItems([...nav.items, ...account], viewer.value)
})
</script>

<template>
  <div class="drawer z-[9998]">
    <!-- 只给 daisyUI 的抽屉样式用，打开和关闭都有单独的按钮，不进 Tab 顺序 -->
    <input
      id="nav-drawer"
      v-model="open"
      type="checkbox"
      class="drawer-toggle"
      tabindex="-1"
      aria-hidden="true"
    />
    <div class="drawer-side fixed inset-0 h-screen">
      <label
        for="nav-drawer"
        :aria-label="$t('common.nav.closeSidebar')"
        class="drawer-overlay"
        @click.prevent="open = false"
      ></label>
      <nav
        class="menu p-[clamp(1rem,5.2vw,2.5rem)] w-[clamp(260px,55vw,420px)] min-h-full bg-base-100 text-base-content flex flex-col gap-[clamp(0.6rem,2.5vw,1.2rem)] overflow-y-auto overflow-x-hidden shadow-2xl"
      >
        <li class="menu-title mb-8 flex items-center px-2">
          <BrandName class="kawaru-text-drawer-brand" />
        </li>

        <li v-for="(item, i) in items" :key="i">
          <details v-if="item.kind === 'group'">
            <summary
              class="flex items-center gap-[clamp(0.6rem,2.5vw,1.2rem)] py-[clamp(0.6rem,2.5vw,1.2rem)] px-[clamp(0.4rem,1.7vw,0.8rem)] kawaru-text-drawer-group font-medium rounded-lg transition-colors hover:bg-base-200/70 cursor-pointer"
            >
              <span class="grid place-items-center shrink-0 size-[clamp(1.5rem,4.6vw,2.2rem)]">
                <SvgIcon :type="item.icon" class="text-base-content/70" />
              </span>
              <span class="whitespace-nowrap">{{ localized(item.label) }}</span>
            </summary>

            <ul
              class="ml-[clamp(1.8rem,5.2vw,2.5rem)] mt-[clamp(0.2rem,1vw,0.5rem)] flex flex-col gap-[clamp(0.4rem,1.6vw,0.75rem)] border-l-2 border-base-200/60 pl-[clamp(0.5rem,2vw,1rem)]"
            >
              <li v-for="child in item.children" :key="child.to">
                <NavLink
                  :item="child"
                  class="flex items-center gap-[clamp(0.5rem,2vw,1rem)] py-[clamp(0.5rem,1.9vw,0.9rem)] px-[clamp(0.3rem,1.3vw,0.6rem)] kawaru-text-drawer-item font-medium rounded-lg transition-colors hover:bg-base-200/60"
                  active-class="!bg-primary/10 !text-primary"
                  @click="open = false"
                >
                  <span class="grid place-items-center shrink-0 size-[clamp(1.2rem,3.8vw,1.8rem)]">
                    <SvgIcon :type="child.icon" class="text-base-content/60" />
                  </span>
                  <span class="whitespace-nowrap">{{ localized(child.label) }}</span>
                </NavLink>
              </li>
            </ul>
          </details>
          <NavLink
            v-else
            :item="item"
            class="flex items-center gap-[clamp(0.6rem,2.5vw,1.2rem)] py-[clamp(0.6rem,2.5vw,1.2rem)] px-[clamp(0.4rem,1.7vw,0.8rem)] kawaru-text-drawer-group font-medium rounded-lg transition-colors hover:bg-base-200/70"
            active-class="!bg-primary/10 !text-primary"
            @click="item.closeOnClick !== false && (open = false)"
          >
            <span class="grid place-items-center shrink-0 size-[clamp(1.5rem,4.6vw,2.2rem)]">
              <SvgIcon :type="item.icon" class="text-base-content/70" />
            </span>
            <span class="whitespace-nowrap">{{ localized(item.label) }}</span>
          </NavLink>
        </li>
      </nav>
    </div>
  </div>
</template>

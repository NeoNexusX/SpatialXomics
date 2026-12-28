<script setup lang="ts">
import type { AdminUser, UserListFilters } from '@/features/users/types/user'
import { t } from '@/i18n'
import type { PageMeta } from '@/shared/api/response'
import DataTable from '@/shared/components/DataTable.vue'
import SearchInput from '@/shared/components/SearchInput.vue'
import StatusBadge from '@/shared/components/StatusBadge.vue'
import { getRegionName } from '@/shared/utils/regionOptions'
import IdentityBadge from './IdentityBadge.vue'

defineProps<{
  users: AdminUser[]
  loading: boolean
  meta: PageMeta
  size: number
}>()

const filters = defineModel<UserListFilters>('filters', { required: true })

const emit = defineEmits<{
  (e: 'search'): void
  (e: 'reset-filters'): void
  (e: 'open-drawer', user: AdminUser): void
  (e: 'go-to-page', page: number): void
  (e: 'change-size', size: number): void
}>()

const COLUMNS = [
  { key: 'username', label: () => t('common.field.username'), width: '22%' },
  { key: 'identity', label: () => t('users.field.identity'), width: '12%' },
  { key: 'status', label: () => t('common.field.status'), width: '14%' },
  { key: 'institution', label: () => t('users.field.institution'), width: '22%' },
  { key: 'region', label: () => t('common.field.region'), width: '17%' },
  { key: 'view', label: () => t('common.action.view'), width: '13%' },
]

/** 输入法里的回车是在确认候选词，不是搜索 */
function searchOnEnter(event: KeyboardEvent) {
  if (!event.isComposing) emit('search')
}
</script>

<template>
  <DataTable
    :columns="COLUMNS"
    :rows="users"
    :row-key="(user) => user.username"
    :loading="loading"
    min-width="700px"
    empty-icon="duplicate"
    :empty-text="$t('users.table.empty')"
    :meta="meta"
    :size="size"
    :show-page-text="false"
    @go-to-page="emit('go-to-page', $event)"
    @change-size="emit('change-size', $event)"
  >
    <template #toolbar>
      <SearchInput
        v-model="filters.username"
        :placeholder="$t('users.table.searchPlaceholder')"
        class="w-full sm:w-64"
        @search="emit('search')"
      />

      <select
        v-model="filters.status"
        :aria-label="$t('common.field.status')"
        class="select select-bordered rounded-lg bg-base-100 font-normal kawaru-text-100 w-full sm:w-36"
      >
        <!-- value 是发给后端的筛选值，保持英文；只翻译显示文字 -->
        <option value="">{{ $t('users.table.allStatus') }}</option>
        <option value="Active">{{ $t('common.status.active') }}</option>
        <option value="Inactive">{{ $t('common.status.inactive') }}</option>
      </select>

      <input
        v-model="filters.institution"
        type="text"
        :placeholder="$t('users.table.institutionPlaceholder')"
        class="input input-bordered rounded-lg bg-base-100 font-normal kawaru-text-100 w-full sm:w-44 focus:outline-none focus:border-primary/50"
        @keydown.enter="searchOnEnter"
      />

      <input
        v-model="filters.region"
        type="text"
        :placeholder="$t('users.table.regionPlaceholder')"
        class="input input-bordered rounded-lg bg-base-100 font-normal kawaru-text-100 w-full sm:w-36 focus:outline-none focus:border-primary/50"
        @keydown.enter="searchOnEnter"
      />

      <button
        class="btn btn-primary rounded-lg font-medium shadow-sm flex-1 sm:flex-none sm:ml-auto kawaru-text-87"
        @click="emit('search')"
      >
        {{ $t('common.action.search') }}
      </button>

      <button
        class="btn btn-outline border border-base-300 text-base-content/70 hover:bg-base-200 font-medium whitespace-nowrap flex-1 sm:flex-none kawaru-text-87"
        @click="emit('reset-filters')"
      >
        {{ $t('users.table.resetFilters') }}
      </button>
    </template>

    <template #row="{ row: user }">
      <td class="font-medium text-base-content py-4 px-4 text-center">{{ user.username }}</td>
      <td class="px-4 text-center">
        <IdentityBadge :identity="user.identity" class="badge-sm kawaru-text-62" />
      </td>
      <td class="px-4 text-center">
        <StatusBadge :status="user.active ? 'active' : 'inactive'" class="kawaru-text-100" />
      </td>
      <td class="text-base-content/80 px-4 text-center">{{ user.institution || '—' }}</td>
      <td class="text-base-content/80 px-4 text-center">{{ getRegionName(user.region) || '—' }}</td>
      <td class="px-4 text-center">
        <!-- 触屏没有悬停，按钮一直显示 -->
        <button
          class="btn btn-ghost border border-base-200/60 rounded-lg hover:bg-base-100 hover:border-base-300 bg-transparent kawaru-text-100 font-medium h-8 min-h-8 sm:pointer-fine:opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity"
          @click="emit('open-drawer', user)"
        >
          {{ $t('common.action.view') }}
        </button>
      </td>
    </template>
  </DataTable>
</template>

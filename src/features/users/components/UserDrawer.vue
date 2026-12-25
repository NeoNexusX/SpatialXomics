<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { AdminUser, UserQuotaLimits } from '@/features/users/types/user'
import { getRegionName } from '@/shared/utils/regionOptions'
import { profileOptionLabel } from '@/shared/constants/profileOptions'
import { formatBytes } from '@/shared/utils/format'
import StatusBadge from '@/shared/components/StatusBadge.vue'
import IdentityBadge from './IdentityBadge.vue'
import { t } from '@/i18n'

const props = defineProps<{
  selectedUser: AdminUser | null
  currentUsername?: string
  quotaLoading: boolean
}>()

const quotaLimits = defineModel<UserQuotaLimits>('quotaLimits', { required: true })

defineEmits<{
  (e: 'close'): void
  (e: 'delete'): void
  (e: 'save-quota'): void
}>()

const details = computed(() => {
  const user = props.selectedUser
  if (!user) return []
  return [
    { label: t('users.field.id'), value: user.id },
    { label: t('common.field.email'), value: user.email },
    { label: t('users.field.institution'), value: user.institution },
    { label: t('common.field.region'), value: getRegionName(user.region) },
    { label: t('common.field.position'), value: profileOptionLabel(user.position) },
    { label: t('common.field.researchField'), value: profileOptionLabel(user.research_field) },
    { label: t('users.field.orcid'), value: user.orcid },
    { label: t('users.field.homepage'), value: user.homepage, href: user.homepage },
  ]
})

const quotaFields = computed(
  () =>
    [
      { key: 'max_file_count', label: t('users.drawer.maxFileCount') },
      { key: 'max_total_file_size', label: t('users.drawer.maxStorage') },
      { key: 'max_processing_count', label: t('users.drawer.maxProcessing') },
      { key: 'max_download_count', label: t('users.drawer.maxDownloads') },
    ] as const,
)

// 只校验改过的项。后端四项都是整数，小数会被拒绝
const invalid = ref<Partial<Record<keyof UserQuotaLimits, boolean>>>({})
const hasErrors = computed(() => Object.values(invalid.value).some(Boolean))

function validate(key: keyof UserQuotaLimits) {
  const value = quotaLimits.value[key]
  invalid.value[key] = !Number.isInteger(value) || value < 1
}

watch(
  () => props.selectedUser,
  () => (invalid.value = {}),
)
</script>

<template>
  <dialog v-if="selectedUser" class="modal modal-open">
    <div class="modal-box max-w-xl p-0 bg-base-100 text-base-content">
      <!-- Header -->
      <div class="px-6 py-4 border-b border-base-200 flex items-center justify-between">
        <h2 class="kawaru-text-125 font-semibold">{{ $t('users.drawer.title') }}</h2>
        <button
          class="btn btn-sm btn-circle btn-ghost text-base-content/60 hover:bg-base-200"
          :aria-label="$t('common.action.close')"
          @click="$emit('close')"
        >
          <SvgIcon type="close" class="size-5" />
        </button>
      </div>

      <!-- Body -->
      <div class="px-6 py-4 space-y-4">
        <!-- User Info Card -->
        <div class="flex items-center gap-4 p-4 bg-base-200/40 rounded-xl border border-base-200/60">
          <div class="avatar placeholder shrink-0">
            <div
              class="bg-base-100 shadow-sm border border-base-200 text-base-content rounded-full w-16 h-16 flex items-center justify-center"
            >
              <span class="kawaru-text-150 font-bold uppercase">{{
                selectedUser.username.substring(0, 1)
              }}</span>
            </div>
          </div>
          <div class="min-w-0">
            <h3 class="kawaru-text-125 font-semibold truncate">{{ selectedUser.username }}</h3>
            <div class="flex gap-2 items-center mt-1.5">
              <StatusBadge
                :status="selectedUser.active ? 'active' : 'inactive'"
                class="kawaru-text-87"
              />
              <IdentityBadge :identity="selectedUser.identity" class="kawaru-text-75" />
            </div>
          </div>
        </div>

        <!-- Detail Fields -->
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-4">
          <div v-for="field in details" :key="field.label">
            <span class="kawaru-text-87 font-medium text-base-content/50">{{ field.label }}</span>
            <p class="kawaru-text-100 mt-0.5 break-words">
              <a v-if="field.href" :href="field.href" target="_blank" class="link link-primary">
                {{ field.value }}
              </a>
              <template v-else>{{ field.value || '—' }}</template>
            </p>
          </div>
        </div>

        <hr class="border-base-200/60" />

        <!-- Current Usage -->
        <div>
          <h3 class="kawaru-text-100 font-semibold mb-3">{{ $t('users.drawer.currentUsage') }}</h3>
          <div class="grid grid-cols-2 gap-x-6 gap-y-3">
            <div class="bg-base-200/40 rounded-lg p-3 text-center">
              <div class="kawaru-text-87 text-base-content/50">{{ $t('common.stat.files') }}</div>
              <div class="kawaru-text-125 font-semibold mt-1">{{ selectedUser.file_count ?? 0 }}</div>
            </div>
            <div class="bg-base-200/40 rounded-lg p-3 text-center">
              <div class="kawaru-text-87 text-base-content/50">{{ $t('users.drawer.storageUsed') }}</div>
              <div class="kawaru-text-125 font-semibold mt-1">{{ formatBytes(selectedUser.total_file_size ?? 0) }}</div>
            </div>
          </div>
        </div>

        <!-- Quota Limits -->
        <div>
          <h3 class="kawaru-text-100 font-semibold mb-3">{{ $t('users.drawer.quotaLimits') }}</h3>
          <div class="grid grid-cols-2 gap-x-6 gap-y-3">
            <label v-for="field in quotaFields" :key="field.key" class="form-control">
              <span class="kawaru-text-87 font-medium text-base-content/50 mb-1">
                {{ field.label }}
              </span>
              <input
                v-model.number="quotaLimits[field.key]"
                type="number"
                min="1"
                step="1"
                class="input input-bordered kawaru-text-87 h-8"
                :class="{ 'input-error': invalid[field.key] }"
                placeholder="≥ 1"
                @input="validate(field.key)"
              />
              <span v-if="invalid[field.key]" class="kawaru-text-75 text-error mt-0.5">
                {{ $t('users.drawer.mustBeInteger') }}
              </span>
            </label>
          </div>
          <button
            class="btn btn-primary w-full mt-3 rounded-lg font-medium kawaru-text-87"
            :disabled="quotaLoading || hasErrors"
            @click="$emit('save-quota')"
          >
            <span v-if="quotaLoading" class="loading loading-spinner loading-sm"></span>
            {{ $t('users.drawer.saveQuota') }}
          </button>
        </div>
      </div>

      <!-- Footer -->
      <div
        v-if="selectedUser.username !== currentUsername && selectedUser.identity !== 'admin'"
        class="px-6 py-4 border-t border-base-200 bg-base-200/40 rounded-b-2xl flex"
      >
        <button
          class="btn flex-1 rounded-xl shadow-sm text-white border-none font-medium bg-error hover:bg-error/80 kawaru-text-87"
          @click="$emit('delete')"
        >
          {{ $t('common.action.delete') }}
        </button>
      </div>
    </div>

    <form method="dialog" class="modal-backdrop">
      <button @click="$emit('close')">{{ $t('common.action.close') }}</button>
    </form>
  </dialog>
</template>

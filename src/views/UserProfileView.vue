<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import ChangePasswordModal from '@/features/users/components/ChangePasswordModal.vue'
import EmailChangeModal from '@/features/users/components/EmailChangeModal.vue'
import { useUserProfileForm } from '@/features/users/composables/useUserProfileForm'
import { identityLabel } from '@/features/users/utils/identityLabel'
import IconInput from '@/shared/components/IconInput.vue'
import IconSelect from '@/shared/components/IconSelect.vue'
import LoadErrorAlert from '@/shared/components/LoadErrorAlert.vue'
import { useUserQuota } from '@/shared/composables/useUserQuota'
import { POSITION_OPTIONS, profileOptionLabel } from '@/shared/constants/profileOptions'
import { getRegionOptions } from '@/shared/utils/regionOptions'

// 不写进模板：vue-tsc 3.3.13 起会把组件属性里的 `//` 当成注释改写，这个模板的类型检查会出错
const HOMEPAGE_PLACEHOLDER = 'https://example.com'
const QUOTA_COLORS = ['progress-primary', 'progress-secondary', 'progress-accent', 'progress-info']

const { form, loaded, loadFailed, load, saving, save } = useUserProfileForm()
const { quotaItems, fetchQuota } = useUserQuota()
/** 国家名随界面语言变化，提交的始终是 ISO 代码 */
const regionOptions = computed(() => getRegionOptions())
const openModal = ref<'email' | 'password' | null>(null)

onMounted(() => {
  load()
  fetchQuota()
})
</script>

<template>
  <div
    class="flex-1 w-full flex flex-col justify-center items-center py-6 sm:py-8 px-4 sm:px-6 lg:px-8 bg-base-200 kawaru-text-100"
  >
    <div
      class="card w-full max-w-7xl bg-base-100 border border-base-300 shadow-sm overflow-hidden flex flex-col"
    >
      <div
        class="max-h-36 shrink-0 bg-gradient-to-r from-primary/20 to-secondary/20 flex items-center px-4 sm:px-8 py-6 sm:py-8"
      >
        <h1
          class="kawaru-text-page-title leading-[1.15] font-bold bg-gradient-to-r from-primary to-secondary bg-clip-text text-transparent w-fit"
        >
          {{ $t('users.profile.title') }}
        </h1>
      </div>

      <div v-if="loadFailed" class="card-body p-4 sm:p-8">
        <LoadErrorAlert :target="$t('users.profile.title')" @retry="load" />
      </div>

      <div v-else class="card-body p-4 sm:p-8 space-y-6">
        <div class="flex flex-col sm:flex-row gap-6 items-center mb-6">
          <div class="avatar placeholder ring ring-base-100 ring-offset-2 rounded-full">
            <div
              class="bg-primary text-primary-content rounded-full w-24 h-24 flex items-center justify-center kawaru-text-187"
            >
              <span>{{ (form.username || 'U').charAt(0).toUpperCase() }}</span>
            </div>
          </div>

          <div class="flex-1 w-full grid grid-cols-1 md:grid-cols-2 gap-4">
            <IconInput
              :label="$t('common.field.username')"
              :model-value="form.username"
              readonly
            />
            <IconInput
              :label="$t('users.field.identity')"
              :model-value="identityLabel(form.identity)"
              readonly
            />
            <div class="flex flex-col sm:flex-row sm:items-end gap-3">
              <IconInput
                class="flex-[3]"
                :label="$t('common.field.email')"
                :model-value="form.email"
                readonly
              />
              <button
                class="sm:flex-[2] btn whitespace-nowrap w-full sm:w-auto kawaru-text-87"
                type="button"
                @click="openModal = 'email'"
              >
                {{ $t('users.changeEmail.title') }}
              </button>
            </div>
            <div class="flex flex-col sm:flex-row sm:items-end gap-3">
              <IconInput
                class="flex-[3]"
                :label="$t('common.field.password')"
                model-value="••••••••"
                readonly
              />
              <button
                class="sm:flex-[2] btn whitespace-nowrap w-full sm:w-auto kawaru-text-87"
                type="button"
                @click="openModal = 'password'"
              >
                {{ $t('users.changePassword.title') }}
              </button>
            </div>
          </div>
        </div>

        <div class="divider kawaru-text-125">{{ $t('users.profile.quotaUsage') }}</div>
        <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          <div
            v-for="(item, index) in quotaItems"
            :key="item.label"
            class="bg-base-200 rounded-lg p-4"
          >
            <div class="kawaru-text-100 lg:kawaru-text-112 text-base-content/60 mb-1">
              {{ item.label }}
            </div>
            <div class="kawaru-text-100 font-semibold">{{ item.used }} / {{ item.limit }}</div>
            <progress
              class="progress w-full mt-2"
              :class="QUOTA_COLORS[index]"
              :value="item.percent"
              max="100"
            ></progress>
          </div>
        </div>

        <div class="divider kawaru-text-125">{{ $t('users.profile.academicProfile') }}</div>
        <form class="space-y-4" @submit.prevent="save">
          <div class="grid grid-cols-1 md:grid-cols-2 gap-6">
            <IconInput
              v-model="form.institution"
              :label="$t('users.field.institution')"
              :placeholder="$t('users.profile.institutionPlaceholder')"
            />
            <IconSelect
              v-model="form.position"
              :label="$t('common.field.position')"
              :options="POSITION_OPTIONS"
              :label-of="profileOptionLabel"
              :placeholder="$t('users.profile.positionPlaceholder')"
            />
            <IconInput
              v-model="form.research_field"
              :label="$t('common.field.researchField')"
              :placeholder="$t('users.profile.researchFieldPlaceholder')"
            />
            <IconSelect
              v-model="form.region"
              :label="$t('common.field.region')"
              :options="regionOptions"
              :placeholder="$t('users.profile.regionPlaceholder')"
            />
            <IconInput
              v-model="form.orcid"
              :label="$t('users.field.orcid')"
              placeholder="0000-0000-0000-0000"
            />
            <IconInput
              v-model="form.homepage"
              :label="$t('users.field.homepage')"
              :placeholder="HOMEPAGE_PLACEHOLDER"
            />
          </div>

          <div class="flex justify-end pt-4 border-t border-base-200 mt-6">
            <button
              class="btn btn-primary kawaru-text-87"
              type="submit"
              :disabled="saving || !loaded"
            >
              <span v-if="saving" class="loading loading-spinner"></span>
              {{ $t('users.profile.saveAll') }}
            </button>
          </div>
        </form>
      </div>
    </div>

    <EmailChangeModal
      :open="openModal === 'email'"
      :username="form.username"
      @changed="form.email = $event"
      @close="openModal = null"
    />
    <ChangePasswordModal
      :open="openModal === 'password'"
      :username="form.username"
      @close="openModal = null"
    />
  </div>
</template>

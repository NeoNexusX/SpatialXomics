<script setup lang="ts">
import IconInput from '@/shared/components/IconInput.vue'
import IconSelect from '@/shared/components/IconSelect.vue'
import SelectWithOther from '@/shared/components/SelectWithOther.vue'
import {
  POSITION_OPTIONS,
  profileOptionLabel,
  RESEARCH_FIELD_OPTIONS,
} from '@/shared/constants/profileOptions'
import type { RegisterFormState } from '../composables/useRegisterForm'

/** 注册页右栏：学术身份和提交按钮 */
defineProps<{ state: RegisterFormState }>()
</script>

<template>
  <div
    class="w-full lg:w-1/2 p-5 sm:p-8 md:p-10 pb-8 flex flex-col flex-1 min-h-0 bg-base-200/50 dark:bg-base-200/20"
  >
    <div class="min-h-[72px] mb-4">
      <h3 class="kawaru-text-150 font-bold">{{ $t('auth.register.profileTitle') }}</h3>
      <p class="text-base-content/60 kawaru-text-100 mt-3">
        {{ $t('auth.register.profileSubtitle') }}
      </p>
    </div>

    <div class="flex flex-col gap-5 *:min-h-[56px]">
      <IconInput
        v-bind="state.field('institution')"
        icon-type="institution"
        required
        validator
        :placeholder="$t('auth.field.institution')"
      />
      <IconSelect
        v-bind="state.field('position')"
        :options="POSITION_OPTIONS"
        :label-of="profileOptionLabel"
        icon-type="position"
        :placeholder="$t('common.field.position')"
      />
      <IconSelect
        v-bind="state.field('region')"
        :options="state.regionOptions"
        icon-type="region"
        :placeholder="$t('common.field.region')"
      />
      <SelectWithOther
        v-bind="state.field('research_field')"
        :options="RESEARCH_FIELD_OPTIONS"
        :label-of="profileOptionLabel"
        icon-type="research"
        required
        validator
        :placeholder="$t('common.field.researchField')"
        :other-placeholder="$t('auth.field.researchFieldOther')"
      />
      <IconInput
        v-bind="state.field('orcid')"
        icon-type="id-card"
        validator
        :placeholder="$t('auth.field.orcid')"
      />
      <IconInput
        v-bind="state.field('homepage')"
        icon-type="link"
        validator
        :placeholder="$t('auth.field.homepage')"
      />
    </div>

    <div class="mt-auto pt-6">
      <button
        type="submit"
        class="btn btn-primary w-full btn-lg shadow-xl hover:scale-[1.01] transition-transform kawaru-text-112"
        :disabled="state.submitting"
      >
        <span v-if="state.submitting" class="loading loading-spinner loading-md"></span>
        <template v-else>{{ $t('auth.register.submit') }}</template>
      </button>
    </div>
  </div>
</template>

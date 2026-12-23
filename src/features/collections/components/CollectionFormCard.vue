<script setup lang="ts">
import { metadataMaxLength } from '../constants/metadataFields'
import SectionCard from './SectionCard.vue'

/** 创建页第 3 步：名称和简介。上限取自字段定义表，即后端写入校验的上限 */
const name = defineModel<string>('name', { required: true })
const description = defineModel<string>('description', { required: true })
const nameMaxLength = metadataMaxLength('name')
const descriptionMaxLength = metadataMaxLength('description')
</script>

<template>
  <SectionCard :title="$t('collections.form.step3')">
    <div class="flex flex-col gap-4">
      <label class="flex flex-col gap-1.5">
        <span class="kawaru-text-87 font-medium text-base-content/80">
          {{ $t('common.field.name') }} <span class="text-error">*</span>
        </span>
        <input
          v-model="name"
          type="text"
          :maxlength="nameMaxLength"
          class="input input-bordered w-full kawaru-text-95"
          :placeholder="$t('collections.form.namePlaceholder')"
        />
      </label>

      <label class="flex flex-col gap-1.5">
        <span class="kawaru-text-87 font-medium text-base-content/80">
          {{ $t('collections.meta.description') }}
          <span class="font-normal text-base-content/50">{{
            $t('collections.form.optional')
          }}</span>
        </span>
        <textarea
          v-model="description"
          rows="3"
          :maxlength="descriptionMaxLength"
          class="textarea textarea-bordered w-full kawaru-text-95 resize-none"
          :placeholder="$t('collections.form.descriptionPlaceholder')"
        ></textarea>
        <span class="text-right kawaru-text-75 text-base-content/50">
          {{ description.length }}/{{ descriptionMaxLength }}
        </span>
      </label>
    </div>
  </SectionCard>
</template>

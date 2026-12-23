<template>
  <!-- 页面外壳与 CollectionsView 一致；pb-24 给 sticky 底部操作条留出空间 -->
  <div class="min-h-screen bg-base-200">
    <div class="max-w-[1680px] mx-auto p-4 md:p-8 pb-24 kawaru-text-100">
      <!-- 页头：返回链接 + 标题/说明。与 Public Datasets 等顶级页面同级，不带面包屑 -->
      <div class="mb-6 px-3">
        <!-- 路由跳转同样经过 onBeforeRouteLeave 脏态守卫（有未保存内容会弹确认） -->
        <router-link
          to="/collections"
          class="inline-flex items-center gap-1 kawaru-text-87 text-base-content/60 hover:text-primary transition-colors"
        >
          <SvgIcon type="back" class="w-[0.9em] h-[0.9em]" />
          {{ $t('collections.overview.backToCollections') }}
        </router-link>
        <h1 class="kawaru-text-page-title leading-[1.15] font-bold text-base-content mt-1">{{ $t('collections.create.title') }}</h1>
        <p class="kawaru-text-100 text-base-content/70 mt-1">
          {{ $t('collections.create.subtitle') }}
        </p>
      </div>

      <CollectionDatasetPicker :picker="picker" :title="$t('collections.picker.step1')" />

      <SelectedDatasetList
        class="mt-6"
        :selected="selected"
        @reorder="picker.move"
        @remove="picker.removeById"
        @clear-all="picker.clearSelection"
      />

      <!-- Step 3: 集合元信息（名称/简介） -->
      <CollectionFormCard
        class="mt-6"
        v-model:name="metadata.name"
        v-model:description="metadata.description"
      />

      <!-- Step 4: 学术元数据。可从选中数据集推导的 8 个 list 字段已自动预填，
           手改某字段后该字段停止自动同步，旁边出现「Reset to detected」。 -->
      <SectionCard
        class="mt-6"
        :title="$t('collections.create.step4')"
        :hint="$t('collections.create.step4Hint')"
      >
        <CollectionMetadataForm
          :draft="metadata"
          :exclude-keys="['name', 'description']"
          :auto-keys="DERIVED_METADATA_KEYS"
          :edited-keys="editedKeys"
          :required-keys="REQUIRED_METADATA_KEYS"
          @reset-field="resetDerivedField"
        />
      </SectionCard>
    </div>

    <!-- 底部 sticky 操作条：汇总 + Cancel/Create，选择/排序时始终可见。
         它不在上方 kawaru-text-100 容器内，需自行挂 kawaru-text-100 才能继承全站流体字号基准 -->
    <div
      class="kawaru-text-100 sticky bottom-0 z-30 bg-base-100/95 dark:bg-slate-800/95 backdrop-blur
        border-t border-base-300 py-3 px-4 md:px-8"
    >
      <div class="max-w-[1680px] mx-auto flex flex-col sm:flex-row items-center justify-between gap-3">
        <div class="text-base-content/70 kawaru-text-95">
          <span class="font-semibold text-base-content">{{ selected.length }}</span>
          {{ $t('collections.unit.dataset', selected.length) }} · {{ organismCount }}
          {{ $t('collections.unit.organism', organismCount) }}
        </div>
        <div class="flex items-center gap-2">
          <!-- 走路由离开，和返回链接共用未保存确认 -->
          <button class="btn kawaru-text-100" @click="router.push('/collections')">
            {{ $t('common.action.cancel') }}
          </button>
          <button
            class="btn btn-primary kawaru-text-100"
            :disabled="!canCreate || saving"
            @click="submit"
          >
            <SvgIcon v-if="!saving" type="plus" class="w-[1em] h-[1em]" />
            <span v-else class="loading loading-spinner loading-sm"></span>
            {{ $t('collections.create.title') }}
          </button>
        </div>
      </div>
    </div>

    <!-- 脏态离开确认（onBeforeRouteLeave promise 守卫驱动） -->
    <ConfirmDialog
      :open="showLeaveConfirm"
      :title="$t('collections.create.leaveTitle')"
      :message="$t('collections.create.leaveMessage')"
      :confirm-label="$t('common.action.discard')"
      danger
      @confirm="answerLeave(true)"
      @cancel="answerLeave(false)"
    />
  </div>
</template>

<script setup lang="ts">
import { useRouter } from 'vue-router'
import ConfirmDialog from '@/shared/components/ConfirmDialog.vue'
import CollectionDatasetPicker from '@/features/collections/components/CollectionDatasetPicker.vue'
import CollectionFormCard from '@/features/collections/components/CollectionFormCard.vue'
import CollectionMetadataForm from '@/features/collections/components/CollectionMetadataForm.vue'
import SectionCard from '@/features/collections/components/SectionCard.vue'
import SelectedDatasetList from '@/features/collections/components/SelectedDatasetList.vue'
import { REQUIRED_METADATA_KEYS } from '@/features/collections/constants/metadataFields'
import { DERIVED_METADATA_KEYS } from '@/features/collections/utils/deriveCollectionMetadata'
import { useCreateCollection } from '@/features/collections/composables/useCreateCollection'

const router = useRouter()
const {
  picker,
  organismCount,
  metadata,
  editedKeys,
  resetDerivedField,
  canCreate,
  submit,
  saving,
  showLeaveConfirm,
  answerLeave,
} = useCreateCollection()
const { selected } = picker
</script>

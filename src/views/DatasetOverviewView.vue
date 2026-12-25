<script setup lang="ts">
import { computed } from 'vue'
import { I18nT } from 'vue-i18n'
import { t } from '@/i18n'
import InfoField from '@/features/datasets/components/InfoField.vue'
import PreviewImage from '@/features/datasets/components/PreviewImage.vue'
import { useDatasetDetail } from '@/features/datasets/composables/useDatasetDetail'
import { sampleInfo } from '@/features/datasets/constants/fileMetadataFields'
import { formatVocabOrText } from '@/features/datasets/constants/vocabLabels'
import { buildPreviewImageUrl } from '@/features/datasets/utils/imageUtils'
import ConfirmDialog from '@/shared/components/ConfirmDialog.vue'
import FileName from '@/shared/components/FileName.vue'
import StateCard from '@/shared/components/StateCard.vue'
import { formatBytes, formatPixelSize } from '@/shared/utils/format'

const {
  source,
  goBack,
  dataset,
  loading,
  requiresAuth,
  goAuth,
  invalidShare,
  packing,
  downloadCurrent,
  isShareCopied,
  shareCurrent,
  makingPublic,
  showPublicConfirm,
  confirmSetPublic,
} = useDatasetDetail()

const canMakePublic = computed(() => source.value === 'my' && !dataset.value?.isPublic)

// key 是后端状态值；label 在 computed 里取，切换语言时会更新
const STATUS_BADGE: Record<string, { class: string; label: () => string }> = {
  completed: { class: 'bg-success/10 text-success', label: () => t('datasets.card.uploaded') },
  uploading: { class: 'bg-info/10 text-info', label: () => t('common.status.processing') },
  failed: { class: 'bg-error/10 text-error', label: () => t('common.status.failed') },
}
const statusBadge = computed(() => {
  const status = dataset.value?.status ?? ''
  const known = STATUS_BADGE[status]
  return known
    ? { class: known.class, label: known.label() }
    : { class: 'bg-base-200 text-base-content/70', label: status || '—' }
})

const sections = computed(() => {
  const d = dataset.value
  if (!d) return []
  return [
    {
      title: t('datasets.overview.sampleInfo'),
      fields: sampleInfo(d).map(({ label, value }) => ({
        label,
        value: formatVocabOrText(value),
      })),
    },
    {
      title: t('datasets.overview.msiSettings'),
      fields: [
        { label: t('common.meta.polarity'), value: formatVocabOrText(d.polarity) },
        { label: t('common.meta.ionisationSource'), value: formatVocabOrText(d.ionSource) },
        { label: t('common.meta.instrumentModel'), value: d.instrumentModel || '—' },
        { label: t('common.meta.analyzer'), value: formatVocabOrText(d.analyzer) },
        {
          label: t('common.meta.pixelSize'),
          value: formatPixelSize(d.pixelSizeHorizontal, d.pixelSizeVertical) || '—',
        },
        // m/z 要排成斜体，两者都有时由模板用 I18nT 拼
        {
          label: t('common.meta.resolvingPower'),
          value: d.resolvingPower ?? '—',
          atMz: d.resolvingPower && d.mz,
        },
        { label: t('common.meta.maldiMatrix'), value: formatVocabOrText(d.maldiMatrix) },
        {
          label: t('common.meta.matrixApplication'),
          value: formatVocabOrText(d.maldiMatrixApplication),
        },
        { label: t('common.meta.solvent'), value: formatVocabOrText(d.solvent) },
      ],
    },
    {
      title: t('datasets.overview.fileInfo'),
      fields: [
        { label: t('datasets.field.fileType'), value: d.fileType || '—' },
        { label: t('datasets.field.experimentType'), value: formatVocabOrText(d.experimentType) },
        { label: t('datasets.field.size'), value: formatBytes(d.sizeBytes) },
        { label: t('common.meta.spectrumMode'), value: d.spectrumMode || '—' },
        { label: t('common.meta.storageMode'), value: d.storageMode || '—' },
        { label: t('datasets.field.submittedBy'), value: d.submitter || '—' },
      ],
    },
  ]
})
</script>

<template>
  <div class="min-h-screen bg-base-200 p-4 md:p-8 font-sans kawaru-text-100">
    <div class="max-w-4xl mx-auto flex flex-col gap-6">
      <div class="flex flex-col gap-2 mb-2">
        <button
          @click="goBack"
          class="btn btn-ghost btn-md sm:btn-lg kawaru-text-100 text-base-content/70 hover:bg-base-300 rounded-lg shrink-0 self-start"
        >
          <SvgIcon type="back" class="mr-1" />
          {{
            source === 'public'
              ? $t('datasets.overview.backToPublic')
              : $t('datasets.overview.backToMy')
          }}
        </button>
        <h1
          class="kawaru-text-page-title leading-[1.15] font-bold text-base-content tracking-tight"
        >
          {{ $t('datasets.overview.title') }}
        </h1>
      </div>

      <div v-if="loading" class="space-y-6">
        <div
          class="card bg-base-100 rounded-2xl shadow-sm border border-base-200 p-6 flex flex-col md:flex-row gap-4 md:gap-6"
        >
          <div class="skeleton w-full aspect-[4/3] max-h-72 md:size-36 rounded-2xl shrink-0"></div>
          <div class="contents md:flex flex-1 flex-col justify-center gap-2">
            <div class="skeleton max-md:order-first h-8 w-3/4"></div>
            <div class="skeleton h-8 w-1/2"></div>
          </div>
        </div>
        <div
          v-for="i in 3"
          :key="i"
          class="card bg-base-100 rounded-2xl shadow-sm border border-base-200 p-6 space-y-4"
        >
          <div class="skeleton h-6 w-1/4 mb-4"></div>
          <div class="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-6">
            <div v-for="j in 3" :key="j" class="skeleton h-10 w-full md:w-32 lg:w-48"></div>
          </div>
        </div>
      </div>

      <StateCard
        v-else-if="requiresAuth"
        icon="password"
        :title="$t('datasets.overview.loginRequired')"
        :description="$t('datasets.overview.loginRequiredDesc')"
      >
        <button class="btn btn-primary kawaru-text-95" @click="goAuth('/login')">
          {{ $t('common.action.signIn') }}
        </button>
        <button class="btn btn-outline border-base-300 kawaru-text-95" @click="goAuth('/register')">
          {{ $t('common.action.register') }}
        </button>
      </StateCard>

      <StateCard
        v-else-if="invalidShare"
        icon="duplicate"
        :title="$t('datasets.overview.invalidShare')"
        :description="$t('datasets.overview.invalidShareDesc')"
      />

      <StateCard
        v-else-if="!dataset"
        icon="duplicate"
        :title="$t('common.state.empty')"
        :description="$t('datasets.overview.noDataDesc')"
      />

      <template v-else>
        <div
          class="card bg-base-100 rounded-2xl shadow-sm border border-base-200/60 p-6 flex flex-col md:flex-row gap-4 md:gap-6"
        >
          <!-- 手机上从上到下是名称、整行宽的大图、操作 -->
          <div
            class="w-full aspect-[4/3] max-h-72 md:size-36 bg-base-200/60 rounded-2xl shrink-0 border border-base-200 overflow-hidden"
          >
            <PreviewImage
              :src="buildPreviewImageUrl(dataset.imagePath)"
              :alt="dataset.filename ?? dataset.name"
            />
          </div>

          <div class="contents md:flex flex-1 min-w-0 flex-col justify-center gap-2">
            <h2
              class="max-md:order-first kawaru-text-125 md:kawaru-text-150 font-bold text-base-content wrap-anywhere"
            >
              <FileName :name="dataset.filename" />
            </h2>
            <!-- 下载、分享在左，「设为公开」和状态徽章推到右侧 -->
            <div class="flex flex-wrap items-center gap-2">
              <button
                @click="downloadCurrent"
                class="btn btn-sm h-8 min-h-8 btn-primary kawaru-text-75"
                :disabled="packing"
              >
                <span v-if="packing" class="loading loading-spinner loading-xs"></span>
                <SvgIcon v-else type="download" />
                {{ packing ? $t('datasets.card.packing') : $t('common.action.download') }}
              </button>
              <button
                @click="shareCurrent"
                class="btn btn-sm h-8 min-h-8 border shadow-sm transition-shadow hover:shadow-md kawaru-text-75"
                :class="
                  isShareCopied
                    ? 'border-success/30 bg-success/10 text-success hover:border-success/40 hover:bg-success/20'
                    : 'border-info/30 bg-info/10 text-info hover:border-info/50 hover:bg-info/20'
                "
              >
                <SvgIcon :type="isShareCopied ? 'check' : 'share'" />
                {{ isShareCopied ? $t('datasets.overview.linkCopied') : $t('common.action.share') }}
              </button>
              <div class="ml-auto flex items-center gap-2">
                <button
                  v-if="canMakePublic"
                  @click="showPublicConfirm = true"
                  class="btn btn-sm h-8 min-h-8 btn-outline btn-warning kawaru-text-75"
                >
                  <SvgIcon type="region" />
                  {{ $t('datasets.overview.makePublic') }}
                </button>
                <div
                  class="badge badge-soft h-8 min-h-8 shrink-0 border-0 px-3 py-0 font-medium kawaru-text-87"
                  :class="statusBadge.class"
                >
                  {{ statusBadge.label }}
                </div>
              </div>
            </div>
          </div>
        </div>

        <div
          v-for="section in sections"
          :key="section.title"
          class="card bg-base-100 rounded-2xl shadow-sm border border-base-200/60 p-6"
        >
          <h3 class="kawaru-text-112 font-bold text-base-content mb-4">{{ section.title }}</h3>
          <div class="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-6">
            <InfoField v-for="field in section.fields" :key="field.label" :label="field.label">
              <I18nT
                v-if="'atMz' in field && field.atMz"
                keypath="datasets.overview.resolvingPowerAt"
                scope="global"
              >
                <template #mzLabel><i>m/z</i></template>
                <template #mz>{{ field.atMz }}</template>
                <template #rp>{{ field.value }}</template>
              </I18nT>
              <template v-else>{{ field.value }}</template>
            </InfoField>
          </div>
        </div>
      </template>

      <ConfirmDialog
        :open="showPublicConfirm"
        :title="$t('datasets.overview.publicTitle')"
        :message="$t('datasets.overview.publicMessage')"
        :confirm-label="$t('datasets.overview.makePublic')"
        danger
        :loading="makingPublic"
        @confirm="confirmSetPublic"
        @cancel="showPublicConfirm = false"
      />
    </div>
  </div>
</template>

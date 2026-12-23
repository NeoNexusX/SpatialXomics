<script setup lang="ts">
import { shallowRef } from 'vue'
import { useRouter } from 'vue-router'
import type { File } from '@/features/datasets/types/dataset'
import DataSourceStep from '@/features/workspace/analysis/components/DataSourceStep.vue'
import PreprocessingPipelineStep from '@/features/workspace/analysis/components/PreprocessingPipelineStep.vue'
import AnalysisSummaryPanel from '@/features/workspace/analysis/components/AnalysisSummaryPanel.vue'
import { useAnalysisBuilder } from '@/features/workspace/analysis/composables/useAnalysisBuilder'

const router = useRouter()

// Jump to My Datasets and auto-open the upload modal
const goToUploadDataset = () => {
  router.push({ name: 'MyDatasets', query: { upload: '1' } })
}

const selectedDataset = shallowRef<File | null>(null)

const {
  availableMethods,
  modeNotice,
  selectedMethods,
  toggleMethod,
  methodParams,
  getParamError,
  pipelineSummary,
  metadataSummary,
  isComplete,
  canSubmit,
  submitting,
  submit,
} = useAnalysisBuilder(selectedDataset)
</script>

<template>
  <div class="p-4 sm:p-6 max-w-screen-2xl mx-auto kawaru-text-100">
    <div class="flex flex-col sm:flex-row items-start justify-between mb-6 gap-4">
      <div>
        <h1 class="kawaru-text-page-title leading-[1.15] font-semibold">{{ $t('workspace.analysis.title') }}</h1>
        <p class="kawaru-text-100 text-base-content/60 mt-1">
          {{ $t('workspace.analysis.subtitle') }}
        </p>
      </div>
      <button
        class="btn btn-primary shrink-0 w-full sm:w-auto kawaru-text-87"
        @click="goToUploadDataset"
        :title="$t('workspace.analysis.uploadHint')"
      >
        <SvgIcon type="upload" class="w-5 h-5" />
        {{ $t('common.action.uploadDataset') }}
      </button>
    </div>

    <div class="grid grid-cols-1 lg:grid-cols-4 gap-6">
      <div class="lg:col-span-3 space-y-6">
        <DataSourceStep v-model="selectedDataset" />

        <PreprocessingPipelineStep
          :groups="availableMethods"
          :mode-notice="modeNotice"
          :selected-methods="selectedMethods"
          :params="methodParams"
          :get-param-error="getParamError"
          @toggle-method="toggleMethod"
          @change-param="(key, value) => (methodParams[key] = value)"
        />
      </div>

      <AnalysisSummaryPanel
        :complete="isComplete"
        :pipeline="pipelineSummary"
        :metadata="metadataSummary"
        :dataset="selectedDataset"
        :can-submit="canSubmit"
        :submitting="submitting"
        @submit="submit"
      />
    </div>
  </div>
</template>

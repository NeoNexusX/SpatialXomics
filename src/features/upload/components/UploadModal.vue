<script setup lang="ts">
import { I18nT } from 'vue-i18n'
import ConfirmDialog from '@/shared/components/ConfirmDialog.vue'
import { useUploadFlow } from '../composables/useUploadFlow'
import ResumeUploadBanner from './ResumeUploadBanner.vue'
import UploadFilePicker from './UploadFilePicker.vue'
import UploadMetadataForm from './UploadMetadataForm.vue'
import UploadProgressPanel from './UploadProgressPanel.vue'

defineProps<{ isOpen: boolean }>()

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'upload-success', datasetName: string): void
}>()

const {
  form,
  detectedModes,
  pendingSession,
  resumeReady,
  resumeHint,
  discardResume,
  selectedPair,
  pickerResetKey,
  parsingMetadata,
  pickerError,
  uploadError,
  showPublicConfirm,
  progress,
  aborting,
  handlePairSelected,
  handlePairError,
  confirmAndUpload,
  startUpload,
  resumeUpload,
  abortUpload,
  closeModal,
} = useUploadFlow({
  close: () => emit('close'),
  uploadSuccess: (datasetName) => emit('upload-success', datasetName),
})
</script>

<template>
  <dialog class="modal" :class="{ 'modal-open': isOpen }">
    <div
      class="modal-box rounded-2xl w-11/12 max-w-2xl max-h-[90vh] flex flex-col text-base-content"
    >
      <h3 class="font-bold kawaru-text-150 mb-4 shrink-0">{{ $t('upload.modal.title') }}</h3>

      <UploadProgressPanel
        v-if="progress"
        :progress="progress"
        :aborting="aborting"
        @abort="abortUpload"
      />

      <div v-else class="flex flex-col flex-1 min-h-0">
        <div
          class="flex-1 overflow-y-auto overflow-x-hidden -mx-6 px-6 pt-4 pb-4 flex flex-col gap-4"
        >
          <div
            v-if="uploadError"
            class="rounded-lg border border-error/30 bg-error/5 px-4 py-3 kawaru-text-100 text-error break-words"
          >
            {{ uploadError }}
          </div>

          <ResumeUploadBanner
            v-if="pendingSession"
            :dataset-name="pendingSession.datasetName"
            :expected-files="pendingSession.source"
            :can-resume="resumeReady"
            :hint="resumeHint"
            @resume="resumeUpload"
            @discard="discardResume"
          />

          <UploadFilePicker
            :key="pickerResetKey"
            :selected-pair="selectedPair"
            :error="pickerError"
            :pending-resume="!!pendingSession"
            @pair-selected="handlePairSelected"
            @invalid-selection="handlePairError"
          />

          <UploadMetadataForm
            v-if="isOpen"
            v-model:form="form"
            :parsing-metadata="parsingMetadata"
            :detected-modes="detectedModes"
          />
        </div>

        <div
          class="flex items-center justify-end gap-2 mt-4 pt-4 border-t border-base-200 shrink-0"
        >
          <button
            class="btn border-none bg-blue-600 text-white hover:bg-blue-700 disabled:bg-blue-300 disabled:text-white/70 dark:disabled:bg-blue-900 kawaru-text-87"
            :disabled="!selectedPair || parsingMetadata || !!pendingSession"
            @click="confirmAndUpload"
          >
            {{ $t('upload.modal.confirmUpload') }}
          </button>
          <button class="btn btn-ghost kawaru-text-87" @click="closeModal">
            {{ $t('common.action.cancel') }}
          </button>
        </div>
      </div>
    </div>

    <form method="dialog" class="modal-backdrop">
      <button :disabled="!!progress" @click="closeModal">{{ $t('common.action.close') }}</button>
    </form>
  </dialog>

  <ConfirmDialog
    :open="showPublicConfirm"
    :title="$t('upload.publicConfirm.title')"
    :confirm-label="$t('upload.publicConfirm.confirm')"
    danger
    @confirm="startUpload"
    @cancel="showPublicConfirm = false"
  >
    <I18nT keypath="upload.publicConfirm.body" tag="span" scope="global">
      <template #publicWord>
        <strong>{{ $t('upload.publicConfirm.publicWord') }}</strong>
      </template>
    </I18nT>
  </ConfirmDialog>
</template>

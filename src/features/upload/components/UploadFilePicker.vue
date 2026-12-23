<script setup lang="ts">
import { computed } from 'vue'
import { t } from '@/i18n'
import { formatBytes } from '@/shared/utils/format'
import type { ImzmlFilePair } from '../utils/imzmlHelper'

const props = defineProps<{
  selectedPair: ImzmlFilePair | null
  error?: string
  pendingResume?: boolean
}>()

const emit = defineEmits<{
  (e: 'pair-selected', pair: ImzmlFilePair): void
  (e: 'invalid-selection', message: string): void
}>()

const selected = computed(() => {
  if (!props.selectedPair) return null
  const { imzml, ibd, baseName } = props.selectedPair
  return {
    files: `${imzml.name}, ${ibd.name}`,
    summary: { name: baseName, size: formatBytes(imzml.size + ibd.size) },
  }
})

const baseNameOf = (file: File) => file.name.slice(0, file.name.lastIndexOf('.'))

const onFileChange = (event: Event) => {
  const input = event.target as HTMLInputElement
  const files = Array.from(input.files ?? [])
  if (!files.length) return

  const findByExtension = (extension: string) =>
    files.find((file) => file.name.toLowerCase().endsWith(extension))
  const reject = (message: string) => {
    input.value = ''
    emit('invalid-selection', message)
  }

  const imzml = findByExtension('.imzml')
  const ibd = findByExtension('.ibd')
  if (!imzml || !ibd) return reject(t('upload.picker.errBoth'))

  const baseName = baseNameOf(imzml)
  if (baseName !== baseNameOf(ibd)) {
    return reject(t('upload.picker.errMismatch', { imzml: imzml.name, ibd: ibd.name }))
  }
  emit('pair-selected', { ibd, imzml, baseName: baseName || imzml.name })
}
</script>

<template>
  <label class="form-control w-full shrink-0">
    <div class="label">
      <span class="label-text">{{
        pendingResume ? $t('upload.picker.reselectPair') : $t('upload.picker.selectPair')
      }}</span>
    </div>
    <div
      class="relative flex items-center justify-between border border-base-content/20 rounded-lg px-3 py-2 bg-base-100 hover:bg-base-200/50 transition-colors overflow-hidden min-h-12"
    >
      <input
        type="file"
        multiple
        accept=".imzml,.ibd"
        class="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
        :title="$t('upload.picker.chooseFiles')"
        @change="onFileChange"
      />
      <div class="flex items-center gap-3 w-full pointer-events-none">
        <div class="btn btn-sm btn-neutral no-animation shrink-0 kawaru-text-75">
          {{ $t('upload.picker.chooseFiles') }}
        </div>
        <span
          class="kawaru-text-112 min-w-0 flex-1 opacity-80 pointer-events-auto"
          :class="{ 'opacity-50': !selected }"
          :title="selected?.files"
          >{{
            selected?.files ??
            (pendingResume
              ? $t('upload.picker.chooseSamePair')
              : $t('upload.picker.noFileChosen'))
          }}</span
        >
      </div>
    </div>
    <div class="mt-1 kawaru-text-112 break-words">
      <span v-if="!selected" class="text-base-content/60">{{ $t('upload.picker.noPair') }}</span>
      <!-- 续传时能不能接着传由上方横幅说明，这里只报选了什么，不说 Ready -->
      <span v-else-if="pendingResume" class="text-base-content/70">{{
        $t('upload.picker.selected', selected.summary)
      }}</span>
      <span v-else class="text-success">{{ $t('upload.picker.ready', selected.summary) }}</span>
    </div>
    <div
      v-if="error"
      class="border border-error/30 bg-error/5 text-error rounded-lg px-4 py-3 mt-3 kawaru-text-100 break-all"
    >
      {{ error }}
    </div>
  </label>
</template>

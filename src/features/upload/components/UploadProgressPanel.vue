<script setup lang="ts">
import { computed } from 'vue'
import { formatBytes } from '@/shared/utils/format'
import { t } from '@/i18n'
import { ETA_CALCULATING, type UploadProgress } from '../utils/imzmlHelper'

const props = defineProps<{
  progress: UploadProgress
  /** 已发出中止，只用来防连点。中止后的说明由选文件界面显示 */
  aborting: boolean
}>()

defineEmits<{ (e: 'abort'): void }>()

const bottleneckLabel = computed(() => {
  if (props.progress.bottleneck === 'upload') return t('upload.progress.uploadBound')
  if (props.progress.bottleneck === 'compress') return t('upload.progress.compressBound')
  return ''
})

const etaText = computed(() => {
  const { etaStr } = props.progress
  return etaStr === ETA_CALCULATING ? t('upload.progress.calculating') : etaStr
})

const transferred = computed(() => {
  const { doneSourceBytes = 0, totalSourceBytes } = props.progress
  if (!totalSourceBytes) return ''
  return `${formatBytes(doneSourceBytes)} / ${formatBytes(totalSourceBytes)}`
})

/** 两个速率都可能没有样本（续传时 imzML 段整段跳过），全没有时只报「已完成」 */
const milestoneSpeeds = computed(() => {
  const { compressSpeedStr, uploadSpeedStr } = props.progress.imzmlMilestone ?? {}
  return [
    compressSpeedStr && t('upload.progress.compressedAt', { speed: compressSpeedStr }),
    uploadSpeedStr && t('upload.progress.uploadedAt', { speed: uploadSpeedStr }),
  ]
    .filter(Boolean)
    .join(t('upload.progress.separator'))
})
</script>

<template>
  <div class="flex flex-col items-center gap-4 py-8">
    <div class="w-full">
      <div class="flex justify-between kawaru-text-112 mb-2 font-medium">
        <span class="text-base-content/80">{{ progress.message }}</span>
        <span class="text-primary">{{ progress.percent }}%</span>
      </div>
      <progress
        class="progress progress-primary w-full h-3"
        :value="progress.percent"
        max="100"
      ></progress>
      <div
        v-if="progress.speedStr || etaText"
        class="flex justify-between items-center w-full mt-2 kawaru-text-100 text-base-content/60 bg-base-200/50 py-1.5 px-3 rounded"
      >
        <div v-if="progress.speedStr" class="flex items-center">⚡ {{ progress.speedStr }}</div>
        <div v-if="etaText" class="flex items-center">
          ⏱️ {{ $t('upload.progress.eta', { eta: etaText }) }}
        </div>
      </div>

      <!-- 压缩和上传各自的速度，再标出谁更慢，用户才知道慢在本机还是网络 -->
      <div
        v-if="progress.compressSpeedStr || progress.uploadSpeedStr"
        class="flex flex-wrap items-center gap-x-4 gap-y-1 w-full mt-1.5 px-3 kawaru-text-87 text-base-content/50"
      >
        <span v-if="progress.compressSpeedStr">{{
          $t('upload.progress.compress', { speed: progress.compressSpeedStr })
        }}</span>
        <span v-if="progress.uploadSpeedStr">{{
          $t('upload.progress.upload', { speed: progress.uploadSpeedStr })
        }}</span>
        <span v-if="bottleneckLabel" class="text-base-content/40">({{ bottleneckLabel }})</span>
        <span v-if="transferred" class="ml-auto">{{ transferred }}</span>
      </div>

      <!-- imzML 段传完后一直显示：ibd 段可能要几十分钟，让用户知道前半程已经传好。
           这里的上传速率按压缩后的字节算，和上面那行不是一个口径 -->
      <div
        v-if="progress.imzmlMilestone"
        class="mt-2 w-full rounded border border-success/40 bg-success/10 px-3 py-2 kawaru-text-87 text-success"
      >
        <p class="font-medium">{{ $t('upload.progress.milestone') }}</p>
        <p v-if="milestoneSpeeds" class="mt-0.5 opacity-75">{{ milestoneSpeeds }}</p>
      </div>

      <!-- 重试期间进度条会停住几分钟，要说明不是卡死 -->
      <div
        v-if="progress.retry && !aborting"
        class="mt-2 w-full rounded border border-warning/40 bg-warning/10 px-3 py-2 kawaru-text-87 text-warning"
      >
        <p class="font-medium">
          {{
            $t('upload.progress.retry', {
              part: progress.retry.partNo,
              attempt: progress.retry.attempt,
              max: progress.retry.maxAttempts,
              seconds: Math.round(progress.retry.nextRetryInMs / 1000),
            })
          }}
        </p>
        <p class="mt-0.5 break-all opacity-75">{{ progress.retry.reason }}</p>
      </div>
    </div>

    <div class="w-full flex justify-end mt-4">
      <button
        class="btn btn-outline btn-error btn-sm kawaru-text-75"
        :disabled="aborting"
        @click="$emit('abort')"
      >
        {{ aborting ? $t('upload.progress.aborting') : $t('upload.progress.abort') }}
      </button>
    </div>
  </div>
</template>

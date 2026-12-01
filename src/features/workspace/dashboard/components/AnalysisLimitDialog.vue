<template>
  <ConfirmDialog
    :open="reminderOpen"
    :title="$t('workspace.dashboard.analysisLimitTitle')"
    :message="$t('workspace.dashboard.analysisLimitMessage', { limit })"
    :confirm-label="$t('workspace.dashboard.analysisLimitContinue')"
    @confirm="proceed"
    @cancel="dismissReminder"
  />
</template>

<script setup lang="ts">
// 全局挂载在 App.vue：导航栏链接、工作台按钮、直接输入 URL 都可能触发数量提醒，
// 弹窗不能只属于工作台页面。
import { useRouter } from 'vue-router'
import ConfirmDialog from '@/shared/components/ConfirmDialog.vue'
import { useAnalysisQuota } from '@/features/workspace/dashboard/composables/useAnalysisQuota'

const router = useRouter()
const { limit, reminderOpen, acceptReminder, dismissReminder } = useAnalysisQuota()

function proceed() {
  // 关掉提醒并留下一次性放行标记，再重新发起刚才被提醒打断的那次导航
  const target = acceptReminder()
  if (target) void router.push(target)
}
</script>

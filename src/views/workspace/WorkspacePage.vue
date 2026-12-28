<template>
  <div
    class="container mx-auto px-3 sm:px-6 lg:px-8 py-4 sm:py-6 pb-24 box-border overflow-x-hidden kawaru-text-100"
  >
    <!-- Header: Title + actions -->
    <div class="flex flex-col sm:flex-row items-start justify-between mb-6 gap-4">
      <div>
        <h1 class="kawaru-text-page-title leading-[1.15] font-semibold">
          {{ $t('workspace.dashboard.title') }}
        </h1>
        <p class="kawaru-text-100 text-base-content/60 mt-1">
          {{ $t('workspace.dashboard.subtitle') }}
        </p>
      </div>
      <div class="flex flex-col sm:flex-row items-center gap-3 flex-shrink-0 w-full sm:w-auto">
        <router-link
          to="/mydatasets"
          class="btn btn-ghost btn-md sm:btn-lg w-full sm:w-auto kawaru-text-87"
          >{{ $t('workspace.dashboard.goToMyDatasets') }}</router-link
        >
        <button
          type="button"
          class="btn btn-primary btn-md sm:btn-lg w-full sm:w-auto kawaru-text-87"
          :disabled="checking"
          @click="router.push({ name: 'NewAnalysis' })"
        >
          <span v-if="checking" class="loading loading-spinner loading-sm"></span>
          {{ $t('workspace.dashboard.newTask') }}
        </button>
      </div>
    </div>

    <!-- Summary: moved to top, horizontal cards -->
    <div class="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-8">
      <SummaryCard
        :title="$t('common.status.running')"
        :count="summary.running"
        :subtitle="$t('workspace.dashboard.runningHint')"
        variant="info"
      />
      <SummaryCard
        :title="$t('common.status.completed')"
        :count="summary.completed"
        :subtitle="$t('workspace.dashboard.completedHint')"
        variant="success"
      />
      <SummaryCard
        :title="$t('common.status.failed')"
        :count="summary.failed"
        :subtitle="$t('workspace.dashboard.failedHint')"
        variant="error"
      />
    </div>

    <!-- Main content -->
    <section class="bg-base-100 rounded-lg border border-base-200 shadow-sm p-3 sm:p-4 lg:p-6">
      <div
        class="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 mb-3 sm:mb-4"
      >
        <h2 class="kawaru-text-125 sm:kawaru-text-150 font-medium">
          {{ $t('workspace.dashboard.recentResults') }}
        </h2>
        <!-- 搜索：只按源文件名模糊匹配（服务端 RunFilter.filename），与数据集页一致。
             回车或点 Search 提交；清空输入框立即取消筛选。 -->
        <div class="flex items-center gap-2 w-full sm:w-auto">
          <SearchInput
            v-model="searchQuery"
            :placeholder="$t('common.input.searchDatasets')"
            class="flex-1 sm:w-72 sm:flex-none"
            @update:model-value="!$event && applySearch('')"
            @search="applySearch(searchQuery)"
          />
          <button
            class="btn btn-primary shrink-0 kawaru-text-100"
            @click="applySearch(searchQuery)"
          >
            {{ $t('common.action.search') }}
          </button>
        </div>
      </div>
      <LoadErrorAlert
        v-if="error"
        class="mb-4"
        :target="$t('workspace.dashboard.recentResults')"
        :message="error"
        @retry="fetchPage()"
      />
      <WorkspaceTable
        v-if="!error || recentResults.length"
        :rows="recentResults"
        :loading="loading"
        @delete="deleteConfirm.open"
        @view-error="errorMessage = $event"
      />
    </section>

    <PaginationFooter :meta="meta" :size="size" @go-to-page="goToPage" @change-size="changeSize" />

    <ConfirmDialog
      :open="deleteConfirm.isOpen"
      :title="$t('workspace.dashboard.deleteTitle')"
      :message="$t('workspace.dashboard.deleteMessage')"
      :confirm-label="$t('common.action.delete')"
      danger
      @confirm="deleteConfirm.confirm"
      @cancel="deleteConfirm.cancel"
    />

    <!-- 失败任务的错误详情 -->
    <ConfirmDialog
      :open="!!errorMessage"
      :title="$t('workspace.dashboard.failedTitle')"
      hide-confirm
      @cancel="errorMessage = ''"
    >
      <p class="font-medium">{{ $t('workspace.dashboard.errorDetails') }}</p>
      <p class="mt-2 kawaru-text-87 text-base-content/70 whitespace-pre-wrap break-all">
        {{ errorMessage }}
      </p>
    </ConfirmDialog>
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { useRouter } from 'vue-router'
import SummaryCard from '@/features/workspace/dashboard/components/SummaryCard.vue'
import WorkspaceTable from '@/features/workspace/dashboard/components/WorkspaceTable.vue'
import ConfirmDialog from '@/shared/components/ConfirmDialog.vue'
import LoadErrorAlert from '@/shared/components/LoadErrorAlert.vue'
import PaginationFooter from '@/shared/components/PaginationFooter.vue'
import SearchInput from '@/shared/components/SearchInput.vue'
import { useWorkspaceDashboard } from '@/features/workspace/dashboard/composables/useWorkspaceDashboard'
import { useAnalysisQuota } from '@/features/workspace/dashboard/composables/useAnalysisQuota'
import { useConfirmDelete } from '@/shared/composables/useConfirmDelete'

const router = useRouter()

const {
  recentResults,
  summary,
  loading,
  error,
  size,
  meta,
  fetchPage,
  goToPage,
  changeSize,
  deleteResult,
  applySearch,
} = useWorkspaceDashboard()

const searchQuery = ref('')

const deleteConfirm = useConfirmDelete({ onDelete: deleteResult })

/** 要查看详情的失败任务的错误信息，空串表示没打开 */
const errorMessage = ref('')

// 新建分析前的数量检查在 /workspace/new 的路由守卫里，这里只反映检查中的状态
const { checking } = useAnalysisQuota()
</script>

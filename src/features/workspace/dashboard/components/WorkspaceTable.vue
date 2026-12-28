<script setup lang="ts">
import { useRouter } from 'vue-router'
import { t } from '@/i18n'
import FileName from '@/shared/components/FileName.vue'
import StatusBadge from '@/shared/components/StatusBadge.vue'
import { parseUtcDate } from '@/shared/utils/date'
import type { VizWorkbenchState } from '@/shared/utils/processRun'
import type { TaskRow } from '../composables/useWorkspaceDashboard'
import MethodBadges from './MethodBadges.vue'

/** 处理任务列表：宽屏是表格，窄屏放不下 8 列，改用卡片 */
defineProps<{ rows: TaskRow[]; loading: boolean }>()

const emit = defineEmits<{
  (e: 'delete', id: string): void
  (e: 'view-error', errorMessage: string): void
}>()

const router = useRouter()

/** 运行超过 3 小时的任务多半已经卡死，允许删除 */
const STALE_AFTER_MS = 3 * 60 * 60 * 1000

function canDelete(row: TaskRow): boolean {
  if (row.status !== 'processing') return ['completed', 'failed'].includes(row.status)
  const created = parseUtcDate(row.createdAt)
  return !!created && Date.now() - created.getTime() > STALE_AFTER_MS
}

function openRow(row: TaskRow) {
  if (row.status === 'failed') {
    emit('view-error', row.errorMessage || t('common.state.unknownError'))
    return
  }
  const state: VizWorkbenchState = {
    runPublicId: row.publicId,
    datasetName: row.dataset,
    filePublicId: row.filePublicId,
    methods: row.methods,
    status: row.status,
  }
  router.push({ name: 'VizWorkbench', state })
}
</script>

<template>
  <div class="card bg-base-100 shadow-sm border border-base-300 p-0 rounded-none">
    <div v-if="!rows.length" class="text-center py-8">
      <template v-if="loading">
        <span class="loading loading-spinner loading-md text-primary"></span>
        <span class="text-base-content/50 kawaru-text-100 ml-2">{{ $t('common.state.loading') }}</span>
      </template>
      <span v-else class="text-base-content/40 kawaru-text-100">{{ $t('common.state.empty') }}</span>
    </div>

    <template v-else>
      <div class="hidden lg:block w-full overflow-x-auto">
        <table class="table w-full table-fixed min-w-[900px]">
          <!-- 1280 以下多分一些给任务号和状态，免得被截断 -->
          <colgroup>
            <col class="w-[15%] xl:w-[12%]" />
            <col class="w-[18%] xl:w-[20%]" />
            <col class="w-[21%] xl:w-[22%]" />
            <col class="w-[10.5%] xl:w-[11%]" />
            <col class="w-[10.5%] xl:w-[11%]" />
            <col class="w-[13%] xl:w-[12%]" />
            <col class="w-[5.5%] xl:w-[6%]" />
            <col class="w-[6.5%] xl:w-[6%]" />
          </colgroup>
          <thead>
            <tr class="kawaru-text-87 text-base-content/70">
              <th class="text-center py-3 px-2">{{ $t('workspace.table.process') }}</th>
              <th class="text-center py-3 px-2">{{ $t('common.field.dataset') }}</th>
              <th class="text-center py-3 px-2">{{ $t('workspace.table.methods') }}</th>
              <th class="text-center py-3 px-2">{{ $t('common.field.created') }}</th>
              <th class="text-center py-3 px-2">{{ $t('workspace.table.finished') }}</th>
              <th class="text-center py-3 px-2">{{ $t('common.field.status') }}</th>
              <th class="text-center py-3 px-1">{{ $t('common.action.view') }}</th>
              <th class="text-center py-3 px-1">{{ $t('common.action.delete') }}</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="r in rows"
              :key="r.publicId"
              class="hover:bg-base-300 transition-colors kawaru-text-87 text-center"
            >
              <td class="font-medium truncate py-3 px-2" :title="r.publicId">
                {{ r.name }}
              </td>
              <td class="py-3 px-2" :title="r.dataset">
                <div class="line-clamp-2 wrap-anywhere text-balance">
                  <FileName :name="r.dataset" />
                </div>
              </td>
              <td class="py-3 px-2"><MethodBadges :methods="r.methods" class="justify-center" /></td>
              <td class="py-3 px-2 kawaru-text-75 text-base-content/60">
                <div>{{ r.createdDate }}</div>
                <div>{{ r.createdTime }}</div>
              </td>
              <td class="py-3 px-2 kawaru-text-75 text-base-content/60">
                <div>{{ r.finishedDate }}</div>
                <div>{{ r.finishedTime }}</div>
              </td>
              <td class="py-3 px-2"><StatusBadge :status="r.status" class="kawaru-text-87" /></td>
              <td class="py-3 px-1">
                <button
                  v-if="r.status !== 'processing'"
                  class="btn btn-ghost btn-sm btn-circle hover:bg-base-200"
                  :aria-label="$t('common.action.view')"
                  @click="openRow(r)"
                >
                  <SvgIcon type="chevron_right" class="size-5 text-base-content/60" />
                </button>
                <span v-else class="text-base-content/30">—</span>
              </td>
              <td class="py-3 px-1">
                <button
                  v-if="canDelete(r)"
                  class="btn btn-ghost btn-sm btn-circle hover:bg-error/10 hover:text-error"
                  :aria-label="$t('common.action.delete')"
                  @click="emit('delete', r.publicId)"
                >
                  <SvgIcon type="trash" class="size-5 text-base-content/50" />
                </button>
                <span v-else class="text-base-content/30">—</span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <div class="lg:hidden flex flex-col divide-y divide-base-200">
        <div v-for="r in rows" :key="r.publicId" class="p-4 flex flex-col gap-2">
          <div class="flex items-center justify-between gap-2">
            <h3 class="font-semibold kawaru-text-100 truncate flex-1 min-w-0" :title="r.publicId">
              {{ r.name }}
            </h3>
            <StatusBadge :status="r.status" class="flex-shrink-0 kawaru-text-100" />
          </div>

          <dl
            class="grid grid-cols-[4rem_minmax(0,1fr)] gap-x-2 gap-y-1 pl-0.5 kawaru-text-87 text-base-content/70 [&>dt]:text-base-content/40"
          >
            <dt>{{ $t('common.field.dataset') }}</dt>
            <dd class="wrap-anywhere"><FileName :name="r.dataset" /></dd>
            <dt>{{ $t('workspace.table.methods') }}</dt>
            <dd><MethodBadges :methods="r.methods" /></dd>
            <dt>{{ $t('common.field.created') }}</dt>
            <dd>{{ r.createdDate }} {{ r.createdTime }}</dd>
            <template v-if="r.finishedDate">
              <dt>{{ $t('workspace.table.finished') }}</dt>
              <dd>{{ r.finishedDate }} {{ r.finishedTime }}</dd>
            </template>
          </dl>

          <div class="flex items-center justify-end gap-2 pt-1">
            <button
              v-if="r.status !== 'processing'"
              class="btn btn-ghost btn-sm kawaru-text-75"
              @click="openRow(r)"
            >
              <SvgIcon type="chevron_right" class="size-4" />
              {{ $t('common.action.view') }}
            </button>
            <button
              v-if="canDelete(r)"
              class="btn btn-ghost btn-sm text-error/70 hover:text-error hover:bg-error/10 kawaru-text-75"
              @click="emit('delete', r.publicId)"
            >
              <SvgIcon type="trash" class="size-4" />
              {{ $t('common.action.delete') }}
            </button>
          </div>
        </div>
      </div>
    </template>
  </div>
</template>

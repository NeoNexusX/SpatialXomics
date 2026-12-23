<template>
  <div class="min-h-screen bg-base-200">
    <div class="max-w-[1680px] mx-auto p-4 md:p-8 kawaru-text-100">
      <CollectionSkeleton v-if="loading" />

      <CollectionLoadError
        v-else-if="error"
        :not-found="notFound"
        :message="error"
        back-to="/collections"
        :back-label="$t('collections.overview.backToCollections')"
        @retry="fetch"
      />

      <template v-else-if="detail">
        <CollectionHeader :name="headerName" :title="headerTitle">
          <div v-if="canEdit" class="flex items-center gap-2 shrink-0">
            <!-- 编辑态：原地修改，头部换成保存/取消（Delete/Share 期间隐藏，避免误触） -->
            <template v-if="editing">
              <button
                class="btn btn-outline border-base-300 kawaru-text-95"
                :disabled="saving"
                @click="cancel"
              >
                {{ $t('common.action.cancel') }}
              </button>
              <button
                class="btn btn-primary kawaru-text-95"
                :disabled="saving || !isDirty || !draft?.name?.trim()"
                @click="save"
              >
                <span v-if="saving" class="loading loading-spinner loading-sm"></span>
                {{ $t('common.action.saveChanges') }}
              </button>
            </template>
            <template v-else>
              <button
                class="btn btn-outline border-base-300 kawaru-text-95"
                @click="copyLink(collectionShareUrl(detail.publicId))"
              >
                <SvgIcon type="share" class="w-[1em] h-[1em]" />
                {{ $t('common.action.share') }}
              </button>
              <button class="btn btn-outline border-base-300 kawaru-text-95" @click="start">
                <SvgIcon type="pencil" class="w-[1em] h-[1em]" />
                {{ $t('common.action.edit') }}
              </button>
              <button
                class="btn btn-outline border-base-300 text-error kawaru-text-95"
                @click="deleteConfirm.open(detail.publicId)"
              >
                <SvgIcon type="trash" class="w-[1em] h-[1em]" />
                {{ $t('common.action.delete') }}
              </button>
            </template>
          </div>
        </CollectionHeader>

        <!-- 表单校验失败（Name 必填/超长等）：留在原地编辑，不弹窗 -->
        <p v-if="editing && validationError" class="text-error kawaru-text-87 -mt-3 mb-4">
          {{ validationError }}
        </p>

        <CollectionStatsBar :detail="detail" />

        <!-- 成员列表（管理态 = canEdit；调序控件再叠加编辑态 editing）：置顶，先看成员再看学术元数据 -->
        <CollectionMemberList
          :members="members"
          :manage-mode="canEdit"
          :edit-mode="editing"
          :adding="adding"
          :removing="removing"
          :reordering="reordering"
          @add="openAddMembers"
          @remove="memberOps.remove"
          @reorder="memberOps.reorder"
          @download="handleDownloadRaw"
        />

        <!-- 学术元数据：编辑态整卡换成表单（同一张字段表），卡片外壳不变 -->
        <CollectionMetadataPanel
          class="mt-6"
          :metadata="detail.metadata"
          :draft="editing ? draft : null"
        />
      </template>
    </div>

    <!-- 添加成员弹窗：选择器复用 Picker（排除已在集合中的成员）。
         弹窗在 kawaru-text-100 容器之外，需自行挂 kawaru-text-100 继承流体字号基准 -->
    <dialog class="modal" :class="{ 'modal-open': addOpen }">
      <div class="modal-box max-w-2xl kawaru-text-100">
        <!-- 已达成员上限：选择器照常可浏览，但任何追加都会被拦下并提示 -->
        <p
          v-if="members.length >= COLLECTION_MEMBER_LIMIT"
          class="text-error kawaru-text-87 mb-3"
        >
          {{ $t('collections.overview.memberLimitHint', { max: COLLECTION_MEMBER_LIMIT }) }}
        </p>
        <CollectionDatasetPicker
          :picker="picker"
          :title="$t('collections.overview.addMembers')"
          :exclude-public-ids="memberPublicIds"
        />
        <div class="modal-action">
          <button class="btn kawaru-text-100" :disabled="adding" @click="closeAddMembers">
            {{ $t('common.action.cancel') }}
          </button>
          <button
            class="btn btn-primary kawaru-text-100"
            :disabled="!picked.length || adding"
            @click="confirmAddMembers"
          >
            <span v-if="adding" class="loading loading-spinner loading-sm"></span>
            {{ $t('collections.overview.addButton', picked.length) }}
          </button>
        </div>
      </div>
      <form method="dialog" class="modal-backdrop" @click="closeAddMembers">
        <button>{{ $t('common.action.close') }}</button>
      </form>
    </dialog>

    <!-- 增删成员后：样本 / 采集字段因此受影响时，先列出变化让用户确认，再按成员更新 -->
    <SummaryFieldsDialog
      :changes="summaryChanges"
      :updating="updatingSummary"
      @confirm="confirmSummaryUpdate"
      @cancel="cancelSummaryUpdate"
    />

    <!-- 删除集合确认 -->
    <ConfirmDialog
      :open="deleteConfirm.isOpen"
      :title="$t('collections.view.deleteTitle')"
      :message="$t('collections.view.deleteMessage')"
      :confirm-label="$t('common.action.delete')"
      danger
      @confirm="deleteConfirm.confirm"
      @cancel="deleteConfirm.cancel"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import CollectionDatasetPicker from '@/features/collections/components/CollectionDatasetPicker.vue'
import CollectionHeader from '@/features/collections/components/CollectionHeader.vue'
import CollectionLoadError from '@/features/collections/components/CollectionLoadError.vue'
import CollectionMemberList from '@/features/collections/components/CollectionMemberList.vue'
import CollectionMetadataPanel from '@/features/collections/components/CollectionMetadataPanel.vue'
import CollectionSkeleton from '@/features/collections/components/CollectionSkeleton.vue'
import CollectionStatsBar from '@/features/collections/components/CollectionStatsBar.vue'
import SummaryFieldsDialog from '@/features/collections/components/SummaryFieldsDialog.vue'
import ConfirmDialog from '@/shared/components/ConfirmDialog.vue'
import { useConfirmDelete } from '@/shared/composables/useConfirmDelete'
import { useCopyToClipboard } from '@/shared/composables/useCopyToClipboard'
import { useDownloadProgress } from '@/features/datasets/composables/useDownloadProgress'
import { deleteCollection } from '@/features/collections/api/collectionApi'
import { useCollectionDatasetPicker } from '@/features/collections/composables/useCollectionDatasetPicker'
import { useCollectionDetail } from '@/features/collections/composables/useCollectionDetail'
import { useCollectionEdit } from '@/features/collections/composables/useCollectionEdit'
import { useCollectionMembers } from '@/features/collections/composables/useCollectionMembers'
import { COLLECTION_MEMBER_LIMIT } from '@/features/collections/constants/collectionLimits'
import { collectionShareUrl } from '@/features/collections/utils/shareUrl'

const router = useRouter()
const { copyLink } = useCopyToClipboard()
const { handleDownloadRaw } = useDownloadProgress()

// detail 是唯一数据源，编辑和成员的写操作成功后都把响应写回它
const { detail, loading, error, notFound, canEdit, fetch } = useCollectionDetail()

const memberOps = useCollectionMembers({ detail, refresh: fetch })
const { members, adding, removing, reordering, add } = memberOps
const { summaryChanges, updatingSummary, confirmSummaryUpdate, cancelSummaryUpdate } = memberOps

const memberPublicIds = computed(() => members.value.map((m) => m.publicId))

// ---- 编辑元信息：页内原地编辑（Edit → 字段变输入框 → Save/Cancel）----
const { editing, draft, saving, validationError, isDirty, start, cancel, save } =
  useCollectionEdit(detail)

/** 编辑态下头部跟着草稿实时变，用户能直接看到改后的样子（空 name 回落到原值） */
const headerName = computed(() => draft.value?.name || detail.value?.name || '')
const headerTitle = computed(() => (draft.value ?? detail.value)?.title)

const deleteConfirm = useConfirmDelete({
  onDelete: async (publicId) => {
    await deleteCollection(publicId)
    router.push('/collections')
  },
})

// ---- 添加成员弹窗：已有成员占掉一部分名额 ----
const addOpen = ref(false)
const picker = useCollectionDatasetPicker(() => COLLECTION_MEMBER_LIMIT - members.value.length)
const picked = picker.selected

function openAddMembers() {
  addOpen.value = true
  picker.clearSelection()
  picker.fetchPage()
}

function closeAddMembers() {
  if (adding.value) return
  addOpen.value = false
}

async function confirmAddMembers() {
  // 失败（409 等）时弹窗和选择都保留，可以直接重试
  if (await add(picked.value.map((f) => f.publicId))) addOpen.value = false
}
</script>

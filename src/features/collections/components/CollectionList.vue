<script setup lang="ts">
import CollectionCard from '@/features/collections/components/CollectionCard.vue'
import LoadErrorAlert from '@/shared/components/LoadErrorAlert.vue'
import PaginationFooter from '@/shared/components/PaginationFooter.vue'
import StateCard from '@/shared/components/StateCard.vue'
import type { PageMeta } from '@/shared/api/response'
import type { CollectionSummary } from '@/features/collections/types/collection'

defineProps<{
  collections: CollectionSummary[]
  loading: boolean
  error: string
  meta: PageMeta
  size: number
  /** 已应用的搜索词 */
  searchApplied: string
  /** 有搜索或筛选条件生效：空列表要说「没有符合条件的」，而不是「还没有集合」 */
  filtered: boolean
  /** 逐卡片判定 Delete 显隐（所有者或管理员；列表含他人集合） */
  canEdit: (collection: CollectionSummary) => boolean
  /** 逐卡片判定归属徽标（严格归属，不含管理员） */
  isMine: (collection: CollectionSummary) => boolean
  /** 集合 public_id → 成员 imagePath（列表接口不带 members，由 useCollectionCovers 补） */
  memberImagePaths: Record<string, (string | null)[]>
  /** 集合 public_id → 封面是否仍在拉取（补齐期间卡片封面显示骨架） */
  coverLoading: Record<string, boolean>
}>()

defineEmits<{
  (e: 'view', publicId: string): void
  (e: 'delete', publicId: string): void
  (e: 'create'): void
  (e: 'clear-search'): void
  (e: 'retry'): void
  (e: 'change-size', size: number): void
  (e: 'go-to-page', page: number): void
}>()
</script>

<template>
  <div>
    <!-- Loading：与数据集列表同构的脉冲骨架（每行两个） -->
    <div v-if="loading" class="flex flex-col gap-6">
      <div v-for="i in 3" :key="i" class="skeleton w-full h-56 rounded-xl"></div>
    </div>

    <LoadErrorAlert
      v-else-if="error"
      :target="$t('collections.list.target')"
      :message="error"
      @retry="$emit('retry')"
    />

    <StateCard
      v-else-if="!collections.length && !filtered"
      icon="circle_stack"
      :title="$t('collections.list.emptyTitle')"
      :description="$t('collections.list.emptyDesc')"
    >
      <button class="btn btn-primary kawaru-text-95" @click="$emit('create')">
        <SvgIcon type="plus" />
        {{ $t('collections.list.create') }}
      </button>
    </StateCard>

    <StateCard
      v-else-if="!collections.length"
      icon="search"
      :title="$t('collections.list.noResultsTitle')"
      :description="
        searchApplied
          ? $t('collections.list.noResultsDesc', { query: searchApplied })
          : $t('collections.list.noFilterMatchDesc')
      "
    >
      <button
        v-if="searchApplied"
        class="btn btn-outline border-base-300 hover:bg-base-300 kawaru-text-95"
        @click="$emit('clear-search')"
      >
        {{ $t('collections.list.clearSearch') }}
      </button>
    </StateCard>

    <!-- 集合列表：整行一张卡（单列）——卡片内容多（封面轮播 + 元数据 + Access），
         两列会把每栏挤窄，反而看不清 -->
    <div v-else class="flex flex-col gap-5">
      <CollectionCard
        v-for="collection in collections"
        :key="collection.publicId"
        :collection="collection"
        :can-edit="canEdit(collection)"
        :is-mine="isMine(collection)"
        :image-paths="memberImagePaths[collection.publicId]"
        :cover-loading="coverLoading[collection.publicId]"
        @view="$emit('view', $event)"
        @delete="$emit('delete', $event)"
      />
    </div>

    <PaginationFooter
      v-if="collections.length"
      :meta="meta"
      :size="size"
      @go-to-page="$emit('go-to-page', $event)"
      @change-size="$emit('change-size', $event)"
    />
  </div>
</template>

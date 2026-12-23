<template>
  <!-- 集合的公开分享页：和 CollectionOverviewView 同样的内容，只读 -->
  <div class="min-h-screen bg-base-200">
    <div class="max-w-[1680px] mx-auto p-4 md:p-8 kawaru-text-100">
      <CollectionSkeleton v-if="loading" />

      <CollectionLoadError
        v-else-if="error"
        :not-found="notFound"
        :message="error"
        back-to="/"
        :back-label="$t('collections.public.backHome')"
        @retry="fetch"
      />

      <template v-else-if="detail">
        <CollectionHeader :name="detail.name" :title="detail.title" />
        <CollectionStatsBar :detail="detail" />
        <CollectionMemberList :members="detail.members" @download="handleDownloadRaw" />
        <CollectionMetadataPanel class="mt-6" :metadata="detail.metadata" />
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import CollectionHeader from '@/features/collections/components/CollectionHeader.vue'
import CollectionLoadError from '@/features/collections/components/CollectionLoadError.vue'
import CollectionMemberList from '@/features/collections/components/CollectionMemberList.vue'
import CollectionMetadataPanel from '@/features/collections/components/CollectionMetadataPanel.vue'
import CollectionSkeleton from '@/features/collections/components/CollectionSkeleton.vue'
import CollectionStatsBar from '@/features/collections/components/CollectionStatsBar.vue'
import { useCollectionDetail } from '@/features/collections/composables/useCollectionDetail'
import { useDownloadProgress } from '@/features/datasets/composables/useDownloadProgress'

const { detail, loading, error, notFound, fetch } = useCollectionDetail()
const { handleDownloadRaw } = useDownloadProgress()
</script>

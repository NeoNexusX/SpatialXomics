<script setup lang="ts">
import StateCard from '@/shared/components/StateCard.vue'

/** 集合详情打不开：找不到时只能返回，其他失败可以重试 */
defineProps<{ notFound: boolean; message: string; backTo: string; backLabel: string }>()
defineEmits<{ (e: 'retry'): void }>()
</script>

<template>
  <!-- 后端对非公开的集合也返回 404，不暴露它是否存在 -->
  <StateCard
    icon="circle_stack"
    :title="
      notFound
        ? $t('collections.overview.notFound')
        : $t('common.feedback.loadFailed', { target: $t('collections.overview.target') })
    "
    :description="notFound ? $t('collections.public.notFoundDesc') : message"
  >
    <button v-if="!notFound" class="btn btn-outline kawaru-text-100" @click="$emit('retry')">
      {{ $t('common.action.retry') }}
    </button>
    <router-link :to="backTo" class="btn btn-primary kawaru-text-100">{{ backLabel }}</router-link>
  </StateCard>
</template>

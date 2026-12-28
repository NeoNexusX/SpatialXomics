<template>
  <!-- 不换行：中文按钮可以在任意字间断开，最小宽度会被算小，两组按钮互相压住 -->
  <div class="flex flex-col sm:flex-row items-center w-full sm:w-auto whitespace-nowrap">
    <div
      v-if="totalPages > 0"
      class="flex flex-wrap items-center justify-center gap-2 sm:gap-3 w-full sm:w-auto"
    >
      <div class="join">
        <button
          class="join-item btn hover:bg-secondary/80 bg-base-100 border-base-content/20 h-[2em] min-h-[2em] px-[1em] kawaru-text-100 text-base-content/70"
          :class="{ 'pointer-events-none opacity-50': currentPage === 1 }"
          @click="$emit('go-to-page', currentPage - 1)"
        >
          {{ $t('common.action.prev') }}
        </button>
        <!-- 窄屏放不下整排页码，只留当前页 -->
        <template v-for="(p, idx) in pages" :key="`pg-${idx}`">
          <button
            v-if="p !== '...'"
            class="join-item btn h-[2em] min-h-[2em] font-medium kawaru-text-100 bg-base-100 tabular-nums border-base-content/20"
            :class="
              currentPage === p
                ? 'bg-primary text-primary-content border-primary z-10'
                : 'max-md:hidden hover:bg-primary/60 text-base-content/60'
            "
            @click="$emit('go-to-page', Number(p))"
          >
            {{ p }}
          </button>
          <span
            v-else
            class="max-md:hidden join-item btn btn-disabled h-[2em] min-h-[2em] kawaru-text-100"
            >...</span
          >
        </template>
        <button
          class="join-item btn hover:bg-secondary/80 bg-base-100 border-base-content/20 text-base-content/70 h-[2em] min-h-[2em] px-[1em] kawaru-text-100"
          :class="{ 'pointer-events-none opacity-50': currentPage === totalPages }"
          @click="$emit('go-to-page', currentPage + 1)"
        >
          {{ $t('common.action.next') }}
        </button>
      </div>

      <div class="join">
        <input
          v-model="jumpInput"
          type="number"
          min="1"
          :max="totalPages"
          class="join-item input bg-base-100 border-base-content/20 h-[2em] min-h-[2em] w-[4em] text-center kawaru-text-100 text-base-content"
          :placeholder="`${currentPage}`"
          @keydown.enter="handleJump"
        />
        <div class="join-item h-[2em] w-px bg-base-200/80"></div>
        <button
          class="join-item btn hover:bg-primary h-[2em] min-h-[2em] px-[1em] kawaru-text-100 text-base-content/70"
          @click="handleJump"
        >
          {{ $t('common.action.go') }}
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { buildPageList } from '@/shared/utils/pagination'

const props = defineProps<{ currentPage: number; totalPages: number }>()
const emit = defineEmits<{ (e: 'go-to-page', page: number): void }>()

const pages = computed(() => buildPageList(props.currentPage, props.totalPages))

const jumpInput = ref('')

function handleJump() {
  const page = parseInt(jumpInput.value)
  if (!isNaN(page) && page >= 1 && page <= props.totalPages) {
    emit('go-to-page', page)
  }
  jumpInput.value = ''
}
</script>

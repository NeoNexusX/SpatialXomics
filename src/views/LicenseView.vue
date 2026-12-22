<script setup lang="ts">
import { computed } from 'vue'
import { MarkdownDocument } from '@comark/vue'
import { getLicense } from '@/features/license/config/licenseContent'
import { useLocale } from '@/shared/composables/useLocale'

const { locale } = useLocale()
const license = computed(() => getLicense(locale.value))
</script>

<template>
  <div class="min-h-screen bg-base-200">
    <article
      class="license max-w-4xl mx-auto px-5 py-10 md:px-8 md:py-16 kawaru-text-100 text-base-content"
    >
      <header>
        <p class="kawaru-text-87 text-base-content/60">{{ license.effective }}</p>
        <h1 class="mt-4 kawaru-text-page-title leading-[1.15] font-bold text-balance">
          {{ license.title }}
        </h1>
        <p class="license__summary mt-5 kawaru-text-112 text-pretty text-base-content/65">
          {{ license.summary }}
        </p>
      </header>

      <!-- MarkdownDocument 的 setup 是异步的，要放在 Suspense 里才会渲染 -->
      <Suspense>
        <div>
          <MarkdownDocument
            :value="{ nodes: license.overview }"
            class="license__overview mt-10 kawaru-text-81 md:kawaru-text-87"
          />

          <section v-for="clause in license.clauses" :key="clause.no" class="mt-12">
            <h2 class="flex kawaru-text-150 font-semibold text-balance">
              <span class="license__no">{{ clause.no }}</span>
              {{ clause.title }}
            </h2>
            <MarkdownDocument
              :value="{ nodes: clause.nodes }"
              class="license__body prose mt-4 max-w-none text-pretty kawaru-text-100"
            />
          </section>
        </div>
      </Suspense>
    </article>
  </div>
</template>

<style scoped>
.license {
  /* 条款标题、列表和引文的文字共用的起始线，等于 prose 列表的 2em 缩进 */
  --indent: calc(var(--kawaru-fs) * 2);
  /* viridis 色标最暗的一端：这一页只用它表示「拒绝」 */
  --refuse: #440154;
}
[data-theme='dark'] .license {
  --refuse: #6b3a86;
}
/* 中文两端对齐，右边线才与表格齐平 */
.license:lang(zh) :is(.license__summary, .license__body) {
  text-align: justify;
}
/* 卡片外沿与正文左右对齐，留白都放在单元格里 */
.license__overview {
  --cell: 0.375rem;
  overflow: auto hidden;
  background: var(--color-base-100);
  border: 1px solid color-mix(in oklab, var(--color-base-content) 12%, transparent);
  border-radius: 0.75rem;
}
.license__overview :deep(table) {
  width: 100%;
  text-align: left;
}
.license__overview :deep(:is(th, td)) {
  padding: 0.8em var(--cell);
  vertical-align: top;
  text-wrap: pretty;
}
.license__overview :deep(:is(th, td):first-child) {
  padding-left: max(var(--cell), 0.625rem);
}
.license__overview :deep(th) {
  text-wrap: balance;
}
.license__overview :deep(tbody td) {
  border-top: 1px solid color-mix(in oklab, var(--color-base-content) 12%, transparent);
}
.license__overview :deep(tbody td:first-child) {
  color: color-mix(in oklab, var(--color-base-content) 65%, transparent);
}
.license__overview:lang(zh) :deep(td:first-child) {
  white-space: nowrap;
}
.license__overview :deep(tbody tr:last-child td) {
  color: white;
  background: var(--refuse);
  border-top: 0;
}
@media (min-width: 48rem) {
  .license__overview {
    --cell: 1rem;
  }
  .license__overview :deep(td:first-child) {
    white-space: nowrap;
  }
}
.license__no {
  flex: none;
  width: var(--indent);
  color: color-mix(in oklab, var(--color-base-content) 48%, transparent);
}
.license__body :deep(blockquote) {
  margin: 0 0 1.25em;
  padding: 0.1em 0 0.1em calc(var(--indent) - 4px);
  border-left: 4px solid var(--refuse);
  font-size: 1.125em;
  font-style: normal;
  font-weight: 600;
  quotes: none;
}
</style>

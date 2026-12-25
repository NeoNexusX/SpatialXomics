<script setup lang="ts">
/** 按名称查 PubChem 的弹窗：2D 结构、分子信息和各种标识符 */
import { computed, ref, watch } from 'vue'
import { useCopyToClipboard } from '@/shared/composables/useCopyToClipboard'
import { useLatestRequest } from '@/shared/composables/useLatestRequest'
import { searchPubChemByName } from '@/services/pubchem/api/pubchemApi'
import { PubChemNotFoundError, type PubChemCompound } from '@/services/pubchem/types/pubchem'
import { t } from '@/i18n'

/** 要查的化合物名称；空串表示关闭 */
const props = defineProps<{ query: string }>()

const emit = defineEmits<{
  (e: 'close'): void
}>()

const { copy } = useCopyToClipboard()
const request = useLatestRequest()
/** 正在显示的查询词，关闭动画期间保持不变 */
const shownQuery = ref('')
const loading = ref(false)
const error = ref('')
const result = ref<PubChemCompound | null>(null)
const imageError = ref(false)

async function lookup(name: string): Promise<PubChemCompound> {
  try {
    return await searchPubChemByName(name)
  } catch (e) {
    // 带括号补充的名称（如 "Glutathione (GSH)"）去掉括号再查一次
    const stripped = name.replace(/\s*\([^)]*\)/g, '').trim()
    if (!(e instanceof PubChemNotFoundError) || !stripped || stripped === name) throw e
    return searchPubChemByName(stripped)
  }
}

watch(
  () => props.query,
  async (query) => {
    const isCurrent = request.begin()
    if (!query) return
    shownQuery.value = query
    loading.value = true
    error.value = ''
    result.value = null
    imageError.value = false
    try {
      const compound = await lookup(query)
      if (isCurrent()) result.value = compound
    } catch (e) {
      if (!isCurrent()) return
      if (e instanceof PubChemNotFoundError) {
        error.value = t('vizworkbench.pubchem.notFound', { query })
      } else {
        console.error('[PubChem] lookup failed:', e)
        error.value = t('vizworkbench.pubchem.searchFailed')
      }
    } finally {
      if (isCurrent()) loading.value = false
    }
  },
  { immediate: true },
)

const summary = computed(() => {
  const compound = result.value
  if (!compound) return []
  const { title, molecularFormula, molecularWeight } = compound
  return [
    { label: t('common.field.name'), value: title, class: 'truncate font-semibold' },
    { label: t('vizworkbench.pubchem.formula'), value: molecularFormula, class: 'font-mono' },
    {
      label: t('vizworkbench.pubchem.weight'),
      value: molecularWeight ? molecularWeight.toFixed(2) : '',
      class: 'font-mono',
    },
    {
      label: t('vizworkbench.pubchem.query'),
      value: shownQuery.value,
      class: 'font-mono font-semibold',
    },
  ]
})

const identifiers = computed(() => {
  const compound = result.value
  if (!compound) return []
  return [
    { label: t('vizworkbench.pubchem.iupacName'), value: compound.iupacName },
    { label: 'SMILES', value: compound.smiles },
    { label: 'InChIKey', value: compound.inchiKey },
    { label: 'InChI', value: compound.inchi },
  ]
})
</script>

<template>
  <dialog class="modal" :class="{ 'modal-open': query }">
    <div class="modal-box max-w-2xl">
      <div class="flex items-start justify-between gap-2 mb-3">
        <h3 class="min-w-0 kawaru-text-95 font-bold flex items-center gap-2">
          <SvgIcon type="search" class="size-[1.25em] text-primary" />
          {{ $t('vizworkbench.pubchem.title') }}
        </h3>
        <button
          class="btn btn-ghost btn-sm btn-square"
          :aria-label="$t('common.action.close')"
          @click="emit('close')"
        >
          <SvgIcon type="close" class="size-5" />
        </button>
      </div>

      <div v-if="loading" class="py-12 flex flex-col items-center gap-3">
        <span class="loading loading-spinner loading-lg text-primary"></span>
        <p class="kawaru-text-81 text-base-content/60">
          {{ $t('vizworkbench.pubchem.searching') }}
        </p>
      </div>

      <div v-else-if="error" class="py-8 text-center">
        <SvgIcon type="warning" class="size-[2em] text-warning mx-auto mb-2" />
        <p class="kawaru-text-81 text-base-content/70">{{ error }}</p>
      </div>

      <div v-else-if="result" class="space-y-4">
        <!-- 手机端上下堆叠，避免固定宽的结构图挤爆信息列 -->
        <div class="flex flex-col sm:flex-row gap-5">
          <div
            class="w-full h-52 sm:shrink-0 sm:w-72 sm:h-72 rounded-lg border border-base-300 bg-white flex items-center justify-center overflow-hidden"
          >
            <img
              v-if="!imageError"
              :src="result.structureImageUrl"
              :alt="result.title"
              class="w-full h-full object-contain"
              @error="imageError = true"
            />
            <div v-else class="kawaru-text-95 text-neutral-400 text-center px-2">
              {{ $t('vizworkbench.pubchem.imageUnavailable') }}
            </div>
          </div>

          <div class="flex-1 min-w-0 space-y-3">
            <div class="flex items-center justify-between gap-2">
              <span class="badge badge-primary kawaru-text-75">CID {{ result.cid }}</span>
              <a
                :href="result.pubchemUrl"
                target="_blank"
                rel="noopener noreferrer"
                class="btn btn-ghost btn-sm gap-1 text-primary kawaru-text-75"
              >
                <SvgIcon type="share" />
                PubChem
              </a>
            </div>
            <div v-for="item in summary" :key="item.label">
              <p class="kawaru-text-81 text-base-content/60">{{ item.label }}</p>
              <p class="kawaru-text-95 break-words" :class="item.class" :title="item.value">
                {{ item.value || '-' }}
              </p>
            </div>
          </div>
        </div>

        <div class="rounded-lg border border-base-300 overflow-hidden">
          <table class="table table-sm">
            <tbody>
              <tr v-for="item in identifiers" :key="item.label">
                <th
                  class="w-32 text-left align-top font-medium kawaru-text-81 text-base-content/70"
                >
                  {{ item.label }}
                </th>
                <td class="kawaru-text-81 wrap-anywhere">{{ item.value || '-' }}</td>
                <td class="text-right">
                  <button
                    v-if="item.value"
                    class="btn btn-ghost btn-xs btn-square"
                    :title="$t('common.action.copy')"
                    @click="copy(item.value)"
                  >
                    <SvgIcon type="duplicate" class="size-4" />
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <div class="modal-action">
        <button class="btn btn-sm kawaru-text-75" @click="emit('close')">
          {{ $t('common.action.close') }}
        </button>
      </div>
    </div>
    <form method="dialog" class="modal-backdrop" @click="emit('close')">
      <button>{{ $t('common.action.close') }}</button>
    </form>
  </dialog>
</template>

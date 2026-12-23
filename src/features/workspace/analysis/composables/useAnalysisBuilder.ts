import { computed, reactive, ref, watch, type Ref } from 'vue'
import { useRouter } from 'vue-router'
import { createProcess } from '@/features/datasets/api/datasetApi'
import { vocabLabel } from '@/features/datasets/constants/vocabLabels'
import type { File } from '@/features/datasets/types/dataset'
import {
  allMethodGroups,
  buildDefaultMethodParams,
  buildParamKey,
  usePreprocessingMethods,
  type MethodGroup,
  type MethodParam,
} from '@/features/workspace/analysis/composables/usePreprocessingMethods'
import { buildProcessPayload } from '@/features/workspace/analysis/services/buildProcessPayload'
import { t } from '@/i18n'
import { extractBackendError } from '@/shared/api/httpClient'
import { useToast } from '@/shared/composables/useToast'
import { formatPixelSize } from '@/shared/utils/format'
import { httpStatus } from '@/shared/utils/httpStatus'

/** 新建分析：选中数据集后可用的方法、参数及其校验、右侧摘要和提交 */
export function useAnalysisBuilder(selectedDataset: Ref<File | null>) {
  const router = useRouter()
  const { showToast } = useToast()

  /** 方法组 → 选中的方法 id，空串或没有这个键表示没选 */
  const selectedMethods = reactive<Record<string, string>>({})
  const { availableMethods, modeNotice } = usePreprocessingMethods(selectedDataset, selectedMethods)
  const methodParams = reactive(buildDefaultMethodParams())
  const submitting = ref(false)

  const selectedMethodOf = (group: MethodGroup) =>
    group.methods.find((method) => method.id === selectedMethods[group.key])

  function toggleMethod(groupKey: string, methodId: string) {
    selectedMethods[groupKey] = selectedMethods[groupKey] === methodId ? '' : methodId
  }

  // 方法组不再显示时（换了数据集，或 profile 下取消了峰提取），清掉它的勾选。
  // 否则勾选会留在 selectedMethods 里：按钮照样可点，载荷也带着它提交，而界面上看不到。
  watch(availableMethods, (groups) => {
    const visible = new Set(groups.map((group) => group.key))
    for (const key of Object.keys(selectedMethods)) {
      if (!visible.has(key)) selectedMethods[key] = ''
    }
  })

  /**
   * 数值参数的校验文案，合法时为空串。规则来自参数定义里的 min / max / exclusiveMin /
   * mustBeLessThan，所以新增参数只要在定义处声明范围就会在这里被拦下。
   *
   * 只校验 number / float：下拉框恒有取值；文本参数（Ref m/z）留空是否允许还没定，暂不拦。
   */
  const getParamError = (groupKey: string, methodId: string, param: MethodParam): string => {
    if (param.type !== 'number' && param.type !== 'float') return ''
    const raw = methodParams[buildParamKey(groupKey, methodId, param.key)]
    if (raw === '' || raw === undefined) return t('workspace.pipeline.paramError.required')

    const value = Number(raw)
    if (Number.isNaN(value)) return t('workspace.pipeline.paramError.notNumber')

    if (param.min !== undefined && (param.exclusiveMin ? value <= param.min : value < param.min)) {
      return param.exclusiveMin
        ? t('workspace.pipeline.paramError.gtMin', { min: param.min })
        : t('workspace.pipeline.paramError.gteMin', { min: param.min })
    }
    if (param.max !== undefined && value > param.max) {
      return t('workspace.pipeline.paramError.lteMax', { max: param.max })
    }

    const { mustBeLessThan } = param
    if (mustBeLessThan) {
      const bound = methodParams[buildParamKey(groupKey, methodId, mustBeLessThan.key)]
      // 作为上限的参数自己没填或不合法时不算这条，它那边会单独提示
      const limit = Number(bound)
      if (bound !== '' && bound !== undefined && !Number.isNaN(limit) && value >= limit) {
        return t('workspace.pipeline.paramError.ltParam', { param: mustBeLessThan.label })
      }
    }
    return ''
  }

  /** 已勾选的方法里第一个不合法的参数；没勾选的方法不参与校验 */
  const firstInvalidParam = computed(() => {
    for (const group of allMethodGroups) {
      const method = selectedMethodOf(group)
      const param = method?.params?.find((item) => getParamError(group.key, method.id, item))
      if (param) return param
    }
    return null
  })

  const pipelineSummary = computed(() =>
    availableMethods.value.map((group) => ({
      key: group.key,
      title: group.title(),
      /** 没选为空串 */
      method: selectedMethodOf(group)?.label ?? '',
    })),
  )

  /** 选中数据集的元数据，没填的字段不列 */
  const metadataSummary = computed(() => {
    const dataset = selectedDataset.value
    if (!dataset) return []
    return [
      { label: t('common.meta.polarity'), value: vocabLabel(dataset.polarity) },
      { label: t('common.meta.instrumentModel'), value: dataset.instrumentModel },
      { label: t('common.meta.ionisationSource'), value: vocabLabel(dataset.ionSource) },
      { label: t('common.meta.analyzer'), value: vocabLabel(dataset.analyzer) },
      {
        label: t('common.meta.pixelSize'),
        value: formatPixelSize(dataset.pixelSizeHorizontal, dataset.pixelSizeVertical),
      },
      { label: t('common.meta.organism'), value: vocabLabel(dataset.organism) },
      { label: t('common.meta.organismPart'), value: vocabLabel(dataset.organismPart) },
      { label: t('common.meta.condition'), value: vocabLabel(dataset.condition) },
      { label: t('common.meta.spectrumMode'), value: dataset.spectrumMode },
      { label: t('common.meta.storageMode'), value: dataset.storageMode },
    ].filter((item) => item.value)
  })

  const canSubmit = computed(
    () => !!selectedDataset.value && Object.values(selectedMethods).some(Boolean),
  )

  /** 每组方法都选了且参数合法；只影响徽标，选了一部分也能提交 */
  const isComplete = computed(
    () =>
      !!selectedDataset.value &&
      pipelineSummary.value.every((item) => item.method) &&
      !firstInvalidParam.value,
  )

  const submit = async () => {
    const dataset = selectedDataset.value
    if (!dataset || !canSubmit.value || submitting.value) return
    // 提示里点名第一个有问题的参数，具体原因标在它的输入框下方
    if (firstInvalidParam.value) {
      showToast(
        t('workspace.pipeline.paramInvalid', { param: firstInvalidParam.value.label }),
        'error',
      )
      return
    }
    submitting.value = true
    try {
      await createProcess(
        buildProcessPayload({
          filePublicId: dataset.publicId,
          selectedMethods,
          methodParams,
          methodGroups: allMethodGroups,
        }),
      )
      showToast(t('workspace.analysis.started'), 'success')
      router.push('/workspace')
    } catch (error) {
      // 404 = 源文件已不存在或正在删除，提示后让用户重新选择数据集
      const message =
        httpStatus(error) === 404
          ? t('common.feedback.fileMissing')
          : extractBackendError(error, t('workspace.analysis.startFailed'))
      showToast(message, 'error')
    } finally {
      submitting.value = false
    }
  }

  return {
    availableMethods,
    modeNotice,
    selectedMethods,
    toggleMethod,
    methodParams,
    getParamError,
    pipelineSummary,
    metadataSummary,
    isComplete,
    canSubmit,
    submitting,
    submit,
  }
}

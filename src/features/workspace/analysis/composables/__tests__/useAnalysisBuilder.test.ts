import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick, ref } from 'vue'

const { showToast } = vi.hoisted(() => ({ showToast: vi.fn() }))
const { push } = vi.hoisted(() => ({ push: vi.fn() }))
const { createProcess } = vi.hoisted(() => ({ createProcess: vi.fn() }))

vi.mock('vue-router', () => ({ useRouter: () => ({ push }) }))
vi.mock('@/shared/composables/useToast', () => ({ useToast: () => ({ showToast }) }))
vi.mock('@/features/datasets/api/datasetApi', () => ({ createProcess }))
vi.mock('@/shared/api/httpClient', () => ({ extractBackendError: vi.fn() }))
// 只关心用了哪个 key、带了什么插值
vi.mock('@/i18n', () => ({
  t: (key: string, params?: Record<string, unknown>) =>
    params ? `${key} ${JSON.stringify(params)}` : key,
  te: () => false,
}))

import { useAnalysisBuilder } from '../useAnalysisBuilder'
import { allMethodGroups, type MethodParam } from '../usePreprocessingMethods'

const PUBLIC_ID = 'qW3rT5yU7iO9pA1s'

function param(groupKey: string, methodId: string, paramKey: string): MethodParam {
  const found = allMethodGroups
    .find((group) => group.key === groupKey)
    ?.methods.find((method) => method.id === methodId)
    ?.params?.find((item) => item.key === paramKey)
  if (!found) throw new Error(`Unknown param ${groupKey}.${methodId}.${paramKey}`)
  return found
}

/** 建好构建器、选中 profile 数据集并勾选方法；overrides 模拟用户改过的参数 */
async function setup(
  methods: Record<string, string>,
  overrides: Record<string, string | number> = {},
) {
  const selectedDataset = ref<unknown>(null)
  const builder = useAnalysisBuilder(selectedDataset)
  selectedDataset.value = {
    publicId: PUBLIC_ID,
    polarity: 'Positive',
    spectrumMode: 'profile',
    storageMode: 'continuous',
  }
  for (const [groupKey, methodId] of Object.entries(methods))
    builder.toggleSingle(groupKey, methodId)
  Object.assign(builder.methodParams, overrides)
  // 数据集的监听器是异步触发的（回填极性等），等它跑完
  await nextTick()
  return builder
}

describe('useAnalysisBuilder parameter validation', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    createProcess.mockResolvedValue({ id: 1 })
  })

  it('submits when every selected method keeps valid parameters', async () => {
    const builder = await setup({ noise: 'savgol_numba', pick: 'diff' })

    await builder.submit()

    expect(showToast).not.toHaveBeenCalledWith(expect.anything(), 'error')
    expect(createProcess).toHaveBeenCalledTimes(1)
    expect(createProcess.mock.calls[0]?.[0].algorithms.peak_pick).toMatchObject({ method: 'mad' })
    expect(push).toHaveBeenCalledWith('/workspace')
  })

  it('blocks a cleared parameter and names it in the toast', async () => {
    const builder = await setup({ noise: 'savgol_numba' }, { 'noise.savgol_numba.window': '' })

    expect(
      builder.getParamError('noise', 'savgol_numba', param('noise', 'savgol_numba', 'window')),
    ).toBe('workspace.pipeline.paramError.required')
    expect(builder.statusBadge.value.text).toBe('workspace.summary.incomplete')

    await builder.submit()

    expect(createProcess).not.toHaveBeenCalled()
    expect(push).not.toHaveBeenCalled()
    expect(showToast).toHaveBeenCalledWith(
      'workspace.pipeline.paramInvalid {"param":"Window"}',
      'error',
    )
  })

  it('requires polyorder to be smaller than window', async () => {
    const builder = await setup({ noise: 'savgol_numba' }, { 'noise.savgol_numba.window': 3 })

    expect(
      builder.getParamError('noise', 'savgol_numba', param('noise', 'savgol_numba', 'polyorder')),
    ).toBe('workspace.pipeline.paramError.ltParam {"param":"Window"}')

    await builder.submit()

    expect(createProcess).not.toHaveBeenCalled()
    expect(showToast).toHaveBeenCalledWith(
      'workspace.pipeline.paramInvalid {"param":"Polyorder"}',
      'error',
    )
  })

  it('requires SNR and Delta to be greater than zero', async () => {
    const snr = await setup({ pick: 'diff' }, { 'pick.diff.snr': 0 })
    expect(snr.getParamError('pick', 'diff', param('pick', 'diff', 'snr'))).toBe(
      'workspace.pipeline.paramError.gtMin {"min":0}',
    )

    const delta = await setup({ noise: 'savgol_numba' }, { 'noise.savgol_numba.delta': 0 })
    expect(
      delta.getParamError('noise', 'savgol_numba', param('noise', 'savgol_numba', 'delta')),
    ).toBe('workspace.pipeline.paramError.gtMin {"min":0}')
  })

  it('keeps values inside the declared range and rejects text that is not a number', async () => {
    const frequency = await setup({ align: 'align_py' }, { 'align.align_py.min_frequency': 2 })
    expect(
      frequency.getParamError('align', 'align_py', param('align', 'align_py', 'min_frequency')),
    ).toBe('workspace.pipeline.paramError.lteMax {"max":1}')

    const width = await setup({ pick: 'diff' }, { 'pick.diff.width': 0 })
    expect(width.getParamError('pick', 'diff', param('pick', 'diff', 'width'))).toBe(
      'workspace.pipeline.paramError.gteMin {"min":1}',
    )

    const dot = await setup({ pick: 'diff' }, { 'pick.diff.snr': '.' })
    expect(dot.getParamError('pick', 'diff', param('pick', 'diff', 'snr'))).toBe(
      'workspace.pipeline.paramError.notNumber',
    )
  })

  it('ignores parameters of methods that are not selected', async () => {
    const builder = await setup(
      { noise: 'savgol_numba' },
      { 'noise.gaussian_numba.window': '', 'pick.diff.width': 0 },
    )

    await builder.submit()

    expect(showToast).not.toHaveBeenCalledWith(expect.anything(), 'error')
    expect(createProcess).toHaveBeenCalledTimes(1)
    expect(Object.keys(createProcess.mock.calls[0]?.[0].algorithms)).toEqual(['noise_reduction'])
  })
})

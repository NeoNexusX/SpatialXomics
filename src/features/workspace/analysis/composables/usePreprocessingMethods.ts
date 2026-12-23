import { computed, type Ref } from 'vue'
import type { File } from '@/features/datasets/types/dataset'
import { t } from '@/i18n'

export interface MethodParam {
  key: string
  label: string
  type: 'number' | 'float' | 'text' | 'select'
  default?: number | string
  /** 提交前校验用的取值范围。exclusiveMin 为 true 时 min 本身不合法（后端要求 SNR、Delta 大于 0） */
  min?: number
  max?: number
  exclusiveMin?: boolean
  /** 必须小于同一方法里的另一个参数（SG 的 polyorder < window，库会直接报错） */
  mustBeLessThan?: { key: string; label: string }
  /** 显示文字用 getter：常量表在模块加载时求值，写死字符串切语言后不会刷新 */
  hint?: () => string
  /**
   * 输入框占位文字。缺省用 hint——提示本身就是一句适合占位放的短句时不必单独写；
   * 需要完整解释、但占位只放得下短句的参数（如 Ref m/z）单独给一个。
   */
  placeholder?: () => string
  /** 下拉选项：显示名 → 提交的值 */
  options?: Record<string, string>
}

export interface MethodItem {
  id: string
  label: string
  params?: MethodParam[]
}

/**
 * 方法组的标题与说明是界面文字，写成 getter，在模板 / computed 里调用才会随语言切换刷新。
 * 方法名（Savitzky–Golay、SNIP、TIC…）与参数名是算法术语，保持英文原样。
 */
export interface MethodGroup {
  key: string
  title: () => string
  hint: () => string
  methods: MethodItem[]
}

export const allMethodGroups: MethodGroup[] = [
  {
    key: 'noise',
    title: () => t('common.preprocessing.noiseReduction'),
    hint: () => t('workspace.pipeline.groupHint.noise'),
    methods: [
      {
        id: 'savgol_numba',
        label: 'Savitzky–Golay',
        params: [
          {
            key: 'window',
            label: 'Window',
            type: 'number',
            default: 5,
            min: 1,
            hint: () => t('workspace.pipeline.paramHint.window'),
          },
          {
            key: 'polyorder',
            label: 'Polyorder',
            type: 'number',
            default: 3,
            min: 0,
            mustBeLessThan: { key: 'window', label: 'Window' },
            hint: () => t('workspace.pipeline.paramHint.polyorder'),
          },
          {
            key: 'deriv',
            label: 'Derivative',
            type: 'number',
            default: 0,
            min: 0,
            hint: () => t('workspace.pipeline.paramHint.deriv'),
          },
          {
            key: 'delta',
            label: 'Delta',
            type: 'float',
            default: 1.0,
            min: 0,
            exclusiveMin: true,
            hint: () => t('workspace.pipeline.paramHint.delta'),
          },
        ],
      },
      {
        id: 'gaussian_numba',
        label: 'Gaussian',
        params: [
          { key: 'window', label: 'Window', type: 'number', default: 5, min: 1 },
          {
            key: 'sd',
            label: 'Sigma',
            type: 'float',
            default: 1.25,
            min: 0,
            hint: () => t('workspace.pipeline.paramHint.sigma'),
          },
        ],
      },
      {
        id: 'ma_numba',
        label: 'Moving Average',
        params: [{ key: 'window', label: 'Window', type: 'number', default: 5, min: 1 }],
      },
    ],
  },
  {
    key: 'baseline',
    title: () => t('common.preprocessing.baselineCorrection'),
    hint: () => t('workspace.pipeline.groupHint.baseline'),
    methods: [
      { id: 'snip_numba', label: 'SNIP', params: [] },
      { id: 'locmin_numba', label: 'Local Minimum', params: [] },
    ],
  },
  {
    key: 'norm',
    title: () => t('common.preprocessing.normalization'),
    hint: () => t('workspace.pipeline.groupHint.norm'),
    methods: [
      {
        id: 'tic_numba',
        label: 'TIC',
        params: [
          {
            key: 'scale',
            label: 'Scale',
            type: 'float',
            default: 1.0,
            min: 0,
            hint: () => t('workspace.pipeline.paramHint.scale'),
          },
        ],
      },
      {
        id: 'rms_numba',
        label: 'RMS',
        params: [
          {
            key: 'scale',
            label: 'Scale',
            type: 'float',
            default: 1.0,
            min: 0,
            hint: () => t('workspace.pipeline.paramHint.scale'),
          },
        ],
      },
      {
        id: 'ref_numba',
        label: 'Reference',
        params: [
          { key: 'scale', label: 'Scale', type: 'float', default: 1.0, min: 0 },
          {
            key: 'ref',
            label: 'Ref m/z',
            type: 'text',
            hint: () => t('workspace.pipeline.paramHint.ref'),
            placeholder: () => t('workspace.pipeline.paramPlaceholder.ref'),
          },
          {
            key: 'ref_tolerance',
            label: 'Ref Tolerance',
            type: 'float',
            default: 0.1,
            min: 0,
          },
        ],
      },
    ],
  },
  {
    key: 'pick',
    title: () => t('common.preprocessing.peakPicking'),
    hint: () => t('workspace.pipeline.groupHint.pick'),
    methods: [
      {
        id: 'diff',
        label: 'Standard Peak Detection',
        params: [
          {
            key: 'method',
            label: 'Method',
            type: 'select',
            default: 'mad',
            options: {
              'Differential (diff)': 'diff',
              'Std Dev (sd)': 'sd',
              MAD: 'mad',
              Quantile: 'quantile',
            },
          },
          {
            key: 'snr',
            label: 'SNR',
            type: 'float',
            default: 2.0,
            min: 0,
            exclusiveMin: true,
            hint: () => t('workspace.pipeline.paramHint.snr'),
          },
          {
            key: 'return_type',
            label: 'Return',
            type: 'select',
            default: 'height',
            options: { Height: 'height', Area: 'area' },
          },
          {
            key: 'width',
            label: 'Width',
            type: 'number',
            default: 5,
            min: 1,
            hint: () => t('workspace.pipeline.paramHint.width'),
          },
        ],
      },
    ],
  },
  {
    key: 'align',
    title: () => t('common.preprocessing.peakAlignment'),
    hint: () => t('workspace.pipeline.groupHint.align'),
    methods: [
      {
        id: 'align_py',
        label: 'Default',
        params: [
          {
            key: 'binfun',
            label: 'Bin Function',
            type: 'select',
            default: 'min',
            options: { Median: 'median', Mean: 'mean', Min: 'min', Max: 'max' },
          },
          {
            key: 'min_frequency',
            label: 'Min Frequency',
            type: 'float',
            default: 0.01,
            min: 0,
            max: 1,
            hint: () => t('workspace.pipeline.paramHint.minFrequency'),
          },
        ],
      },
    ],
  },
]

/** 参数的扁平键：`组.方法.参数`，方法参数表与运行时表单/载荷共用同一拼法 */
export function buildParamKey(groupKey: string, methodId: string, paramKey: string): string {
  return `${groupKey}.${methodId}.${paramKey}`
}

/**
 * 由方法定义（{@link allMethodGroups} 中每个参数的 `default`）生成默认参数表。
 * 这样默认值只在方法定义处维护一次——新增方法/参数无需再到别处同步硬编码。
 * 无 `default` 的参数（如可选的 text 字段）回退为空串，与后端「空=自动」语义一致。
 */
export function buildDefaultMethodParams(): Record<string, string | number> {
  const params: Record<string, string | number> = {}
  for (const group of allMethodGroups) {
    for (const method of group.methods) {
      for (const param of method.params ?? []) {
        params[buildParamKey(group.key, method.id, param.key)] = param.default ?? ''
      }
    }
  }
  return params
}

// align 的可用性取决于"当前是否存在尚未统一到公共 m/z 轴的峰"：
// - profile 数据本身还不是峰，需先选中 pick 生成峰列表后才需要（也才能）做 align；
// - centroid + processed：各像素的峰分别存储在自己的 m/z 轴上，彼此不一致，需要 align 统一到公共轴；
// - centroid + continuous：continuous 存储本身就代表所有像素共享同一条 m/z 轴，峰已等同于对齐过，align 不适用。
const methodRulesByMode: Record<string, string[]> = {
  profile_continuous: ['noise', 'baseline', 'norm', 'pick', 'align'],
  profile_processed: ['noise', 'baseline', 'norm', 'pick', 'align'],
  centroid_continuous: ['norm'],
  centroid_processed: ['norm', 'align'],
}

export function usePreprocessingMethods(
  dataset: Ref<File | null>,
  /** 方法组 → 已选方法，profile 数据据此判断能不能做 align */
  selectedMethods: Record<string, string>,
) {
  /** 谱图与存储模式；只缺一个按 profile / continuous 处理，都没有（没选数据集）为 null */
  const mode = computed(() => {
    const { spectrumMode, storageMode } = dataset.value ?? {}
    if (!spectrumMode && !storageMode) return null
    return { spectrum: spectrumMode || 'profile', storage: storageMode || 'continuous' }
  })
  const modeKey = computed(() =>
    mode.value ? `${mode.value.spectrum}_${mode.value.storage}`.toLowerCase() : '',
  )
  const isProfile = computed(() => modeKey.value.startsWith('profile_'))

  const modeNotice = computed(() => {
    if (!mode.value) return ''
    const notices = [t('workspace.pipeline.modeNotice', mode.value)]
    if (isProfile.value) notices.push(t('workspace.pipeline.alignNeedsPick'))
    else if (modeKey.value.endsWith('_continuous')) {
      notices.push(t('workspace.pipeline.alignNotApplicable'))
    }
    notices.push(t('workspace.pipeline.compatibleOnly'))
    return notices.join(' ')
  })

  /** 没选数据集或模式未知时显示全部方法 */
  const availableMethods = computed(() => {
    const allowed = methodRulesByMode[modeKey.value]
    if (!allowed) return allMethodGroups
    const canAlign = !isProfile.value || !!selectedMethods.pick
    return allMethodGroups.filter(
      ({ key }) => allowed.includes(key) && (key !== 'align' || canAlign),
    )
  })

  return { availableMethods, modeNotice }
}

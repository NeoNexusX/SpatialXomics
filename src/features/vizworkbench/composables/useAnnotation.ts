/**
 * 注释面板的状态与流程。三样输入：
 *  - 峰（待注释的对象）：数据集平均轴上的点，强度取平均谱。强度为 0 的点不参与匹配，
 *    其余按强度从小到大排、去掉最低的 n%（滑动条，utils/annotation/peaks）
 *  - 注释库（被匹配的对象）：用户选择的库 CSV，见 useAnnotationDb
 *  - 条件：采集元数据（useResultMeta 的 acquisition）推出的极性、容差、加合物
 * 条件在主线程实时解析；库 CSV 的解析与匹配、打分、FDR 都在 worker 里跑；空间评分的
 * 离子图由 useAnnotationSpatial 在主线程读取后交给 worker。
 *
 * 每次都由「开始注释」按钮运行；输入变化会清除旧结果，等待再次点击。按结果页记住条件。
 * 表格一行 = 一个加合离子；同一分子的其他加合离子通过 moleculeId 关联，可互相跳转。
 */

import { computed, onScopeDispose, ref, shallowRef, watch, type InjectionKey, type Ref } from 'vue'
import { useTimeoutFn } from '@vueuse/core'
import {
  currentZarrUrl,
  dataModeRef,
  meanSpectrumRef,
  mzAxisRef,
  spectrumError,
} from '@/services/zarr/zarrSharedState'
import { useAnnotationDb } from '@/features/vizworkbench/composables/useAnnotationDb'
import { useAnnotationSpatial } from '@/features/vizworkbench/composables/useAnnotationSpatial'
import { buildAcquisitionContext } from '@/features/vizworkbench/utils/annotation/acquisitionContext'
import { resolveAdducts } from '@/features/vizworkbench/utils/annotation/adductRules'
import { createEngineClient } from '@/features/vizworkbench/utils/annotation/engineClient'
import {
  adductLabel,
  buildAnnotationCsv,
  moleculeName,
  samePeakIons,
  siblingIons,
} from '@/features/vizworkbench/utils/annotation/format'
import { moleculeOrigin, originRank } from '@/features/vizworkbench/utils/annotation/origin'
import {
  MAX_CUT_PCT,
  rankByIntensity,
  selectPeaks,
} from '@/features/vizworkbench/utils/annotation/peaks'
import { pairKey } from '@/features/vizworkbench/utils/annotation/pearson'
import { compareIons, targetJobKey } from '@/features/vizworkbench/utils/annotation/pipeline'
import {
  DEFAULT_ENGINE_CONFIG,
  DEFAULT_SCORE_RATIO,
  isValidScoreRatio,
  isValidScoreRatioPart,
  normalizeScoreRatio,
} from '@/features/vizworkbench/utils/annotation/score'
import {
  annotationIons,
  annotationMolecules,
} from '@/features/vizworkbench/utils/annotation/sharedResults'
import { resolveTolerance } from '@/features/vizworkbench/utils/annotation/tolerance'
import type { Acquisition } from '@/features/vizworkbench/types/acquisition'
import type {
  AdductOverride,
  AnnotationResult,
  IonAnnotation,
  IonPatch,
  Molecule,
  PeakTable,
  RunSummary,
  ScoreWeights,
  SpatialPatch,
} from '@/features/vizworkbench/types/annotation'
import type { AdductId } from '@/shared/chem/adducts'
import { normalizePolarity, type Polarity } from '@/shared/chem/polarity'
import {
  registerContextProviders,
  unregisterContextProviders,
} from '@/features/agent/bridge/analysisContext'
import type { AnnotationRow } from '@/features/agent/bridge/analysisTypes'
import { STORAGE_KEYS } from '@/shared/config/storageKeys'
import { downloadCsv } from '@/shared/utils/download'
import { fnv1a } from '@/shared/utils/fnv1a'
import { readJson, writeJson } from '@/shared/utils/jsonStorage'
import { useToast } from '@/shared/composables/useToast'
import { t } from '@/i18n'

export type QLevel = 'all' | 0.05 | 0.1 | 0.2
/**
 * 每个排序键的默认方向都是「好的在前」（m/z 为从小到大，来源为内源在前），sortReverse 反过来；
 * 同一档里都按排名
 */
export type AnnotationSortKey = 'total' | 'q' | 'spatial' | 'error' | 'mz' | 'intensity' | 'origin'
export type RunState = 'idle' | 'running' | 'done' | 'error'
/** 平均谱：加载中 / 数据集没有（或和 m/z 轴对不上）/ 可用 */
export type MeanState = 'loading' | 'missing' | 'ready'

/** 按结果页记住的条件 */
interface StoredSettings {
  tolValue: number | null
  tolUnit: 'ppm' | 'Da'
  overrides: Partial<Record<AdductId, AdductOverride>>
  polarity: Polarity | null
  /** 强度最低的百分之几不参与匹配 */
  cutPct?: number
  /** 空间计算覆盖的匹配行百分比；缺省 = 100% */
  spatialPct?: number
  /** 总分权重比例（质量 : 加合适配度 : 空间，各 0.1–9.8，和为 10）；缺省 = 默认比例 */
  weights?: ScoreWeights
}

function normalizeSpatialPct(value: number | null | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100
    ? value
    : DEFAULT_ENGINE_CONFIG.spatialPct
}

/** 存下的权重比例；没有（旧设置）、单项越界或和不为 10（改到一半离开）时用默认比例 */
function storedScoreRatio(value: ScoreWeights | undefined): ScoreWeights {
  if (value) {
    const ratio = { mass: value.mass, adduct: value.adduct, spatial: value.spatial }
    if (isValidScoreRatio(ratio)) return ratio
  }
  return { ...DEFAULT_SCORE_RATIO }
}

/** 搜索文本：名称、候选、分子式、加合物、m/z（小写） */
function buildSearchText(
  molecules: Map<number, Molecule>,
  ionById: Map<number, IonAnnotation>,
): Map<number, string> {
  const out = new Map<number, string>()
  for (const m of molecules.values()) {
    const base = [...m.candidates.flatMap((c) => [c.name, c.id]), m.formula].join('|')
    for (const id of m.ionIds) {
      const ion = ionById.get(id)
      if (ion) {
        out.set(id, `${base}|${adductLabel(ion.adduct)}|${ion.obsMz.toFixed(6)}`.toLowerCase())
      }
    }
  }
  return out
}

export function useAnnotation(opts: {
  runPublicId: string
  acquisition: Ref<Acquisition>
  selectedMzIndex: Ref<number>
  selectMzIndex: (idx: number) => void | Promise<void>
}) {
  const { showToast } = useToast()
  /** 当前运行的编号；worker 回来的旧编号消息直接丢弃 */
  let runKey = 0
  // 每个空间任务一条 patch；合并后每 200 ms 替换一次数组，避免几百次逐条替换
  let patchQueue: SpatialPatch[] = []
  const patchTimer = useTimeoutFn(flushPatches, 200, { immediate: false })

  const engine = createEngineClient({
    onResult: (key, result) => {
      if (key === runKey) applyResult(result)
    },
    onPatch: (key, patch) => {
      if (key === runKey) queuePatch(patch)
    },
    onError: (key, message) => {
      if (key !== runKey) return
      runState.value = 'error'
      runError.value = message
    },
  })

  const database = useAnnotationDb(engine)
  const { db, importingDb } = database

  // ---- 条件（初值取这个结果页上次用的） ----------------------------------------
  const settingsKey = STORAGE_KEYS.annotationSettings + opts.runPublicId
  const saved = readJson<StoredSettings>(settingsKey)
  const polarityOverride = ref(saved?.polarity ?? null)
  const tolValue = ref(saved?.tolValue ?? null)
  const tolUnit = ref(saved?.tolUnit ?? 'ppm')
  const spatialPct = shallowRef(normalizeSpatialPct(saved?.spatialPct))
  const adductOverrides = ref(saved?.overrides ?? {})

  function setSpatialPct(value: number | null): void {
    spatialPct.value = normalizeSpatialPct(value)
  }

  /**
   * 面板上输入的权重比例（每项 0.1–9.8，和须为 10）；运行时除以三项之和得到总分权重。
   * 一次只能改一项，改的过程中和可以暂时不为 10，此时不能开始（blockedReason = 'weights'）
   */
  const scoreRatio = shallowRef(storedScoreRatio(saved?.weights))
  const scoreRatioValid = computed(() => isValidScoreRatio(scoreRatio.value))
  const scoreWeights = computed(() => normalizeScoreRatio(scoreRatio.value))
  const hasCustomScoreRatio = computed(() =>
    (Object.keys(DEFAULT_SCORE_RATIO) as (keyof ScoreWeights)[]).some(
      (k) => scoreRatio.value[k] !== DEFAULT_SCORE_RATIO[k],
    ),
  )

  /** 改一项比例：null = 这一项恢复默认；超出单项范围时不改 */
  function setScoreRatio(key: keyof ScoreWeights, value: number | null): void {
    const v = value ?? DEFAULT_SCORE_RATIO[key]
    if (isValidScoreRatioPart(v)) scoreRatio.value = { ...scoreRatio.value, [key]: v }
  }

  function resetScoreRatio(): void {
    scoreRatio.value = { ...DEFAULT_SCORE_RATIO }
  }

  const metadataPolarityMissing = computed(
    () => normalizePolarity(opts.acquisition.value.polarity) == null,
  )
  const context = computed(() =>
    buildAcquisitionContext(opts.acquisition.value, polarityOverride.value),
  )
  const tolerance = computed(() =>
    resolveTolerance({ value: tolValue.value, unit: tolUnit.value }, context.value.analyzer),
  )
  const adducts = computed(() => resolveAdducts(context.value, adductOverrides.value))
  const enabledAdducts = computed(() => adducts.value.filter((a) => a.enabled))
  const hasAdductOverrides = computed(() => Object.keys(adductOverrides.value).length > 0)

  function setAdductEnabled(id: AdductId, enabled: boolean): void {
    const current = adducts.value.find((a) => a.def.id === id)
    if (!current) return
    const next = { ...adductOverrides.value }
    // 与规则默认一致时去掉覆盖，规则条件变化后能自然跟上
    const ruleDefault = current.origin === 'rule' && current.fit > 0
    if (enabled === ruleDefault) delete next[id]
    else next[id] = enabled ? 'on' : 'off'
    adductOverrides.value = next
  }

  function resetAdducts(): void {
    adductOverrides.value = {}
  }

  /** 只支持对齐后的 centroid 数据（continuous 存储、共享 m/z 轴）；谱图模式未知时不拦 */
  const available = computed(() => {
    if (dataModeRef.value !== 'continuous') return false
    const mode = opts.acquisition.value.spectrumMode
    return !mode || mode === 'centroid'
  })

  // ---- 峰：平均轴上强度 > 0 的点，去掉强度最低的 cutPct% ------------------------
  const cutPct = ref(Math.min(MAX_CUT_PCT, Math.max(0, saved?.cutPct ?? 0)))

  /** 平均强度 > 0 的点按强度排好序；只在换数据集或平均谱时重算，拖滑动条不用重排 */
  const ranked = computed(() => {
    const axis = mzAxisRef.value
    const mean = meanSpectrumRef.value
    if (!axis || !mean || mean.length !== axis.length) return null
    return { axis, mean, order: rankByIntensity(mean) }
  })

  const peaks = computed<PeakTable | null>(() => {
    const r = ranked.value
    return r ? selectPeaks(r.axis, r.mean, r.order, cutPct.value) : null
  })

  /** 面板显示用：轴上的点数、强度 > 0 的峰数、参与匹配的峰数 */
  const peakStats = computed(() => ({
    axis: mzAxisRef.value?.length ?? 0,
    nonZero: ranked.value?.order.length ?? 0,
    kept: peaks.value?.mz.length ?? 0,
  }))

  const meanState = computed<MeanState>(() => {
    if (ranked.value) return 'ready'
    return spectrumError.value || meanSpectrumRef.value ? 'missing' : 'loading'
  })

  // ---- 运行 ----------------------------------------------------------------
  const runState = ref<RunState>('idle')
  const runError = ref<string | null>(null)
  const ions = annotationIons
  const molecules = annotationMolecules
  /** 峰对 → Pearson（空间评分逐步补全） */
  const pairR = shallowRef<Map<string, number | null>>(new Map())
  /** 详情卡按需算的峰对（只展示，不计入总分） */
  const onDemandR = shallowRef<Map<string, number | null>>(new Map())
  const summary = shallowRef<RunSummary | null>(null)
  /** 空间分已更新、但排名还没刷新的行数（全部完成时自动重排，期间可手动重排） */
  const pendingResort = ref(0)
  /** 每行的搜索文本：出结果时建一次（patch 不改其中的字段，不必随之重建） */
  const searchText = shallowRef<Map<number, string>>(new Map())

  // 下面四个编号只对当前结果有意义，随结果一起清空
  /** 「只看这个分子」：设了它其他筛选都不生效 */
  const moleculeFilter = ref<number | null>(null)
  const selectedIonId = ref<number | null>(null)
  /** 跳转目标被当前筛选隐藏 */
  const hiddenJumpId = ref<number | null>(null)
  /** 悬停行所在的分子：表格里同分子的其他行一起浅色高亮 */
  const hoverMoleculeId = ref<number | null>(null)

  const ionById = computed(() => new Map(ions.value.map((i) => [i.id, i])))

  const spatial = useAnnotationSpatial({
    tolerance: () => tolerance.value,
    send: (axis, image, width, height) => engine.spatial(runKey, axis, image, width, height),
  })

  /** 条件不全、不能开始的原因 */
  const blockedReason = computed<'polarity' | 'adducts' | 'weights' | null>(() => {
    if (!context.value.polarity) return 'polarity'
    if (enabledAdducts.value.length === 0) return 'adducts'
    return scoreRatioValid.value ? null : 'weights'
  })

  function resetResult(): void {
    ions.value = []
    molecules.value = new Map()
    pairR.value = new Map()
    onDemandR.value = new Map()
    summary.value = null
    pendingResort.value = 0
    searchText.value = new Map()
    moleculeFilter.value = null
    selectedIonId.value = null
    hiddenJumpId.value = null
    hoverMoleculeId.value = null
    patchQueue = []
  }

  function applyResult(result: AnnotationResult): void {
    resetResult()
    ions.value = result.ions
    molecules.value = new Map(result.molecules.map((m) => [m.id, m]))
    searchText.value = buildSearchText(molecules.value, ionById.value)
    // 新结果里没有的加合物在筛选列表里看不到，也就取消不了
    adductFilter.value = adductFilter.value.filter((id) => adductOptions.value.includes(id))
    summary.value = result.summary
    runState.value = 'done'
    spatial.start(result.jobs)
  }

  function queuePatch(patch: SpatialPatch): void {
    patchQueue.push(patch)
    if (patch.final) flushPatches()
    else if (!patchTimer.isPending.value) patchTimer.start()
  }

  function flushPatches(): void {
    patchTimer.stop()
    const queue = patchQueue
    patchQueue = []
    if (queue.length === 0) return
    const updates = new Map<number, IonPatch>()
    const nextPairs = new Map(pairR.value)
    for (const p of queue) {
      for (const u of p.ions) updates.set(u.id, { ...updates.get(u.id), ...u })
      for (const [k, r] of p.pairR) nextPairs.set(k, r)
    }
    let changed = 0
    ions.value = ions.value.map((ion) => {
      const u = updates.get(ion.id)
      if (!u) return ion
      if (u.scores && u.scores.total !== ion.scores.total) changed++
      return {
        ...ion,
        scores: u.scores ?? ion.scores,
        q: u.q !== undefined ? u.q : ion.q,
        rank: u.rank ?? ion.rank,
      }
    })
    pairR.value = nextPairs
    summary.value = queue[queue.length - 1]!.summary
    pendingResort.value = queue.some((p) => p.final) ? 0 : pendingResort.value + changed
  }

  /** 空间评分进行中，按当前总分立即重排 */
  function resortNow(): void {
    const rankOf = new Map([...ions.value].sort(compareIons).map((ion, i) => [ion.id, i + 1]))
    ions.value = ions.value.map((ion) => ({ ...ion, rank: rankOf.get(ion.id)! }))
    pendingResort.value = 0
  }

  /** 当前条件；条件不全、不能开始时为 null */
  const runInputsKey = computed(() => {
    if (!available.value || !peaks.value || !db.value || blockedReason.value) return null
    const tol = tolerance.value
    const w = scoreWeights.value
    return JSON.stringify([
      tol.value,
      tol.unit,
      spatialPct.value,
      [w.mass, w.adduct, w.spatial],
      enabledAdducts.value.map((a) => [a.def.id, a.fit]),
    ])
  })

  function invalidateRun(): void {
    runKey++
    spatial.cancel()
    patchTimer.stop()
    resetResult()
    runState.value = 'idle'
    runError.value = null
  }

  // 条件、峰或注释库变化只使旧运行失效；不会自行启动。同步作废编号，忽略晚到的旧消息。
  watch([runInputsKey, peaks, db], invalidateRun, { flush: 'sync' })

  const canStart = computed(
    () => runInputsKey.value != null && !importingDb.value && runState.value !== 'running',
  )

  function start(): void {
    const p = peaks.value
    if (!p || !canStart.value) return
    invalidateRun()
    runState.value = 'running'
    // 旧结果的目录名里有原任务号，沿用它作种子才能复现旧结果
    const legacyId = currentZarrUrl(opts.runPublicId)?.match(
      /\/run_(?:[0-9a-f]{6}_)?(\d{1,10})\.zarr\/$/,
    )?.[1]
    engine.run({
      runKey,
      peaks: p,
      adducts: enabledAdducts.value.map((a) => ({ id: a.def.id, fit: a.fit })),
      tolerance: { ...tolerance.value },
      config: {
        ...DEFAULT_ENGINE_CONFIG,
        weights: { ...scoreWeights.value },
        spatialPct: spatialPct.value,
        // 同一结果页每次跑出的 decoy 相同
        seed: fnv1a(legacyId ?? opts.runPublicId),
      },
    })
  }

  // ---- 表格：筛选与排序 ------------------------------------------------------
  const qLevel = ref<QLevel>('all')
  /** 空列表表示全部；多选时保留任一选中加合物的行。 */
  const adductFilter = ref<AdductId[]>([])
  const siblingsOnly = ref(false)
  const search = ref('')
  const searchQuery = ref('')
  const sortKey = ref<AnnotationSortKey>('total')
  const sortReverse = ref(false)

  watch(search, (text, _previous, onCleanup) => {
    const timer = setTimeout(() => (searchQuery.value = text.trim().toLowerCase()), 200)
    onCleanup(() => clearTimeout(timer))
  })

  const adductOptions = computed(() => [...new Set(ions.value.map((i) => i.adduct))])

  function passesFilters(ion: IonAnnotation): boolean {
    if (moleculeFilter.value != null) return ion.moleculeId === moleculeFilter.value
    if (qLevel.value !== 'all' && !(ion.q != null && ion.q <= qLevel.value)) return false
    if (adductFilter.value.length && !adductFilter.value.includes(ion.adduct)) return false
    if (siblingsOnly.value && (molecules.value.get(ion.moleculeId)?.ionIds.length ?? 0) < 2) {
      return false
    }
    const q = searchQuery.value
    return !q || (searchText.value.get(ion.id) ?? '').includes(q)
  }

  /** 排序值：越小越靠前；null 永远沉底 */
  function sortValue(ion: IonAnnotation): number | null {
    switch (sortKey.value) {
      case 'total':
        return ion.rank
      case 'q':
        return ion.q
      case 'spatial':
        return ion.scores.spatial == null ? null : -ion.scores.spatial
      case 'error':
        return Math.abs(ion.errPpm)
      case 'mz':
        return ion.obsMz
      case 'intensity':
        return Number.isFinite(ion.intensity) ? -ion.intensity : null
      case 'origin':
        return originRank(moleculeOrigin(molecules.value.get(ion.moleculeId)))
    }
  }

  const rows = computed<IonAnnotation[]>(() => {
    const sign = sortReverse.value ? -1 : 1
    return ions.value
      .filter(passesFilters)
      .map((ion) => ({ ion, v: sortValue(ion) }))
      .sort((a, b) => {
        if (a.v == null || b.v == null) {
          return a.v == null && b.v == null ? a.ion.rank - b.ion.rank : a.v == null ? 1 : -1
        }
        return (a.v - b.v) * sign || a.ion.rank - b.ion.rank
      })
      .map((x) => x.ion)
  })

  // ---- 选择与跳转 ----------------------------------------------------------
  /** 表格据此滚动到某一行（nonce 让同一行重复跳转也会触发） */
  const scrollRequest = ref<{ id: number; nonce: number } | null>(null)

  function requestScroll(id: number): void {
    scrollRequest.value = { id, nonce: (scrollRequest.value?.nonce ?? 0) + 1 }
  }

  /** 选中一行：离子图切到它的峰（每个峰都在平均轴上） */
  function selectIon(ion: IonAnnotation): void {
    selectedIonId.value = ion.id
    hiddenJumpId.value = null
    void opts.selectMzIndex(ion.axisIndex)
  }

  /** 跳到另一行（同分子离子、同峰注释）：选中、离子图切过去、表格滚动到它 */
  function jumpToIon(id: number): void {
    const ion = ionById.value.get(id)
    if (!ion) return
    selectIon(ion)
    if (rows.value.some((r) => r.id === id)) requestScroll(id)
    else hiddenJumpId.value = id
  }

  /** 清掉筛选，让被隐藏的跳转目标显示出来 */
  function revealHiddenJump(): void {
    const id = hiddenJumpId.value
    if (id == null) return
    qLevel.value = 'all'
    adductFilter.value = []
    siblingsOnly.value = false
    moleculeFilter.value = null
    search.value = ''
    searchQuery.value = ''
    hiddenJumpId.value = null
    requestScroll(id)
  }

  // 外部选中 m/z（点谱图、区域比较表）时同步选中对应行
  watch(opts.selectedMzIndex, (idx) => {
    const current = selectedIonId.value != null ? ionById.value.get(selectedIonId.value) : null
    if (current?.axisIndex === idx) return
    const hit = rows.value.find((r) => r.axisIndex === idx)
    selectedIonId.value = hit?.id ?? null
    if (hit) requestScroll(hit.id)
  })

  /** 两行之间的共定位 r：空间评分算过的优先，其次是按需算的；没算过为 undefined */
  function pairRFor(a: IonAnnotation, b: IonAnnotation): number | null | undefined {
    const key = pairKey(a.axisIndex, b.axisIndex)
    return pairR.value.has(key) ? pairR.value.get(key) : onDemandR.value.get(key)
  }

  async function computePairOnDemand(a: IonAnnotation, b: IonAnnotation): Promise<void> {
    if (pairRFor(a, b) !== undefined) return
    const key = pairKey(a.axisIndex, b.axisIndex)
    const forRun = runKey
    const r = await spatial
      .pairOnDemand(a.axisIndex, b.axisIndex, DEFAULT_ENGINE_CONFIG.minPixels)
      .catch(() => null)
    // 条件变了，这对峰的下标和结果都属于上一次运行
    if (forRun === runKey) onDemandR.value = new Map(onDemandR.value).set(key, r)
  }

  /** 悬停或滚动到的行：把它们所在分子组的空间任务提前 */
  function prioritize(ids: number[]): void {
    const jobs = new Set<string>()
    for (const id of ids) {
      const ion = ionById.value.get(id)
      if (ion?.scores.spatialState === 'queued') jobs.add(targetJobKey(ion.moleculeId))
    }
    spatial.bump([...jobs])
  }

  // ---- 导出（当前表格，含筛选与排序） -----------------------------------------
  function exportCsv(): void {
    const list = rows.value
    if (list.length === 0) {
      showToast(t('vizworkbench.annotation.nothingToExport'), 'info')
      return
    }
    const csv = buildAnnotationCsv(list, molecules.value, ionById.value, pairR.value)
    downloadCsv(csv, `${opts.runPublicId}_annotations.csv`)
    showToast(t('vizworkbench.annotation.exported', { count: list.length }), 'success')
  }

  // ---- 按结果页记住条件 ------------------------------------------------------
  watch(
    [tolValue, tolUnit, spatialPct, scoreRatio, adductOverrides, polarityOverride, cutPct],
    () =>
      writeJson(settingsKey, {
        tolValue: tolValue.value,
        tolUnit: tolUnit.value,
        spatialPct: spatialPct.value,
        weights: { ...scoreRatio.value },
        overrides: adductOverrides.value,
        polarity: polarityOverride.value,
        cutPct: cutPct.value,
      } satisfies StoredSettings),
  )

  // ---- SXO-Harness -------------------------------------------------------------
  function toAgentRow(
    ion: IonAnnotation,
    library: Map<number, Molecule>,
    index: Map<number, IonAnnotation>,
  ): AnnotationRow {
    const m = library.get(ion.moleculeId)
    return {
      id: ion.id,
      rank: ion.rank,
      name: moleculeName(m),
      origin: moleculeOrigin(m) ?? null,
      candidates: (m?.candidates ?? []).map((c) => ({
        id: c.id,
        name: c.name,
        origin: c.origin ?? null,
      })),
      formula: m?.formula ?? '',
      adduct: adductLabel(ion.adduct),
      theoMz: ion.theoMz,
      obsMz: ion.obsMz,
      errPpm: ion.errPpm,
      intensity: Number.isFinite(ion.intensity) ? ion.intensity : null,
      massScore: ion.scores.mass,
      adductFit: ion.scores.adduct,
      chaos: ion.scores.chaos,
      spatialScore: ion.scores.spatial,
      totalScore: ion.scores.total,
      q: ion.q,
      siblings: siblingIons(ion, library, index).map((s) => ({
        adduct: adductLabel(s.adduct),
        obsMz: s.obsMz,
        rank: s.rank,
      })),
      samePeak: samePeakIons(ion, index, library).map((s) => ({
        name: moleculeName(library.get(s.moleculeId)),
        adduct: adductLabel(s.adduct),
        origin: moleculeOrigin(library.get(s.moleculeId)) ?? null,
      })),
    }
  }

  registerContextProviders({
    annotations: () => {
      if (runState.value === 'idle' && !ions.value.length) return null
      // Scoring, reranking and new results replace these shallow refs. Hold their
      // current values so a delayed tool call cannot mix two annotation runs.
      const list = ions.value
      const library = molecules.value
      const index = ionById.value
      return {
        count: list.length,
        rows: () => list.map((ion) => toAgentRow(ion, library, index)),
        weights: { ...scoreWeights.value },
        // get_annotation 的面板状态头：与表格筛选/排序解耦（分页读全量 ions）
        panel: () => ({
          summary: summary.value,
          conditions: {
            tolValue: tolValue.value,
            tolUnit: tolUnit.value,
            cutPct: cutPct.value,
            spatialPct: spatialPct.value,
            polarityOverride: polarityOverride.value,
            adductOverrides: { ...adductOverrides.value },
            scoreRatio: { ...scoreRatio.value },
          },
          filters: {
            qLevel: qLevel.value,
            adductFilter: [...adductFilter.value],
            siblingsOnly: siblingsOnly.value,
            moleculeFilter: moleculeFilter.value,
            searchQuery: searchQuery.value,
            sortKey: sortKey.value,
            sortReverse: sortReverse.value,
          },
          visibleRows: rows.value.length,
          runState: runState.value,
          dbInfo: db.value ? { label: db.value.label, count: db.value.count } : null,
          peakStats: peakStats.value,
        }),
        // 还没有行时不给签名：首次注释运行中 runState 已非 idle 但 ions 为空，
        // 记下空签名会在打分完成、行出现时变成「rank 变了」，把整轮后续的
        // get_annotation / by_ranks / 通路扫描全部误判为失效。
        orderSignature: () =>
          list.length ? fnv1a(list.map((ion) => `${ion.id}:${ion.rank}`).join('|')) : undefined,
      }
    },
  })

  onScopeDispose(() => {
    engine.dispose()
    unregisterContextProviders(['annotations'])
    resetResult()
  })

  return {
    // 条件
    acquisition: opts.acquisition,
    context,
    metadataPolarityMissing,
    polarityOverride,
    tolerance,
    tolValue,
    tolUnit,
    spatialPct,
    setSpatialPct,
    scoreRatio,
    scoreRatioValid,
    scoreWeights,
    hasCustomScoreRatio,
    setScoreRatio,
    resetScoreRatio,
    adducts,
    enabledAdducts,
    hasAdductOverrides,
    setAdductEnabled,
    resetAdducts,
    available,
    // 峰
    cutPct,
    peakStats,
    meanState,
    // 注释库
    ...database,
    // 运行与结果
    canStart,
    start,
    blockedReason,
    runState,
    runError,
    ions,
    ionById,
    molecules,
    summary,
    pendingResort,
    resortNow,
    // 表格
    rows,
    qLevel,
    adductFilter,
    adductOptions,
    siblingsOnly,
    moleculeFilter,
    search,
    sortKey,
    sortReverse,
    // 选择与跳转
    selectedIonId,
    selectedMzIndex: opts.selectedMzIndex,
    hoverMoleculeId,
    scrollRequest,
    hiddenJumpId,
    selectIon,
    jumpToIon,
    revealHiddenJump,
    pairRFor,
    computePairOnDemand,
    prioritize,
    exportCsv,
  }
}

export type AnnotationController = ReturnType<typeof useAnnotation>

export const ANNOTATION_KEY: InjectionKey<AnnotationController> = Symbol('annotation')

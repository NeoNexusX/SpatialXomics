import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import AnnotationPanel from '../AnnotationPanel.vue'
import positiveCsv from '@/features/vizworkbench/utils/annotation/__fixtures__/peaks.positive.csv?raw'
import dbCsv from '@/features/vizworkbench/utils/annotation/__fixtures__/annotation-db.csv?raw'
import { parseTestSpectrum } from '@/features/vizworkbench/utils/annotation/__fixtures__/testPeaks'
import { loadStoredDb, saveStoredDb } from '@/features/vizworkbench/utils/annotation/dbStore'
import { captureTurnPage } from '@/features/agent/bridge/analysisContext'
import {
  dataModeRef,
  ionDims,
  meanSpectrumRef,
  mzAxisRef,
  resetZarrSharedState,
} from '@/services/zarr/zarrSharedState'
import type { Acquisition } from '@/features/vizworkbench/types/acquisition'
import { i18n, loadCoreMessages, loadFeatureMessages } from '@/i18n'

vi.mock('@/features/vizworkbench/utils/annotation/dbStore', () => ({
  loadStoredDb: vi.fn(async () => null),
  saveStoredDb: vi.fn(async () => {}),
  clearStoredDb: vi.fn(async () => {}),
  loadPlatformHandle: vi.fn(async () => null),
  savePlatformHandle: vi.fn(async () => {}),
}))

vi.mock('@/services/zarr/ionRead', () => ({
  loadIonMatrixByIndex: async () => {
    const img = new Float32Array(40 * 40)
    for (let i = 0; i < img.length; i++) img[i] = (i % 40) * Math.floor(i / 40)
    return img
  },
}))

vi.stubGlobal(
  'ResizeObserver',
  class {
    observe() {}
    disconnect() {}
  },
)

const acquisition: Acquisition = {
  polarity: 'Positive',
  ionSource: 'MALDI',
  analyzer: 'Q Exactive HF',
  resolvingPower: '',
  resolvingPowerMz: '',
  maldiMatrix: 'DHB (2,5-Dihydroxybenzoic acid)',
  maldiMatrixApplication: '',
  solvent: '70% Methanol (MeOH), 0.1% Trifluoroacetic acid (TFA)',
  spectrumMode: 'centroid',
  storageMode: 'continuous',
}

/** 测试数据当作对齐数据集：平均轴 + 平均谱 */
const spectrum = parseTestSpectrum(positiveCsv)

beforeAll(async () => {
  await Promise.all([
    loadCoreMessages('en'),
    loadFeatureMessages('vizworkbench'),
    loadFeatureMessages('databases'),
  ])
})

beforeEach(() => {
  // 只接管 setTimeout：结果批量刷新和防抖不用真等，worker 和 Promise 仍然走真实调度
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  vi.clearAllMocks()
  vi.mocked(loadStoredDb).mockResolvedValue(null)
  vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected database download'))
  localStorage.clear()
  dataModeRef.value = 'continuous'
  ionDims.value = { width: 40, height: 40 }
  mzAxisRef.value = spectrum.axis
  meanSpectrumRef.value = spectrum.mean
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

afterAll(resetZarrSharedState)

const settle = async () => {
  for (let i = 0; i < 2; i++) {
    await flushPromises()
    await vi.advanceTimersByTimeAsync(220)
  }
}

/** 助手读到的注释行 */
const assistantRows = () => captureTurnPage(undefined).annotations?.rows() ?? null

function mountPanel(runPublicId: string, selectMzIndex = vi.fn()) {
  return mount(AnnotationPanel, {
    props: { expanded: true, runPublicId, acquisition, selectMzIndex, selectedMzIndex: -1 },
    global: { plugins: [i18n], stubs: { SvgIcon: true } },
    attachTo: document.body,
  })
}

async function startAnnotation(wrapper: ReturnType<typeof mountPanel>) {
  const button = wrapper.get('button[aria-label="Start annotation"]')
  if (!button.isVisible()) {
    await wrapper
      .findAll('button')
      .find((b) => b.text().startsWith('Conditions'))!
      .trigger('click')
  }
  await button.trigger('click')
  await settle()
}

/** 点「Choose CSV」并选中文件。选择框的 input 不在页面里，从打开动作里拿到它 */
async function chooseDb(wrapper: ReturnType<typeof mountPanel>) {
  const open = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => {})
  await wrapper
    .findAll('button')
    .find((b) => b.text() === 'Choose CSV')!
    .trigger('click')
  expect(open).toHaveBeenCalledOnce()
  const input = open.mock.contexts[0] as HTMLInputElement
  open.mockRestore()
  const file = new File([dbCsv], 'test-db.csv', { type: 'text/csv' })
  Object.defineProperty(input, 'files', { value: [file] })
  input.dispatchEvent(new Event('change'))
  await settle()
}

describe('AnnotationPanel', () => {
  it('annotates the mean-spectrum peaks after Start, and jumps between ions of a molecule', async () => {
    const selectMzIndex = vi.fn()
    const wrapper = mountPanel('run-1', selectMzIndex)
    // 不点开始不跑
    await settle()
    expect(
      wrapper.get('button[aria-label="Start annotation"]').attributes('disabled'),
    ).toBeDefined()
    expect(assistantRows()).toBeNull()
    expect(globalThis.fetch).not.toHaveBeenCalled()

    // 选择库后仍需点击开始
    await chooseDb(wrapper)
    expect(assistantRows()).toBeNull()

    await startAnnotation(wrapper)
    const text = wrapper.text()
    // 条件：峰来自平均谱；Orbitrap 默认 5 ppm
    expect(text).toContain(`${spectrum.axis.length} / ${spectrum.axis.length} peaks matched`)
    expect(text).toContain('Default 5 ppm (Q Exactive HF)')
    expect(text).toContain('test-db.csv · 31 formulas')
    expect(saveStoredDb).toHaveBeenCalledWith({ fileName: 'test-db.csv', text: dbCsv })
    expect(globalThis.fetch).not.toHaveBeenCalled()
    expect(text).toMatch(/≤10%\s*\d+/)

    // jsdom 里视口高度为 0，虚拟列表只渲染前几行：先搜索
    await wrapper.find('input[placeholder="Search name / formula / m/z"]').setValue('PC 34:1')
    await settle()
    const rows = wrapper.findAll('[data-ion-id]')
    // PC 34:1 的 [M+H]⁺ / [M+Na]⁺ / [M+K]⁺ 各是一行
    expect(rows.length).toBe(3)

    // 点一行：离子图切到它在平均轴上的点
    const row = rows[0]!
    await row.trigger('click')
    expect(selectMzIndex).toHaveBeenCalledTimes(1)
    const first = selectMzIndex.mock.calls[0]![0] as number
    const shown = Number(row.text().match(/\d+\.\d{4}/)![0])
    expect(Math.abs(spectrum.axis[first]! - shown)).toBeLessThan(1e-4)

    // 点同分子的离子标签：跳到另一个峰
    const chip = row.findAll('button').find((b) => /^(H|Na|K)⁺$/.test(b.text()))!
    await chip.trigger('click')
    expect(selectMzIndex).toHaveBeenCalledTimes(2)
    expect(selectMzIndex.mock.calls[1]![0]).not.toBe(first)

    wrapper.unmount()
  })

  // 删减记录（2026-12-03 冗余清理）：
  // - 零强度排除 + 弱峰滑条 → inputs.test（峰裁剪/keptCount）与 pipeline.test 已覆盖
  // - 换库/坏库/清库/恢复 → useAnnotation.db.test 是这层的正主
  // 仅保留面板级独有行为：Start 门控主流程、重开结果不自动跑。

  it('says what is still missing while Start is disabled', async () => {
    vi.mocked(loadStoredDb).mockResolvedValue({ fileName: 'saved-db.csv', text: dbCsv })
    const wrapper = mountPanel('hints')
    await wrapper.setProps({ acquisition: { ...acquisition, polarity: '' } })
    expect(wrapper.text()).toContain('Choose the annotation CSV file to match the peaks')
    await settle()
    expect(wrapper.text()).toContain('Choose the polarity in the conditions first')

    await wrapper.setProps({ acquisition })
    await wrapper.get('input[aria-label="Mass weight"]').setValue('5')
    expect(wrapper.text()).toContain('The three score weights must add up to 10 (now 11)')
    await wrapper.get('input[aria-label="Spatial weight"]').setValue('3')
    expect(wrapper.text()).toContain('Press Start to annotate the peaks')
    wrapper.unmount()
  })

  it('projects original annotation rows even if the live panel resets before the first read', async () => {
    vi.mocked(loadStoredDb).mockResolvedValue({ fileName: 'saved-db.csv', text: dbCsv })
    const wrapper = mountPanel('snapshot')
    await settle()
    await startAnnotation(wrapper)
    const expected = assistantRows()
    expect(expected?.length).toBeGreaterThan(0)
    const page = captureTurnPage(undefined)
    await wrapper.setProps({ acquisition: { ...acquisition, polarity: 'Negative' } })
    await settle()
    expect(assistantRows()).toBeNull()
    expect(page.annotations?.rows()).toEqual(expected)
    wrapper.unmount()
  })

  it('never starts automatically when reopening a result annotated previously', async () => {
    vi.mocked(loadStoredDb).mockResolvedValue({ fileName: 'saved-db.csv', text: dbCsv })
    localStorage.setItem(
      'annotation-settings:run-5',
      JSON.stringify({
        started: true,
        tolValue: 10,
        tolUnit: 'ppm',
        overrides: {},
        polarity: null,
        spatialPct: 20,
      }),
    )
    const wrapper = mountPanel('run-5')
    await settle()
    expect(assistantRows()).toBeNull()
    expect(
      wrapper.get('button[aria-label="Start annotation"]').attributes('disabled'),
    ).toBeUndefined()
    expect(
      (wrapper.get('input[aria-label="Spatial scoring"]').element as HTMLInputElement).value,
    ).toBe('20')
    await startAnnotation(wrapper)
    expect(assistantRows()!.length).toBeGreaterThan(0)
    wrapper.unmount()
  })
})

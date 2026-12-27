import { enableAutoUnmount, mount } from '@vue/test-utils'
import { afterEach, beforeAll, expect, it } from 'vitest'
import { ref, type Ref } from 'vue'
import { useROI, type RoiState } from '@/features/vizworkbench/composables/useROI'
import { useRoiCollect } from '@/features/vizworkbench/composables/useRoiCollect'
import type { RoiEditor } from '@/features/vizworkbench/composables/useRoiEditor'
import type { Region, RegionGrid } from '@/features/vizworkbench/utils/region'
import ConfirmDialog from '@/shared/components/ConfirmDialog.vue'
import { i18n, loadCoreMessages, loadFeatureMessages } from '@/i18n'
import ROIPanel from '../ROIPanel.vue'

beforeAll(() => Promise.all([loadCoreMessages('en'), loadFeatureMessages('vizworkbench')]))
enableAutoUnmount(afterEach)

/** ROI state on a `width` × 1 grid. */
function roiState(matrix: Readonly<Ref<Float32Array | null>>, width: number) {
  return useROI(matrix, ref<RegionGrid>({ runPublicId: '', shape: [1, width] }))
}

function collectFrom(
  editor: RoiEditor,
  matrix: Ref<Float32Array | null>,
  acquired: Uint8Array | null,
  available = true,
) {
  return useRoiCollect(editor, {
    matrix,
    acquired: ref(acquired),
    image: ref(100),
    available: ref(available),
    loading: ref(false),
  })
}

function mountPanel(state: RoiState, collect = collectFrom(state.editor, ref(null), null)) {
  const panel = mount(ROIPanel, {
    props: { state, collect, regions: [...state.confirmedROIs] },
    global: { plugins: [i18n], stubs: { SvgIcon: true } },
  })
  const button = (label: string) => panel.findAll('button').find((item) => item.text() === label)!
  return { panel, button }
}

function stageRectangle(editor: RoiEditor, x0: number, x1: number) {
  editor.stageShape({ type: 'rectangle', rect: { x0, x1, y0: 0, y1: 0 }, path: [] })
}

it('clears saved ROIs and the draft only after confirming Clear all', async () => {
  const state = roiState(ref(new Float32Array([1, 2])), 2)
  stageRectangle(state.editor, 0, 0)
  state.editor.confirmShape()
  state.saveDraft()
  stageRectangle(state.editor, 1, 1)
  state.editor.confirmShape()

  const { panel, button } = mountPanel(state)
  const clear = button('Clear all')
  await clear.trigger('click')
  const dialog = panel.getComponent(ConfirmDialog)
  expect(dialog.text()).toContain('Clear all ROIs?')

  await dialog.get('.modal-action button').trigger('click')
  expect(panel.findComponent(ConfirmDialog).exists()).toBe(false)
  expect(state.confirmedROIs).toHaveLength(1)
  expect(state.editor.previewCount).toBe(1)

  await clear.trigger('click')
  await panel.getComponent(ConfirmDialog).get('.modal-action .btn-error').trigger('click')
  expect(panel.findComponent(ConfirmDialog).exists()).toBe(false)
  expect(state.confirmedROIs).toHaveLength(0)
  expect(state.editor.hasDraft).toBe(false)
})

// 删减记录（2026-12-03 冗余清理）：
// - Intersect/Subtract/已存 ROI 作操作数 + undo/redo 的按钮层用例 → useRoiEditor.test 已覆盖同一套布尔运算
// - 无像素 collect 选项禁用、多离子下 Collect 禁用 → 薄布线（available/空掩码旗标直传）
// 保留面板级独有行为：Clear-all 确认框、聚类标签图替换后保留所选、collect UI 集成。

it('keeps the selected cluster mask when a new result replaces the label map', async () => {
  const state = roiState(ref(new Float32Array(4).fill(1)), 4)
  const { panel, button } = mountPanel(state)
  const cluster: Region = {
    id: 'kmeans:1:0',
    kind: 'kmeans',
    clusterId: 0,
    labels: Int32Array.of(0, -1, 1, 0),
    label: 'Cluster 0',
    color: '#abc',
    grid: { runPublicId: '', shape: [1, 4] },
  }
  await panel.setProps({ regions: [cluster] })
  const select = panel.get<HTMLSelectElement>('select[aria-label="Use an existing region"]')
  await select.setValue(cluster.id)
  expect(state.editor.previewMask).toBeNull()
  expect(Array.from(state.editor.shapeMask!)).toEqual([1, 0, 0, 1])

  const nextCluster = { ...cluster, id: 'kmeans:2:0', labels: Int32Array.of(1, 0, 0, -1) }
  await panel.setProps({ regions: [nextCluster] })
  expect(select.element.value).toBe(cluster.id)
  expect(select.get('option:checked').text()).toContain('previous result')
  await button('Confirm shape').trigger('click')
  expect(select.find(`option[value="${cluster.id}"]`).exists()).toBe(false)
  expect(Array.from(state.editor.previewMask!)).toEqual([1, 0, 0, 1])

  await button('Undo').trigger('click')
  expect(state.editor.previewMask).toBeNull()
  await button('Redo').trigger('click')
  await button('Save ROI').trigger('click')
  expect(Array.from(state.confirmedROIs[0]!.mask)).toEqual([1, 0, 0, 1])
})

it('collects the signal pixels of the current image into a named ROI', async () => {
  const matrix = ref<Float32Array | null>(Float32Array.of(5, 0, 2, 0))
  const state = roiState(matrix, 4)
  // A saved ROI keeps the region select on screen while collecting.
  stageRectangle(state.editor, 3, 3)
  state.editor.confirmShape()
  state.saveDraft()
  const collect = collectFrom(state.editor, matrix, Uint8Array.of(1, 1, 1, 0))
  const { panel, button } = mountPanel(state, collect)

  await panel.get('button[aria-label="Collect"]').trigger('click')
  expect(panel.get('[data-testid="roi-collect-source"]').text()).toBe('m/z 100.0000')
  const options = panel.findAll('[role="group"][aria-label="Collect"] button')
  expect(options.map((option) => option.get('.font-mono').text())).toEqual(['2', '1', '3'])
  expect(options[2]!.text()).toContain('All acquired')
  const signal = options[0]!

  await signal.trigger('click')
  expect(signal.attributes('aria-pressed')).toBe('true')
  const select = panel.get<HTMLSelectElement>('select[aria-label="Use an existing region"]')
  expect(select.element.value).toBe('')
  expect(select.text()).not.toContain('previous result')

  await button('Confirm shape').trigger('click')
  await button('Save ROI').trigger('click')
  const roi = state.confirmedROIs[1]!
  expect(roi).toMatchObject({ type: 'collect', label: '100.0000 Signal' })
  expect(Array.from(roi.mask)).toEqual([1, 0, 1, 0])
  expect(panel.findAll('.card-tag').map((tag) => tag.text())).toEqual(['Rect', 'Collect'])
})

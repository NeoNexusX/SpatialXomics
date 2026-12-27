import { beforeAll, describe, expect, it, vi, beforeEach } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'

const { showToast, patchFileMetadata } = vi.hoisted(() => ({
  showToast: vi.fn(),
  patchFileMetadata: vi.fn(),
}))

vi.mock('@/shared/composables/useToast', () => ({
  useToast: () => ({ showToast }),
}))

vi.mock('@/features/datasets/api/datasetApi', () => ({
  patchFileMetadata,
}))

import FileMetadataDialog from '../FileMetadataDialog.vue'
import type { File } from '@/features/datasets/types/dataset'
import { i18n, loadCoreMessages, loadFeatureMessages } from '@/i18n'

const PUBLIC_ID = 'qW3rT5yU7iO9pA1s'

const dataset = {
  publicId: PUBLIC_ID,
  imagePath: 'images/file_7/',
  name: 'kidney',
  submitTime: '2026-09-10T00:00:00',
  submitter: 'u',
  status: 'completed',
  isPublic: true,
  organism: 'Mouse',
  polarity: 'Positive',
  ionSource: 'MALDI',
  analyzer: 'TOF',
  pixelSizeHorizontal: 50,
  pixelSizeVertical: 50,
  resolvingPower: 140000,
  mz: 200,
  spectrumMode: 'profile',
  storageMode: 'processed',
} as File

const savedFile = {
  public_id: PUBLIC_ID,
  filename: 'kidney.imzML',
  status: 'completed',
  uploaded_at: '2026-09-10T00:00:00',
  is_public: true,
}

const mountDialog = (open = false) =>
  mount(FileMetadataDialog, {
    props: { open, dataset },
    global: { plugins: [i18n], stubs: { SvgIcon: true } },
  })

async function openDialog(): Promise<VueWrapper> {
  const wrapper = mountDialog(false)
  await wrapper.setProps({ open: true })
  await nextTick()
  return wrapper
}

function findSaveButton(wrapper: VueWrapper) {
  return wrapper.findAll('button').find((b) => b.text().includes('Save Changes'))!
}

async function save(wrapper: VueWrapper) {
  await findSaveButton(wrapper).trigger('click')
  await flushPromises()
}

// 组件模板用 $t：挂载时装上 i18n 实例，并预先加载英文语言包（断言保持英文原文）
beforeAll(() =>
  Promise.all([
    loadCoreMessages('en'),
    loadFeatureMessages('datasets'),
    loadFeatureMessages('upload'),
  ]),
)

describe('FileMetadataDialog', () => {
  beforeEach(() => {
    showToast.mockClear()
    patchFileMetadata.mockReset()
    patchFileMetadata.mockResolvedValue(savedFile)
  })

  // 删减记录（2026-12-03 冗余清理）：关闭态回归、预填/初始化时机、只读字段省略、
  // 溶剂编辑器存在、Fields changed 计数+Reset、溶剂混合条目等布线例已删——
  // 预填/脏检查/取消与 E2E datasets.spec 编辑弹窗用例正面重叠，
  // 溶剂组装语义归 SolventPicker.test。保留表单校验与保存竞态。

  it('keeps scientific casing, Greek letters, spaces and symbols when custom text loses focus', async () => {
    const wrapper = await openDialog()
    const value = 'α-Tissue, pH 7.4; MALDI-2 + timsTOF fleX (37 °C, 5 µm)'
    const input = wrapper.get('[data-field="organism"] input')
    await input.setValue(value)
    await input.trigger('blur')
    expect(wrapper.get('[data-field="organism"] select').element).toHaveProperty('value', 'Other')
    await save(wrapper)
    expect(patchFileMetadata).toHaveBeenCalledWith(PUBLIC_ID, { organism: value })
  })

  it('accepts 128 characters after blur without the old 50-character limit', async () => {
    const wrapper = await openDialog()
    const input = wrapper.get('[data-field="organism"] input')
    await input.setValue('α'.repeat(128))
    await input.trigger('blur')
    expect(findSaveButton(wrapper).attributes('disabled')).toBeUndefined()
    await save(wrapper)
    expect(patchFileMetadata).toHaveBeenCalledWith(PUBLIC_ID, { organism: 'α'.repeat(128) })
  })

  it('names the unsupported characters once and blocks saving', async () => {
    const wrapper = await openDialog()
    await wrapper.get('[data-field="organism"] input').setValue('小鼠 kidney')
    const field = wrapper.get('[data-field="organism"]').text()
    expect(field.match(/English characters only\. Not supported: 小, 鼠/g)).toHaveLength(1)
    expect(findSaveButton(wrapper).attributes('disabled')).toBeDefined()
    await save(wrapper)
    expect(patchFileMetadata).not.toHaveBeenCalled()
  })

  it('names symbols the file name cannot take and blocks saving', async () => {
    const wrapper = await openDialog()
    await wrapper.get('[data-field="organism"] input').setValue('5% agar/gel')
    const field = wrapper.get('[data-field="organism"]').text()
    expect(field.match(/Symbols not allowed: % \//g)).toHaveLength(1)
    expect(findSaveButton(wrapper).attributes('disabled')).toBeDefined()
  })

  it('replaces full-width punctuation, curly quotes and dashes', async () => {
    const wrapper = await openDialog()
    await wrapper.get('[data-field="condition"] select').setValue('Other')
    const text = wrapper.get('[data-field="condition"] input')
    await text.setValue('Alzheimer’s（APP/PS1）– 6 months')
    await save(wrapper)
    expect(patchFileMetadata).toHaveBeenCalledWith(PUBLIC_ID, {
      condition: "Alzheimer's(APP/PS1)- 6 months",
    })
  })

  it('clears custom text and selected vocabulary fields without submitting the Other placeholder', async () => {
    const wrapper = await openDialog()
    await wrapper.get('[data-field="organism"] input').setValue('')
    expect(wrapper.get('[data-field="organism"] input').element).toHaveProperty('value', '')
    await wrapper.get('[data-field="polarity"] select').setValue('')
    await wrapper.get('[data-field="analyzer"] select').setValue('Other')
    await wrapper.get('[data-field="analyzer"] input').setValue('custom FTICR + α')
    await save(wrapper)
    expect(patchFileMetadata).toHaveBeenCalledWith(PUBLIC_ID, {
      organism: '',
      polarity: '',
      analyzer: 'custom FTICR + α',
    })
  })

  it('keeps the editing baseline during a background refresh and resets it for another file', async () => {
    const wrapper = await openDialog()
    await wrapper.get('[data-field="mz"] input').setValue('400')
    await wrapper.setProps({ dataset: { ...dataset, organism: 'Background update' } })
    await save(wrapper)
    expect(patchFileMetadata).toHaveBeenCalledWith(PUBLIC_ID, { mz: 400 })

    await wrapper.setProps({ dataset: { ...dataset, publicId: 'AnotherDataset01', mz: 600 } })
    expect(wrapper.get('[data-field="mz"] input').element).toHaveProperty('value', '600')
    expect(findSaveButton(wrapper).attributes('disabled')).toBeDefined()
  })

  it('locks inputs and closing while saving, then emits the mapped server result', async () => {
    let resolveSave!: (value: typeof savedFile) => void
    patchFileMetadata.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveSave = resolve
        }),
    )
    const wrapper = await openDialog()
    await wrapper.get('[data-field="mz"] input').setValue('400')
    await findSaveButton(wrapper).trigger('click')
    expect(wrapper.get('[data-field="mz"] input').element.matches(':disabled')).toBe(true)
    expect(wrapper.get('[data-field="polarity"] select').element.matches(':disabled')).toBe(true)
    await findSaveButton(wrapper).trigger('click')
    await wrapper.get('dialog').trigger('keydown', { key: 'Escape' })
    await wrapper.get('.modal-backdrop').trigger('click')
    expect(wrapper.emitted('close')).toBeUndefined()
    expect(patchFileMetadata).toHaveBeenCalledTimes(1)

    resolveSave({ ...savedFile, mz: 400 } as typeof savedFile)
    await flushPromises()
    expect(wrapper.emitted('saved')?.[0]?.[0]).toMatchObject({ publicId: PUBLIC_ID, mz: 400 })
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('sends only the one instrument field the user changed', async () => {
    const wrapper = await openDialog()

    await wrapper.find('[data-field="mz"] input').setValue('500')
    await nextTick()
    expect(findSaveButton(wrapper).attributes('disabled')).toBeUndefined()

    await save(wrapper)

    expect(patchFileMetadata).toHaveBeenCalledTimes(1)
    expect(patchFileMetadata).toHaveBeenCalledWith(PUBLIC_ID, { mz: 500 })
    expect(Object.keys(patchFileMetadata.mock.calls[0]![1])).toEqual(['mz'])
  })

  it('sends 0, not null, when a numeric field is cleared', async () => {
    const wrapper = await openDialog()

    await wrapper.find('[data-field="pixel_size_horizontal"] input').setValue('')
    await nextTick()

    await save(wrapper)

    expect(patchFileMetadata).toHaveBeenCalledWith(PUBLIC_ID, { pixel_size_horizontal: 0 })
    expect(patchFileMetadata.mock.calls[0]![1]).not.toHaveProperty('pixel_size_horizontal', null)
  })

  it('shows the real stored value and keeps the dialog open when the server changes numeric precision', async () => {
    patchFileMetadata.mockResolvedValueOnce({ ...savedFile, resolving_power: 140000 })
    const wrapper = await openDialog()
    await wrapper.get('[data-field="resolving_power"] input').setValue('140000.5')
    await save(wrapper)

    expect(patchFileMetadata).toHaveBeenCalledWith(PUBLIC_ID, { resolving_power: 140000.5 })
    expect(wrapper.emitted('saved')?.[0]?.[0]).toMatchObject({ resolvingPower: 140000 })
    expect(wrapper.emitted('close')).toBeUndefined()
    expect(wrapper.get('[role="alert"]').text()).toContain('140000.5 → 140000')
    expect(wrapper.get('[data-field="resolving_power"] input').element).toHaveProperty(
      'value',
      '140000',
    )
    expect(findSaveButton(wrapper).attributes('disabled')).toBeDefined()
    expect(showToast).toHaveBeenCalledWith(expect.stringContaining('server adjusted'), 'warning')

    await wrapper.get('[data-field="resolving_power"] input').setValue('140001')
    patchFileMetadata.mockResolvedValueOnce({ ...savedFile, resolving_power: 140001 })
    await save(wrapper)
    expect(patchFileMetadata).toHaveBeenLastCalledWith(PUBLIC_ID, { resolving_power: 140001 })
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('blocks saving a negative number and shows the error on that field', async () => {
    const wrapper = await openDialog()

    await wrapper.find('[data-field="mz"] input').setValue('-1')
    await nextTick()

    expect(wrapper.find('[data-field="mz"]').text()).toContain(
      'Must be a number greater than or equal to 0.',
    )
    expect(findSaveButton(wrapper).attributes('disabled')).toBeDefined()

    await save(wrapper)
    expect(patchFileMetadata).not.toHaveBeenCalled()
  })

  it('blocks saving a string longer than 128 characters and shows the error on that field', async () => {
    const wrapper = await openDialog()

    await wrapper.find('[data-field="organism"] input').setValue('A'.repeat(129))
    await nextTick()

    expect(wrapper.find('[data-field="organism"]').text()).toContain(
      'Must be at most 128 characters.',
    )
    expect(findSaveButton(wrapper).attributes('disabled')).toBeDefined()

    await save(wrapper)
    expect(patchFileMetadata).not.toHaveBeenCalled()
  })

  it('maps a backend 422 detail loc onto the corresponding field', async () => {
    patchFileMetadata.mockRejectedValueOnce({
      response: {
        status: 422,
        data: {
          detail: [
            {
              loc: ['body', 'mz'],
              msg: 'Input should be greater than or equal to 0',
              type: 'greater_than_equal',
            },
          ],
        },
      },
    })
    const wrapper = await openDialog()

    await wrapper.find('[data-field="mz"] input').setValue('5')
    await nextTick()
    await save(wrapper)

    expect(patchFileMetadata).toHaveBeenCalledWith(PUBLIC_ID, { mz: 5 })
    expect(wrapper.find('[data-field="mz"]').text()).toContain(
      'Must be a number greater than or equal to 0.',
    )
    expect(showToast).toHaveBeenCalledWith(
      'Some fields are invalid. Please check the highlighted fields.',
      'error',
    )

    await wrapper.get('[data-field="organism"] input').setValue('Rat')
    expect(wrapper.get('[data-field="mz"] input').attributes('aria-invalid')).toBe('true')
    expect(findSaveButton(wrapper).attributes('disabled')).toBeDefined()
    expect(wrapper.emitted('close')).toBeUndefined()

    await wrapper.get('[data-field="mz"] input').setValue('500')
    expect(wrapper.get('[data-field="mz"] input').attributes('aria-invalid')).toBe('false')
    await save(wrapper)
    expect(patchFileMetadata).toHaveBeenLastCalledWith(PUBLIC_ID, { organism: 'Rat', mz: 500 })
  })

  it('does not close a newly opened dataset when an earlier save finishes', async () => {
    let resolveSave!: (value: typeof savedFile) => void
    patchFileMetadata.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveSave = resolve
        }),
    )
    const wrapper = await openDialog()
    await wrapper.get('[data-field="mz"] input').setValue('400')
    await findSaveButton(wrapper).trigger('click')
    await wrapper.setProps({ dataset: { ...dataset, publicId: 'AnotherDataset01', mz: 600 } })
    resolveSave(savedFile)
    await flushPromises()
    expect(wrapper.emitted('saved')?.[0]?.[0]).toMatchObject({ publicId: PUBLIC_ID })
    expect(wrapper.emitted('close')).toBeUndefined()
    expect(wrapper.get('[data-field="mz"] input').element).toHaveProperty('value', '600')
  })

  // 非持有者保存时后端 403 / "permission denied"，原文对用户没有信息量
  it('turns a permission-denied save failure into a readable message', async () => {
    patchFileMetadata.mockRejectedValueOnce({
      response: { status: 403, data: { detail: 'Permission denied' } },
    })
    const wrapper = await openDialog()

    await wrapper.find('[data-field="organism"] input').setValue('Rat')
    await nextTick()

    await save(wrapper)

    expect(patchFileMetadata).toHaveBeenCalledWith(PUBLIC_ID, { organism: 'Rat' })
    expect(showToast).toHaveBeenCalledWith(
      'You do not own this dataset, so you cannot modify it.',
      'error',
    )
  })
})

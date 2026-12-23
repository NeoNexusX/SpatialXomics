import { beforeAll, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import ConfirmDialog from '../ConfirmDialog.vue'
import { i18n, loadCoreMessages } from '@/i18n'

beforeAll(() => loadCoreMessages('en'))

const mountDialog = (loading = false) =>
  mount(ConfirmDialog, {
    props: { open: true, title: 'Delete', loading },
    global: { plugins: [i18n] },
  })

describe('ConfirmDialog', () => {
  it('cancels once per click on the backdrop', async () => {
    const dialog = mountDialog()
    await dialog.find('.modal-backdrop button').trigger('click')
    expect(dialog.emitted('cancel')).toHaveLength(1)
  })

  it('cannot be dismissed while the action is running', async () => {
    const dialog = mountDialog(true)
    await dialog.find('.modal-backdrop button').trigger('click')
    expect(dialog.emitted('cancel')).toBeUndefined()
  })
})

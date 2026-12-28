import { mount } from '@vue/test-utils'
import { beforeAll, describe, expect, it } from 'vitest'
import { i18n, loadCoreMessages } from '@/i18n'
import FilterMenu, { type FilterField, type FilterValues } from '../FilterMenu.vue'

const NAME: FilterField = { key: 'name', label: 'Name' }
const ORGANISM: FilterField = { key: 'organism', label: 'Organism', options: ['Mouse'] }
const OWNER: FilterField = { key: 'owner', label: 'Owner' }

const mountMenu = (fields: FilterField[]) =>
  mount(FilterMenu, {
    props: { fields, labelOf: (value: string) => value },
    global: { plugins: [i18n], stubs: { teleport: true, TagInput: true, SvgIcon: true } },
  })

type Menu = ReturnType<typeof mountMenu>
const click = (menu: Menu, label: string) =>
  menu
    .findAll('button')
    .find((b) => b.text() === label)!
    .trigger('click')
const applied = (menu: Menu) => menu.emitted<[FilterValues]>('apply')!.map(([values]) => values)

beforeAll(() => loadCoreMessages('en'))

describe('FilterMenu', () => {
  it('applies every visible field and leaves the unset ones blank', async () => {
    const menu = mountMenu([NAME, ORGANISM, OWNER])
    await menu.find('[placeholder="Owner"]').setValue('lyk')
    await click(menu, 'Apply')

    expect(applied(menu)).toEqual([{ name: '', organism: [], owner: 'lyk' }])
  })

  it('does not change values that were already applied while editing', async () => {
    const menu = mountMenu([NAME])
    await menu.find('[placeholder="Name"]').setValue('kidney')
    await click(menu, 'Apply')
    await menu.find('[placeholder="Name"]').setValue('brain')

    expect(applied(menu)).toEqual([{ name: 'kidney' }])
  })

  it('drops a field that was hidden after being filled in', async () => {
    const menu = mountMenu([NAME, OWNER])
    await menu.find('[placeholder="Owner"]').setValue('lyk')
    await menu.setProps({ fields: [NAME] })
    await click(menu, 'Apply')
    expect(applied(menu)).toEqual([{ name: '' }])

    // 重新显示时也不能带着没生效的旧值
    await menu.setProps({ fields: [NAME, OWNER] })
    expect((menu.find('[placeholder="Owner"]').element as HTMLInputElement).value).toBe('')
  })

  it('reset clears everything and applies the blank values', async () => {
    const menu = mountMenu([NAME, ORGANISM])
    await menu.find('[placeholder="Name"]').setValue('kidney')
    await click(menu, 'Reset')

    expect(applied(menu)).toEqual([{ name: '', organism: [] }])
    expect((menu.find('[placeholder="Name"]').element as HTMLInputElement).value).toBe('')
  })
})

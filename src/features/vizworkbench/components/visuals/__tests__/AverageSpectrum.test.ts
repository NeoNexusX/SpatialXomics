import { beforeAll, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { mount } from '@vue/test-utils'
import { i18n, loadCoreMessages, loadFeatureMessages } from '@/i18n'
import AverageSpectrum from '../AverageSpectrum.vue'

const grid = { x: 54, y: 22, width: 660, height: 100 }
const chart = vi.hoisted(() => ({
  setOption: vi.fn(),
  on: vi.fn(),
  dispose: vi.fn(),
  getWidth: () => 800,
  convertToPixel: () => 300,
  getModel: () => ({ getComponent: () => ({ coordinateSystem: { getRect: () => grid } }) }),
}))
vi.mock('echarts/core', async (original) => {
  const echarts = await original<typeof import('echarts/core')>()
  // jsdom 没有画布，量不了文字宽度
  const format = { ...echarts.format, getTextRect: () => ({ width: 0 }) }
  return { ...echarts, format, init: () => chart }
})

beforeAll(() => Promise.all([loadCoreMessages('en'), loadFeatureMessages('vizworkbench')]))

it('shows m/z and hovered intensity with 8 decimals and leaves round ticks alone', async () => {
  const wrapper = mount(AverageSpectrum, {
    props: {
      chartData: [
        [101.40777405901754, 5],
        [416.03489735625334, 7],
        [1896.8404503632482, 3],
      ],
      selectedMz: 478.76700314667255,
      selectedMzIndex: 1,
      loading: false,
      error: null,
      dataMode: 'continuous',
    },
    global: { plugins: [i18n], stubs: { SvgIcon: true } },
  })
  await nextTick()
  const option = chart.setOption.mock.calls[0]![0]
  const { graphic } = chart.setOption.mock.calls[1]![0]

  expect(graphic[1].style.text).toBe('478.76700315')
  const tooltip = (intensity: number) =>
    option.tooltip.formatter([{ data: [416.03489735625334, intensity] }])
  expect(tooltip(763.7850341796875)).toContain('>416.03489736<')
  expect(tooltip(763.7850341796875)).toContain('>763.78503418<')
  // TIC 归一化后的小强度不能显示成 0
  expect(tooltip(3.4e-9)).toContain('>3.40000000e-9<')
  expect(tooltip(0)).toContain('>0.00000000<')
  const ticks = [101.40777405901754, 200, 478.5, 1200, 1896.8404503632482]
  expect(ticks.map(option.xAxis.axisLabel.formatter)).toEqual([
    '101.40777406',
    '200',
    '478.5',
    '1,200',
    '1,896.84045036',
  ])
  wrapper.unmount()
})

import { afterEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref, type Ref } from 'vue'
import { mzAxisRef, resetZarrSharedState, setZarrStore } from '@/services/zarr/zarrSharedState'
import type { Region, RegionGrid } from '@/features/vizworkbench/utils/region'
import { useRegionComparison } from '../useRegionComparison'

const GRID: RegionGrid = { runPublicId: 'test-run', shape: [2, 2] }

function makeRoi(id: string, name: string, mask = Uint8Array.of(1, 0, 0, 0)): Region {
  return { id, kind: 'roi', label: name, color: 'rgb(86,180,233)', grid: GRID, mask }
}

function setup(regions: Ref<Region[]>, grid = ref(GRID)) {
  let api!: ReturnType<typeof useRegionComparison>
  // onScopeDispose 在无活动 scope 时会告警，套一层 effectScope 消掉
  effectScope().run(() => {
    api = useRegionComparison({ regions, grid, dataMode: ref(null) })
  })
  return api
}

describe('useRegionComparison · ROI masks', () => {
  it('allows comparing one ROI against another', () => {
    const api = setup(ref([makeRoi('roi-1', 'tumor'), makeRoi('roi-2', 'normal')]))

    api.groups.a = ['roi-1']
    api.groups.b = ['roi-2']
    expect(api.canCompare).toBe(true)

    // 同一区域不能同时进 A/B 两组（与 ROI / KMeans 一致的规则）
    api.groups.b = ['roi-1']
    expect(api.canCompare).toBe(false)
  })

  it('drops selections of removed ROIs instead of keeping stale ids', async () => {
    const regions = ref<Region[]>([makeRoi('roi-1', 'tumor'), makeRoi('roi-2', 'normal')])
    const api = setup(regions)

    api.groups.a = ['roi-1']
    api.groups.b = ['roi-2']

    // 删除一个 ROI 后，指向它的选择应被清理；未删除的保留
    regions.value = regions.value.filter((region) => region.id !== 'roi-1')
    await nextTick()
    expect(api.groups.a).toEqual([])
    expect(api.groups.b).toEqual(['roi-2'])
  })

  describe('scanning', () => {
    afterEach(() => {
      setZarrStore(null)
      resetZarrSharedState()
    })

    /** 一个箱：A 的强度和为 sumA，B 为 sumB；有信号的一边算 2 个像素 */
    const stats = (sumA: number, sumB: number) => ({
      mz: Float64Array.of(100),
      sum: [Float64Array.of(sumA), Float64Array.of(sumB)],
      count: [Int32Array.of(sumA > 0 ? 2 : 0), Int32Array.of(sumB > 0 ? 2 : 0)],
      pixelCount: [2, 2],
    })

    type Options = { signal: AbortSignal; confirm: (estimate: { bytes: number }) => unknown }

    function installStore(scan: (options: Options) => Promise<unknown> = async () => stats(2, 0)) {
      setZarrStore({
        spatialShape: GRID.shape,
        compareRegions: (_rasters: unknown, options: Options) => scan(options),
      } as never)
      mzAxisRef.value = Float64Array.of(100)
    }

    async function compared(regions: Ref<Region[]>) {
      installStore()
      const api = setup(regions)
      api.groups.a = ['a']
      api.groups.b = ['b']
      await api.compare()
      expect(api.results).toHaveLength(1)
      return api
    }

    it('does not let an abandoned scan overwrite the comparison that replaced it', async () => {
      const scans: { finish: (result: unknown) => void; signal: AbortSignal }[] = []
      installStore(({ signal }) => new Promise((finish) => scans.push({ finish, signal })))
      const api = setup(ref([makeRoi('a', 'A'), makeRoi('b', 'B')]))
      api.groups.a = ['a']
      api.groups.b = ['b']

      const abandoned = api.compare()
      await vi.waitFor(() => expect(scans).toHaveLength(1))
      api.cancel()
      const current = api.compare()
      await vi.waitFor(() => expect(scans).toHaveLength(2))
      // 取消会中止那次比较的请求
      expect(scans[0]!.signal.aborted).toBe(true)
      expect(scans[1]!.signal.aborted).toBe(false)

      scans[0]!.finish(stats(9, 9))
      await abandoned
      expect(api.results).toEqual([])
      expect(api.comparing).toBe(true)

      scans[1]!.finish(stats(2, 0))
      await current
      expect(api.results).toHaveLength(1)
      expect(api.comparing).toBe(false)
    })

    it('waits for the user before a large download, and cancelling declines it', async () => {
      const downloaded: boolean[] = []
      installStore(async ({ confirm, signal }) => {
        await confirm({ bytes: 3 * 1024 ** 3 })
        downloaded.push(!signal.aborted)
        return stats(2, 0)
      })
      const api = setup(ref([makeRoi('a', 'A'), makeRoi('b', 'B')]))
      api.groups.a = ['a']
      api.groups.b = ['b']

      const first = api.compare()
      await vi.waitFor(() => expect(api.awaitingConfirm).toBe(true))
      expect(api.downloadBytes).toBe(3 * 1024 ** 3)
      api.confirmDownload()
      await first
      expect(downloaded).toEqual([true])
      expect(api.results).toHaveLength(1)

      const second = api.compare()
      await vi.waitFor(() => expect(api.awaitingConfirm).toBe(true))
      api.cancel()
      await second
      expect(downloaded).toEqual([true, false])
      expect(api.awaitingConfirm).toBe(false)
      expect(api.comparing).toBe(false)
    })

    it('drops the results once a compared region is gone, but not for other regions', async () => {
      const regions = ref([makeRoi('a', 'A'), makeRoi('b', 'B'), makeRoi('c', 'C')])
      const api = await compared(regions)

      regions.value = regions.value.filter((region) => region.id !== 'c')
      await nextTick()
      expect(api.results).toHaveLength(1)

      regions.value = regions.value.filter((region) => region.id !== 'a')
      await nextTick()
      expect(api.results).toEqual([])
      expect(api.scannedCount).toBe(0)
    })
  })
})

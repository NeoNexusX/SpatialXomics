export const zarrLimits = {
  maxConcurrency: 128,
  chunkCacheMB: 512,
  workerCount: 2,
  ionReadWindow: 8,
  scanWindow: 64,
  maxRetries: 2,
} as const

// Per page. The byte budget covers decoded chunks only, never preallocated.
export const zarrDefaults = {
  maxConcurrency: 64,
  backgroundConcurrency: 32,
  chunkCacheMB: zarrLimits.chunkCacheMB,
  scanWindow: 16,
  ionReadWindow: zarrLimits.ionReadWindow,
  workerCount: zarrLimits.workerCount,
  initialLoadTimeoutMs: 45000,
  metadataTimeoutMs: 5000,
  interactiveTimeoutMs: 15000,
  backgroundTimeoutMs: 30000,
  maxRetries: zarrLimits.maxRetries,
}

export type ZarrConfig = Record<keyof typeof zarrDefaults, number>

export function zarrSettings(input?: Partial<ZarrConfig>): ZarrConfig {
  const result: ZarrConfig = { ...zarrDefaults }
  for (const key of Object.keys(result) as (keyof ZarrConfig)[]) {
    const value = input?.[key]
    if (value == null || !Number.isSafeInteger(value) || value < (key === 'maxRetries' ? 0 : 1))
      continue
    const limit =
      key in zarrLimits ? zarrLimits[key as keyof typeof zarrLimits] : Math.floor(2147483647 / 4)
    result[key] = Math.min(value, limit)
  }
  result.backgroundConcurrency = Math.min(result.backgroundConcurrency, result.maxConcurrency)
  return result
}

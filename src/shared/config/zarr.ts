export const zarrLimits = {
  maxConcurrency: 128,
  chunkCacheMB: 512,
  workerCount: 2,
  ionReadWindow: 8,
  scanWindow: 64,
  maxRetries: 2,
} as const

// Older deployments can still serve the original 5–15 s timeout settings.
const MIN_TIMEOUT_MS = 20_000

// Per page. The byte budget covers decoded chunks only, never preallocated.
export const zarrDefaults = {
  maxConcurrency: 64,
  backgroundConcurrency: 32,
  chunkCacheMB: zarrLimits.chunkCacheMB,
  scanWindow: 16,
  ionReadWindow: zarrLimits.ionReadWindow,
  workerCount: zarrLimits.workerCount,
  // Allow three stalled 35 s attempts plus backoff and other first-image reads.
  initialLoadTimeoutMs: 120_000,
  metadataTimeoutMs: 35_000,
  interactiveTimeoutMs: 35_000,
  backgroundTimeoutMs: 45_000,
  meanSpectrumTimeoutMs: 35_000,
  umapTimeoutMs: 35_000,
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
    const minimum = key.endsWith('TimeoutMs') ? MIN_TIMEOUT_MS : 0
    result[key] = Math.max(minimum, Math.min(value, limit))
  }
  result.backgroundConcurrency = Math.min(result.backgroundConcurrency, result.maxConcurrency)
  return result
}

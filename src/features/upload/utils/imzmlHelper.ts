export function formatSpeed(bytesPerSec: number): string {
  if (bytesPerSec < 1024) return `${bytesPerSec.toFixed(1)} B/s`
  if (bytesPerSec < 1048576) return `${(bytesPerSec / 1024).toFixed(1)} KB/s`
  return `${(bytesPerSec / 1048576).toFixed(1)} MB/s`
}

/** 「剩余时间算不出来」的哨兵值。压缩 worker 里没有 i18n，由 UploadProgressPanel 换成译文 */
export const ETA_CALCULATING = 'Calculating...'

export function formatETA(seconds: number): string {
  if (seconds <= 0 || !isFinite(seconds)) return ETA_CALCULATING
  if (seconds > 3600) return '>1h'
  const m = Math.floor(seconds / 60)
  const s = Math.round(seconds % 60)
  return `${m}m ${s}s`
}

export class ProgressTracker {
  private lastReportTime = Date.now()
  private lastLoaded = 0
  private speed = 0

  update(loaded: number, total: number) {
    const now = Date.now()
    const dt = (now - this.lastReportTime) / 1000
    if (dt >= 0.5) {
      this.speed = (loaded - this.lastLoaded) / dt
      this.lastReportTime = now
      this.lastLoaded = loaded
    }
    const remBytes = total - loaded
    const eta = this.speed > 0 ? remBytes / this.speed : -1
    return { speedStr: formatSpeed(this.speed), etaStr: formatETA(eta) }
  }
}

export interface ImzmlFilePair {
  ibd: File
  imzml: File
  baseName: string
}

/** 单个分片正在重试。非致命 —— 重试成功后会以 `retry: null` 清除 */
export interface PartRetryInfo {
  partNo: number
  /** 第几次重试，1-based */
  attempt: number
  maxAttempts: number
  /** OSS 返回的原始错误，直接展示给用户 */
  reason: string
  nextRetryInMs: number
}

/**
 * imzML entry 已全部落到 OSS 的那一刻的结算。
 *
 * 上传速率刻意用**线路字节**口径，与面板上源字节口径的 `uploadSpeedStr` 不同：
 * imzML 是 XML，压缩率约 0.2，源字节口径在这一段会给出比后续常态高四五倍的
 * 数字，公布出去之后用户会眼看着它一路下跌，误以为出了问题。
 * 压缩速率仍用源字节 —— 它本来就该是。
 */
export interface ImzmlMilestone {
  /** 线路字节/s 的平均上传速率。样本不足（如续传时整段被跳过）时为空串 */
  uploadSpeedStr: string
  /** 源字节/s 的平均压缩速率。样本不足时为空串 */
  compressSpeedStr: string
}

/** 上传面板显示的一条进度。速度类字段没有样本时为空，对应的行不显示 */
export interface UploadProgress {
  percent: number
  message: string
  /** 端到端速度（源字节/s），ETA 也按它算；哈希阶段是读盘速度 */
  speedStr?: string
  etaStr?: string
  /** 压缩速度（源字节/s），分母扣掉被背压卡住的时间 */
  compressSpeedStr?: string
  /** 上传速度（源字节/s），分母是「至少一片在飞」的时间 */
  uploadSpeedStr?: string
  /** 谁让对方等得更久。样本不足时为 null */
  bottleneck?: 'upload' | 'compress' | null
  /** imzML 段全部落到 OSS 时的结算。后面的进度不带它时，界面沿用上一次的 */
  imzmlMilestone?: ImzmlMilestone | null
  /** 已确认落到 OSS 的源字节 / 源文件总大小 */
  doneSourceBytes?: number
  totalSourceBytes?: number
  /** 分片重试告警。不带表示状态不变，null 表示已恢复 */
  retry?: PartRetryInfo | null
}

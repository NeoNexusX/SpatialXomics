/**
 * 注释库（被匹配的对象）：用户选择的本地 CSV，或从平台库导入的整库 CSV。
 *
 * 库在注释 worker 里解析和持有，这里只有库名与分子式数。最近一次的库 CSV 存在当前浏览器
 * （dbStore），下次打开自动恢复。
 */

import { computed, ref, shallowRef } from 'vue'
import type { DatabaseCsvImport } from '@/features/databases/types/database'
import type { AnnotationDbInfo } from '@/features/vizworkbench/types/annotation'
import {
  AnnotationDbCsvError,
  type AnnotationDbCsvErrorCode,
} from '@/features/vizworkbench/utils/annotation/annotationDb'
import { decodeCsvBytes } from '@/features/vizworkbench/utils/annotation/csv'
import {
  clearStoredDb,
  loadPlatformHandle,
  loadStoredDb,
  savePlatformHandle,
  saveStoredDb,
} from '@/features/vizworkbench/utils/annotation/dbStore'
import type { EngineClient } from '@/features/vizworkbench/utils/annotation/engineClient'
import {
  hasPermission,
  pickSaveHandle,
  readHandleFile,
  supportsFileHandles,
  writeHandleBytes,
} from '@/features/vizworkbench/utils/annotation/platformFile'
import { useToast } from '@/shared/composables/useToast'
import { t } from '@/i18n'

const CSV_ERROR_TEXT: Record<AnnotationDbCsvErrorCode, () => string> = {
  empty: () => t('vizworkbench.annotation.dbCsvEmpty'),
  noFormulaColumn: () => t('vizworkbench.annotation.dbCsvNoFormula'),
  noRows: () => t('vizworkbench.annotation.dbCsvNoRows'),
}

/** 平台库 CSV 从哪里来 */
type PlatformFile =
  /** 本地保存过的文件还新鲜：直接用，不下载 */
  | { kind: 'saved'; text: string }
  /** 需要下载；handle 非空时下载后写到那个文件 */
  | { kind: 'download'; handle: FileSystemFileHandle | null }
  /** 用户取消了「另存为」 */
  | { kind: 'cancelled' }

/** 文件大小与平台上的一致就算新鲜；探测失败（如服务不可用）时继续用本地文件 */
async function isFresh(file: File, source: DatabaseCsvImport): Promise<boolean> {
  try {
    const size = await source.probeSize?.()
    return size === undefined || size === file.size
  } catch (e) {
    console.warn('platform database probe failed, reusing the saved file:', e)
    return true
  }
}

/** 权限申请和「另存为」都要求在点击手势内调用，所以网络探测放在读到本地文件之后 */
async function locatePlatformFile(
  source: DatabaseCsvImport,
  sourceId: string,
): Promise<PlatformFile> {
  if (!supportsFileHandles()) return { kind: 'download', handle: null }
  try {
    const saved = await loadPlatformHandle(sourceId)
    const file = saved && (await hasPermission(saved, 'read')) ? await readHandleFile(saved) : null
    if (!saved || !file) {
      // 没保存过，或文件被删除、改名、移动
      const handle = await pickSaveHandle(source.suggestedFileName)
      return handle ? { kind: 'download', handle } : { kind: 'cancelled' }
    }
    if (await isFresh(file, source)) {
      return { kind: 'saved', text: decodeCsvBytes(await file.arrayBuffer()) }
    }
    return { kind: 'download', handle: (await hasPermission(saved, 'readwrite')) ? saved : null }
  } catch (e) {
    // 文件 API 的意外失败（安全策略等）不阻断导入：下载后不落盘
    console.error('platform database file preparation failed, falling back to download:', e)
    return { kind: 'download', handle: null }
  }
}

export function useAnnotationDb(engine: Pick<EngineClient, 'loadDb'>) {
  const { showToast } = useToast()

  const dbState = ref<'idle' | 'loading' | 'ready' | 'error'>('loading')
  const db = shallowRef<AnnotationDbInfo | null>(null)
  /** 进行中的导入来自文件还是平台库（两个按钮各显各的 spinner） */
  const importingKind = ref<'file' | 'platform' | null>(null)
  const importingDb = computed(() => importingKind.value !== null)
  /** 平台库 CSV 的下载进度（字节） */
  const platformFetch = shallowRef<{ loaded: number; total: number } | null>(null)

  /** 恢复与导入依次进行：worker 按收到的顺序换库，界面按同一顺序更新，两边的当前库一致 */
  let queue: Promise<void> = Promise.resolve()

  function applyDb(info: AnnotationDbInfo): void {
    db.value = info
    dbState.value = 'ready'
  }

  /** 恢复上次用的库；没有时等用户选择 */
  async function restoreDb(): Promise<void> {
    // 恢复期间清除过库：状态已不是 loading，恢复的结果不再采用
    const cleared = () => dbState.value !== 'loading'
    const stored = await loadStoredDb()
    if (cleared()) return
    if (!stored) {
      dbState.value = 'idle'
      return
    }
    try {
      const info = await engine.loadDb(stored.fileName, stored.text)
      if (!cleared()) applyDb(info)
    } catch {
      if (cleared()) return
      void clearStoredDb()
      dbState.value = 'error'
    }
  }
  queue = restoreDb()

  /** 解析、换上并记住一个库；toast 给出成功提示 */
  async function adoptDb(
    label: string,
    text: string,
    toast: (params: { file: string; count: number }) => string,
  ): Promise<void> {
    const info = await engine.loadDb(label, text)
    applyDb(info)
    showToast(toast({ file: label, count: info.count }), 'success')
    void saveStoredDb({ fileName: label, text })
  }

  /** 排队导入；失败时提示原因，当前库不变 */
  function runImport(
    kind: 'file' | 'platform',
    failedText: () => string,
    load: () => Promise<void>,
  ): Promise<void> {
    importingKind.value = kind
    queue = queue.then(async () => {
      try {
        await load()
      } catch (e) {
        const badCsv = e instanceof AnnotationDbCsvError
        if (!badCsv) console.error('annotation database import failed:', e)
        showToast(badCsv ? CSV_ERROR_TEXT[e.code]() : failedText(), 'error')
      } finally {
        importingKind.value = null
        platformFetch.value = null
      }
    })
    return queue
  }

  const importedText = (params: { file: string; count: number }) =>
    t('vizworkbench.annotation.dbImported', params)

  /** 导入用户选择的 CSV，库名取文件名 */
  function importDbFile(file: File): Promise<void> {
    return runImport(
      'file',
      () => t('vizworkbench.annotation.readFailed'),
      async () => adoptDb(file.name, decodeCsvBytes(await file.arrayBuffer()), importedText),
    )
  }

  /**
   * 从平台库导入（/database 页注册了 csvImport 的库），label 作为库名。
   *
   * Chromium 上整库 CSV 存成用户选定位置的文件，再次导入时直接读它，文件没了或过期才重新
   * 下载；其他浏览器每次在线拉取，不落盘。
   */
  function importPlatformDb(
    source: DatabaseCsvImport,
    label: string,
    sourceId: string,
  ): Promise<void> {
    // 先在点击手势内找好本地文件，再排队
    const located = locatePlatformFile(source, sourceId)
    return runImport(
      'platform',
      () => t('vizworkbench.annotation.platformImportFailed'),
      async () => {
        const local = await located
        if (local.kind === 'cancelled') return
        if (local.kind === 'saved') {
          await adoptDb(label, local.text, (params) =>
            t('vizworkbench.annotation.platformReused', params),
          )
          return
        }
        const bytes = await source.fetch((loaded, total) => {
          platformFetch.value = { loaded, total }
        })
        if (local.handle && (await writeHandleBytes(local.handle, bytes))) {
          void savePlatformHandle(sourceId, local.handle)
        }
        await adoptDb(label, decodeCsvBytes(bytes), importedText)
      },
    )
  }

  /** 清除当前浏览器保存的库，等待重新选择 */
  function clearDb(): void {
    void clearStoredDb()
    db.value = null
    dbState.value = 'idle'
  }

  return {
    dbState,
    db,
    importingDb,
    importingKind,
    platformFetch,
    importDbFile,
    importPlatformDb,
    clearDb,
  }
}

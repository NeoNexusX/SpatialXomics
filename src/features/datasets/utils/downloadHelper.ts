import { getDownloadRaw } from '@/features/datasets/api/datasetApi'
import type { DownloadRawEntry } from '@/features/datasets/types/dataset'
import { t } from '@/i18n'

/**
 * Trigger a browser download inside its own browsing context via a hidden iframe.
 *
 * Each download gets a dedicated iframe, so starting the next download cannot
 * abort a still-in-flight previous one. Clicking several top-level <a> elements
 * in the same window did have that failure mode: the second navigation cancels
 * the first before its response commits, which on slower links (e.g. a farther
 * OSS region) silently dropped the first file (imzML) while the last one (ibd)
 * won.
 *
 * The download is triggered by the CDN response's `Content-Disposition: attachment`
 * header: the backend appends `response-content-disposition=attachment` to each
 * link, and OSS honours it because the CDN signs its origin fetch. The filename is
 * the link's last path segment (the OSS object name). The cross-origin `download`
 * attribute is ignored by browsers, so no anchor is needed.
 *
 * A CDN error page also loads silently inside the hidden iframe, so a failed
 * transfer cannot be reported from here; check the link with curl when a user
 * says a file never arrived.
 *
 * The iframe is removed only after the response has had time to detach to the
 * browser's download manager; removing it earlier would cancel the transfer.
 */
function triggerIframeDownload(url: string): void {
  const iframe = document.createElement('iframe')
  iframe.style.display = 'none'
  iframe.src = url
  document.body.appendChild(iframe)
  window.setTimeout(() => iframe.remove(), 60_000)
}

/** 每个 CDN 直链各起一个隐藏 iframe 触发下载；无 URL 视为后端未就绪，抛错让上层提示。 */
function downloadEntries(files: DownloadRawEntry[] | undefined) {
  if (!files || !files.length) {
    throw new Error(t('datasets.download.noUrls'))
  }
  for (const entry of files) {
    triggerIframeDownload(entry.url)
  }
}

/**
 * RAW download: GET /files/{public_id}/download_raw → imzML + ibd CDN links.
 * No polling — the links are returned immediately.
 * Each file downloads in its own hidden iframe so they can't cancel each other.
 */
export async function ossDownloadRaw(publicId: string) {
  const { files } = await getDownloadRaw(publicId)
  downloadEntries(files)
}

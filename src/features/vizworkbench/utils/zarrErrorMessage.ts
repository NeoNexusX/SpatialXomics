import { t } from '@/i18n'
import { ZarrFetchError } from '@/services/zarr/zarrFetch'

/** Keep URL, attempt count and the browser exception in the console only. */
export function zarrErrorMessage(error: unknown): string | undefined {
  if (!(error instanceof ZarrFetchError)) return
  switch (error.code) {
    case 'timeout':
      return t('vizworkbench.dataRequest.timeout')
    case 'network':
      return t('vizworkbench.dataRequest.failed')
    case 'incomplete':
      return t('vizworkbench.dataRequest.incomplete')
    case 'forbidden':
      return t('vizworkbench.dataRequest.forbidden')
    case 'not_found':
      return t('vizworkbench.dataRequest.notFound')
    case 'http':
      return t('vizworkbench.dataRequest.http', { status: error.status })
  }
}

import { t } from '@/i18n'

/** Keep the original diagnostic in the session and translate it only for display. */
export function operationError(message: string) {
  if (message.startsWith('TOOL_NOT_STARTED:')) return t('common.agent.ionView.notStarted')
  if (message.startsWith('TOOL_OUTCOME_UNKNOWN:')) return t('common.agent.ionView.unknownOutcome')
  if (message.includes('The selected ion changed after this question'))
    return t('common.agent.ionView.oldSelection')
  if (/The analysis dataset changed|Dataset changed or is not ready/.test(message))
    return t('common.agent.ionView.datasetChanged')
  if (/source image or its layers changed/.test(message))
    return t('common.agent.ionView.layersChanged')
  if (
    /No ion was loaded|No image has finished loading|displayed ion is loading|Open an ion image/.test(
      message,
    )
  )
    return t('common.agent.ionView.notReady')
  if (/has no saved ion view|unreadable saved view|is not in Session figures/.test(message))
    return t('common.agent.ionView.missingView')
  if (message.includes('[EMPTY_BOX]')) return t('common.agent.ionView.emptyBox')
  if (/\[(?:BOX|POINT)_OUTSIDE\]/.test(message)) return t('common.agent.ionView.outside')
  return message
}

import { t } from '@/i18n'

/** 多离子叠加时不起作用的控件：置灰，悬停说明原因 */
export function lockedAttrs(locked: boolean) {
  return locked
    ? { disabled: true, class: 'opacity-50', title: t('vizworkbench.ionImage.rangeDisabled') }
    : {}
}

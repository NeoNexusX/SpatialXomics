import { expect, it } from 'vitest'
import { i18n, loadCoreMessages } from '@/i18n'
import { operationError } from '../components/ai-elements/operationError'

it('explains interrupted tools and legacy selection errors without exposing internal codes', async () => {
  const previous = i18n.global.locale.value
  try {
    await loadCoreMessages('zh-CN')
    i18n.global.locale.value = 'zh-CN'
    expect(operationError('TOOL_NOT_STARTED: interrupted')).toMatch(/^操作尚未开始/)
    expect(operationError('TOOL_OUTCOME_UNKNOWN: interrupted')).toContain('无法确认')
    expect(operationError('The selected ion changed after this question was submitted.')).toContain(
      '选中的离子',
    )
    expect(operationError('unrelated error')).toBe('unrelated error')
    await loadCoreMessages('en')
    i18n.global.locale.value = 'en'
    expect(operationError('TOOL_NOT_STARTED: interrupted')).toContain('did not start')
  } finally {
    i18n.global.locale.value = previous
  }
})

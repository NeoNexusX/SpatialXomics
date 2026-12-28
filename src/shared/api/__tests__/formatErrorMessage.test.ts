import { describe, expect, it } from 'vitest'
import { AxiosError } from 'axios'
import { api, extractBackendError, formatErrorMessage } from '../httpClient'

describe('formatErrorMessage', () => {
  it('returns a safe fallback for null/undefined', () => {
    expect(formatErrorMessage(null)).toBe('Unknown Error')
    expect(formatErrorMessage(undefined)).toBe('Unknown Error')
  })

  it('returns plain strings and numbers as-is', () => {
    expect(formatErrorMessage('Dataset not found')).toBe('Dataset not found')
    expect(formatErrorMessage(42)).toBe('42')
    // 空串会落到 safeStringify 后的兜底（String('') 为 falsy）
    expect(formatErrorMessage('')).toBe('Response Failed')
  })

  it('joins FastAPI validation arrays with "; "', () => {
    const detail = [
      { loc: ['body', 'name'], msg: 'Field required', type: 'missing' },
      { loc: ['body', 'size'], msg: 'Not a valid integer', type: 'int_parsing' },
    ]
    expect(formatErrorMessage(detail)).toBe('Field required; Not a valid integer')
  })

  it('falls back to a JSON dump for arrays without any message', () => {
    expect(formatErrorMessage([{ foo: 1 }])).toBe(JSON.stringify([{ foo: 1 }]))
  })

  it('unwraps nested detail recursively', () => {
    expect(formatErrorMessage({ detail: 'quota exceeded' })).toBe('quota exceeded')
    expect(formatErrorMessage({ detail: [{ msg: 'inner' }] })).toBe('inner')
    expect(formatErrorMessage({ detail: { msg: 'deep' } })).toBe('deep')
  })

  it('prefers msg/message on plain objects', () => {
    expect(formatErrorMessage({ msg: 'from msg' })).toBe('from msg')
    expect(formatErrorMessage({ message: 'from message' })).toBe('from message')
  })

  it('dumps objects without a message field', () => {
    expect(formatErrorMessage({ code: 42 })).toBe('{"code":42}')
  })
})

describe('response errors', () => {
  /** 让接口以给定的状态码和响应体失败，返回拦截器处理后的错误 */
  const failWith = (status: number, data: unknown): Promise<Error> =>
    api
      .get('/x', {
        adapter: (config) => {
          const response = { status, data, statusText: '', headers: {}, config }
          return Promise.reject(
            new AxiosError(`Request failed with status code ${status}`, '', config, null, response),
          )
        },
      })
      .catch((error) => error)

  it('puts the backend explanation into error.message', async () => {
    // 后端自定义异常的真实形状：detail 里又包了一层 detail
    const body = { detail: { detail: [{ type: '', loc: [], msg: 'permission denied' }] } }
    expect((await failWith(403, body)).message).toBe('permission denied')
  })

  it('never shows the HTML page a gateway returns', async () => {
    const html = '<html><head><title>502 Bad Gateway</title></head></html>'
    expect((await failWith(502, html)).message).toBe('Request failed with status code 502')
  })
})

describe('extractBackendError', () => {
  it('uses the fallback for errors that did not come from the backend', () => {
    expect(extractBackendError(new TypeError('x is undefined'), 'Failed')).toBe('Failed')
    expect(extractBackendError(new AxiosError('Dataset not found'), 'Failed')).toBe('Dataset not found')
  })
})

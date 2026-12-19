/**
 * 测试夹具：按生产组合表组装一个完整的 agent，模型响应由脚本给出，存储放在内存里。
 * 压缩、会话归档、工具循环这类要真实插件联动的测试用它。
 */

import { Context } from '@deepseek-ai/cordis'
import { baseBundle } from '../bundles/base'
import { resolveRetryPolicy } from '../plugins/llm'
import { defineTool } from '../plugins/tools'
import type { Agent } from '../plugins/agent'
import {
  createMemoryStorage,
  firstQuestion,
  makeBatch,
  MAX_SESSIONS,
  SessionLimitError,
  SessionPersistence,
  type SessionArchive,
  type SessionStorage,
  type SessionTarget,
  type StoredSessionInfo,
} from '../plugins/session-persistence'
import type { GenerateOptions, StreamChunk } from '../plugins/llm'
import type { ResolvedConnection } from '../plugins/connection'

export const text = (value: string): StreamChunk[] => [
  { type: 'text-delta', index: 0, text: value },
  { type: 'finish', reason: { kind: 'stop' } },
]
export const toolCall = (name: string, args: unknown = {}, id = 'c1'): StreamChunk[] => [
  { type: 'tool-call-delta', index: 0, id, name, argumentsDelta: JSON.stringify(args) },
  { type: 'finish', reason: { kind: 'tool-calls' } },
]
export const fail = (code: string, message = code): StreamChunk[] => [
  { type: 'finish', reason: { kind: 'error', failure: { code, message } } },
]

export type ScriptStep =
  | StreamChunk[]
  | ((
      options: GenerateOptions,
      connection: ResolvedConnection,
      signal: AbortSignal,
    ) => AsyncIterable<StreamChunk>)

export interface LockedAgentOptions {
  /** 挂上全部真实工具插件；默认只挂存档、技能和脚本工具，提示词短，上下文预算好算 */
  fullTools?: boolean
  /** 不注册脚本工具，提示词和工具 schema 只含真实工具 */
  noScriptTools?: boolean
}

interface OpenedStorage {
  datasetId: string
  storage: SessionStorage
}

export interface LockedAgent {
  ctx: Context
  agent: Agent
  /** 按打开顺序记录的全部存储 */
  storages: OpenedStorage[]
  /** 适配器收到的请求，按发出顺序 */
  calls: GenerateOptions[]
  dispose(): Promise<void>
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

const DOMAIN_TOOLS = [
  'tool-view-figures',
  'tool-backend-api',
  'tool-kegg',
  'tool-sxo-kegg',
  'tool-knowledge',
  'tool-literature',
  'tool-web-search',
  'tool-exa-search',
  'tool-page-context',
  'tool-ion-image',
  'tool-ion-view',
  'tool-ask-user',
]

export async function createLockedAgent(
  script: ScriptStep[] = [],
  options: LockedAgentOptions = {},
): Promise<LockedAgent> {
  const storages: OpenedStorage[] = []
  const byDataset = new Map<string, SessionStorage>()
  const openStorage = async (
    datasetId: string,
    target: SessionTarget = 'last',
  ): Promise<SessionStorage> => {
    if (typeof target === 'object') {
      const opened = storages.find((entry) => entry.storage.id === target.id)
      if (!opened) throw new DOMException('Missing', 'NotFoundError')
      if (!target.readOnly) byDataset.set(datasetId, opened.storage)
      return opened.storage
    }
    const fresh = target === 'new'
    if (fresh && (await listStored(datasetId)).length >= MAX_SESSIONS) throw new SessionLimitError()
    let storage = byDataset.get(datasetId)
    if (!storage || fresh) storage = createMemoryStorage()
    byDataset.set(datasetId, storage)
    if (!storages.some((entry) => entry.storage === storage)) storages.push({ datasetId, storage })
    return storage
  }
  /** 打开顺序就是更新顺序，够场景测试用。真实的目录规则在存储插件自己的测试里 */
  const listStored = async (datasetId: string): Promise<StoredSessionInfo[]> => {
    const sessions: StoredSessionInfo[] = []
    for (const [index, { datasetId: scope, storage }] of storages.entries()) {
      if (scope !== datasetId) continue
      // 读不出来的对话也要列出来，和真实存储一样
      const batches = await storage.read().catch(() => [makeBatch('unreadable', 0, [{}])])
      const question = batches.map(firstQuestion).find((item) => item !== undefined)
      sessions.push({
        id: storage.id,
        title: question || null,
        blank: question === undefined && batches.every((batch) => batch.id !== 'unreadable'),
        updatedAt: index,
      })
    }
    return sessions.reverse()
  }
  class TestPersistence extends SessionPersistence {
    open(scope: string, target?: SessionTarget) {
      return openStorage(scope, target)
    }
    list(scope: string) {
      return listStored(scope)
    }
    async remove(scope: string, id: string) {
      const index = storages.findIndex((entry) => entry.storage.id === id)
      if (index >= 0) storages.splice(index, 1)
      if (byDataset.get(scope)?.id === id) {
        byDataset.delete(scope)
        const remaining = storages.filter((entry) => entry.datasetId === scope)
        const latest = remaining[remaining.length - 1]
        if (latest) byDataset.set(scope, latest.storage)
      }
    }
    async importSession(scope: string, archive: SessionArchive) {
      if ((await listStored(scope)).filter((item) => !item.blank).length >= MAX_SESSIONS)
        throw new SessionLimitError()
      const memory = createMemoryStorage()
      for (const batch of archive.batches) await memory.append(batch)
      const storage: SessionStorage = {
        ...memory,
        id: archive.id,
        getArtifact: async (id) => archive.artifacts.get(id) ?? memory.getArtifact(id),
        listArtifacts: async () => [...archive.artifacts.keys()],
      }
      storages.push({ datasetId: scope, storage })
      return storage.id
    }
  }

  const ctx = new Context()
  for (const row of baseBundle) {
    if (row.id === 'llm-anthropic' || row.id === 'session-persistence-opfs') continue
    if (!options.fullTools && DOMAIN_TOOLS.includes(row.id)) continue
    ctx.plugin(row.plugin, row.config)
  }
  ctx.plugin(TestPersistence)
  await settle()

  const calls: GenerateOptions[] = []
  let cursor = 0
  ctx.llm.registerAdapter({
    endpoint: 'anthropic',
    async *stream(request, connection, signal) {
      calls.push(request)
      const step = script[cursor++]
      if (!step) throw new Error(`The script has no response for call ${cursor}`)
      if (typeof step === 'function') yield* step(request, connection, signal)
      else yield* step
    },
    listModels: async () => [],
    probeVision: async () => 'vision',
    retryPolicy: () =>
      resolveRetryPolicy(
        { maxRetries: 2, backoff: { initialDelayMs: 1, maxDelayMs: 1, jitterRatio: 0 } },
        'test',
      ),
  })

  if (!options.noScriptTools) {
    ctx.tools.register(
      defineTool({
        name: 'lookup',
        description: 'Look up evidence',
        parameters: {},
        execute: async () => 'evidence 885.5',
      }),
    )
  }

  return {
    ctx,
    agent: ctx.agent,
    storages,
    calls,
    async dispose() {
      await ctx.fiber.dispose()
    },
  }
}

/** 全部存储里已写入的事件，按存储打开顺序 */
export async function storedEvents(h: LockedAgent) {
  const logs = await Promise.all(h.storages.map(({ storage }) => storage.read()))
  return logs.flatMap((batches) => batches.flatMap((batch) => batch.events))
}

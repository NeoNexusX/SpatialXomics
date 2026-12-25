import type { TurnPage } from '../../bridge/analysisContext'
import type { AnalysisSelection } from '../../bridge/analysisTypes'
import type { ResolvedConnection } from '../connection'
import type {
  PreparedLlmCall,
  LlmFailure,
  ResolvedRetryPolicy,
  UsageSummary,
  ToolSchema,
  UserMessage,
} from '../llm'
import type { AnalysisBinding, Session, SessionEventInput } from '../session'
import type { ToolExecutionResult } from '../tools'
import type { LiveAttempt, UiChatItem } from '../session-transcript'
import type { ContextPressure } from '../token-meter'
import type { SessionArchive, SessionStorage, StoredSessionInfo } from '../session-persistence'
import type { QuestionRecords } from '../user-questions'

declare module '@deepseek-ai/cordis' {
  /** 循环的扩展点。监听方抛错就结束这一轮，不会影响下一轮 */
  interface Events {
    /** 轮次开始、每步开始、每个工具前后各检查一次，还能不能继续；call 是即将执行的工具 */
    'agent/guard'(binding: AnalysisBinding, call?: GuardedCall): void
    /** 提交轮次开头的事件之前，追加同批提交的事件 */
    'agent/pre-turn'(context: TurnStart, next: () => SessionEventInput[]): SessionEventInput[]
    /** request/context 提交之后、请求发出之前 */
    'agent/pre-request'(attempt: AttemptContext): void | Promise<void>
    /** 请求失败后决定要不要重试，都不处理时这一轮以失败结束 */
    'agent/request-error'(
      failed: RequestFailure,
      next: () => Promise<RequestRecovery>,
    ): Promise<RequestRecovery>
    /** 工具结果写进历史之前，决定模型看到什么 */
    'agent/tool-result'(
      context: ToolResultContext,
      next: () => Promise<StoredToolResult>,
    ): Promise<StoredToolResult>
  }
}

export interface GuardedCall {
  tool: string
  /** 这一轮的工具实际读到的选择 */
  selection: AnalysisSelection
}

export interface TurnStart {
  plan: TurnPlan
  turnId: string
}

/** 一次请求尝试的上下文 */
export interface AttemptContext {
  session: Session
  turnId: string
  step: number
  attemptId: string
  system: string
  tools: ToolSchema[]
  call: PreparedLlmCall
  signal: AbortSignal
  setPhase(phase: AgentPhase): void
  notify(): void
  /** 上下文变了之后，按当前内容重新提交 request/context */
  recordRequest(): Promise<void>
}

export interface RequestFailure extends AttemptContext {
  failure: LlmFailure
  retryPolicy: ResolvedRetryPolicy
  /** 让界面显示正在等第几次重试 */
  showRetry(retry: number, maxRetries: number): void
}

export type RequestRecovery = { kind: 'retry' } | undefined

/** 用户上传的图片：dataURL，或带上文件名和尺寸 */
export type UploadImage =
  | string
  | { dataUrl: string; name?: string; width?: number; height?: number }

export interface ToolResultContext {
  session: Session
  signal: AbortSignal
  result: ToolExecutionResult
}

export interface StoredToolResult {
  attachments?: import('../llm').ImageAttachment[]
  isError?: boolean
  content: string
  archiveId?: string
}

export type AgentPhase =
  | 'restoring'
  | 'idle'
  | 'preparing'
  | 'generating'
  | 'executing-tools'
  | 'compacting'
  | 'stopping'
  | 'storage-error'
  | 'disposed'
export interface AgentSnapshot {
  sessionId: string
  phase: AgentPhase
  mode: SessionStorage['mode']
  messages: UiChatItem[]
  error: string | null
  /** Saved tool figures available for inline Markdown references in this session. */
  figures?: import('../session').SessionFigure[]
  pressure?: ContextPressure
  tokenUsage?: UsageSummary
  instructions?: { name: string; text: string }
  /** 这段对话里的提问记录，按工具步骤的 id 索引；没有提问时省略 */
  questions?: QuestionRecords
}

/** Consumers depend on this contract, never on a loop implementation. */
export interface Agent {
  ready(): Promise<void>
  snapshot(): AgentSnapshot
  subscribe(listener: (snapshot: AgentSnapshot) => void): () => void
  send(text: string, images?: UploadImage[]): Promise<boolean>
  stop(): void
  whenIdle(): Promise<void>
  regenerate(): Promise<boolean>
  compact(): Promise<void>
  conversations(): Promise<StoredSessionInfo[]>
  newConversation(): Promise<void>
  openConversation(id: string): Promise<void>
  deleteConversation(id: string): Promise<void>
  importConversation(archive: SessionArchive): Promise<void>
  retrySave(): Promise<void>
  setInstructions(name: string, text: string): Promise<void>
  imageUrl(id: string): Promise<string>
  dispose(): Promise<void>
}

export interface TurnPlan {
  /** 提交时的页面状态，只在这一轮内存在，不写进会话 */
  turnPage: TurnPage
  user: UserMessage
  binding: AnalysisBinding
  system: string
  connection?: ResolvedConnection
  retryOf?: string
  baseSurface?: number[]
}

export interface AgentDriver {
  readonly phase: AgentPhase
  readonly error: string | null
  readonly live?: LiveAttempt
  send(plan: TurnPlan): Promise<boolean>
  stop(): void
  whenIdle(): Promise<void>
  compact(system: string, binding: AnalysisBinding): Promise<void>
  storageRecovered(): void
}

/** 驱动器由实现插件注册，ctx.agent 为每个会话创建一个 */
export type DriverFactory = (session: Session, notify: () => void) => AgentDriver

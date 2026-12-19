/**
 * 构建期环境变量（唯一出口）：值来自 env/.env，构建时编译进前端包（类型见 env.d.ts）。
 * 测试服与正式服构建相同，两边的差异不放这里（见 env/config.prod.overrides.json）。
 * 应用偏好放运行时 public/config.json（runtimeConfig.ts），两者勿混放。
 */
const env = import.meta.env

export const ENV = {
  /** 后端 API 基地址；开发环境经 vite proxy 转发到真实后端 */
  apiBase: env.VITE_API_BASE || '/api',
  /** 提供 /v1/messages 的中转站基地址；部署级默认，用户在助手里填了密钥后不再使用，两者皆空则助手不可用 */
  llmProxyUrl: env.VITE_LLM_PROXY_URL || '',
  /** 中转站共享子 key；会被打进前端包，不要放官方 API key；放 env/.env.*.local，不进 git */
  llmApiKey: env.VITE_LLM_API_KEY || '',
  /** 部署默认连接使用的模型名（用户设置 > config.json llm 块 > 此处） */
  llmModel: env.VITE_LLM_MODEL || '',
  /** 可选 Exa 搜索子 key；留空走官方 MCP 匿名额度，与模型密钥独立。 */
  exaApiKey: env.VITE_EXA_API_KEY || '',
} as const

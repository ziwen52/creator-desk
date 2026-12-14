/** 按设置创建适配器。密钥由主进程从 safeStorage 解密后传进来，不落盘、不写日志。 */
import type { AdapterConfig, ModelAdapter } from '../types'
import { createAnthropicAdapter } from './anthropic'
import { createClaudeCliAdapter, createCodexCliAdapter } from './cli'
import { createOllamaAdapter, createOpenAiAdapter } from './http'

export interface AdapterEnv {
  apiKey: string | null
  sandboxRoot: string
  now: () => number
}

export function createAdapter(c: AdapterConfig, env: AdapterEnv): ModelAdapter | null {
  switch (c.kind) {
    case 'anthropic':
      return env.apiKey ? createAnthropicAdapter({ apiKey: env.apiKey, model: c.model, baseUrl: c.baseUrl, now: env.now }) : null
    case 'openai':
      return c.baseUrl ? createOpenAiAdapter({ apiKey: env.apiKey, model: c.model, baseUrl: c.baseUrl, now: env.now }) : null
    case 'ollama':
      return createOllamaAdapter({ apiKey: null, model: c.model, baseUrl: c.baseUrl ?? '', now: env.now })
    case 'claude_cli':
      return createClaudeCliAdapter({ command: c.command, model: c.model, sandboxRoot: env.sandboxRoot, now: env.now })
    case 'codex_cli':
      return createCodexCliAdapter({ command: c.command, model: c.model, sandboxRoot: env.sandboxRoot, now: env.now })
    case 'fake':
      return null
  }
}

export { ANTHROPIC_DEFAULT_MODEL } from './anthropic'
export { clearCliCheckCache, CLAUDE_SPEC, CODEX_SPEC } from './cli'
export { resolveCommand, runCli } from './cli-runner'
export { createFakeAdapter, type FakeAdapter, type FakeStep } from './fake'
export { API_CONCURRENCY, BACKUP_RETRY_MS, CLI_CONCURRENCY, createRouter, createSemaphore, type AdapterRouter, type RoutedResult } from './router'

/**
 * Anthropic API 适配器（官方 SDK）。
 * 支持的模型默认打开服务端兜底（server-side fallbacks）：被安全分类器拒绝时由服务端换模型重试。
 */
import Anthropic from '@anthropic-ai/sdk'
import type { AdapterRequest, AdapterResult, ModelAdapter, VisionRequest } from '../model'
import { failure, sinceStart } from './common'

export const ANTHROPIC_DEFAULT_MODEL = 'claude-opus-5-5'
const FALLBACK_MODELS = new Set(['claude-fable-5-2', 'claude-fable-5-1', 'claude-opus-5-5', 'claude-opus-5', 'claude-sonnet-5-5'])
const MAX_TOKENS = 16000

export interface AnthropicOptions {
  apiKey: string
  model: string | null
  baseUrl: string | null
  now: () => number
}

type ImageBlock = { type: 'image'; source: { type: 'base64'; media_type: 'image/jpeg'; data: string } }
type UserContent = string | (ImageBlock | { type: 'text'; text: string })[]

export function createAnthropicAdapter(o: AnthropicOptions): ModelAdapter {
  const model = o.model?.trim() || ANTHROPIC_DEFAULT_MODEL
  return {
    kind: 'anthropic',
    call: (req) => send(req, req.user),
    supportsVision: async () => true,
    see: (req: VisionRequest) =>
      send(req, [
        { type: 'image', source: { type: 'base64', media_type: req.image.mimetype, data: req.image.base64 } },
        { type: 'text', text: req.user }
      ])
  }

  async function send(req: AdapterRequest, content: UserContent): Promise<AdapterResult> {
    const start = o.now()
    const client = new Anthropic({ apiKey: o.apiKey, baseURL: o.baseUrl || undefined, timeout: req.timeoutMs, maxRetries: 0 })
    try {
      const fallback = FALLBACK_MODELS.has(model)
      const res = await client.beta.messages.create({
        model,
        max_tokens: MAX_TOKENS,
        system: req.system,
        messages: [{ role: 'user', content }],
        ...(fallback ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const } : {})
      })
      const base = { durationMs: sinceStart(o.now, start), tokensIn: res.usage.input_tokens, tokensOut: res.usage.output_tokens, model: res.model }
      if (res.stop_reason === 'refusal') return { ...failure('format', '模型拒绝了这次请求'), ...base }
      const text = res.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('')
      if (!text.trim()) return { ...failure('format', '模型没有返回文字'), ...base }
      return { ok: true, text, errorKind: null, error: null, ...base }
    } catch (e) {
      const d = sinceStart(o.now, start)
      if (e instanceof Anthropic.APIConnectionTimeoutError) return { ...failure('timeout', '请求超时'), durationMs: d }
      if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) return { ...failure('auth', 'API Key 无效或没有权限'), durationMs: d }
      if (e instanceof Anthropic.RateLimitError) return { ...failure('rate_limit', '达到频率或额度限制'), durationMs: d }
      if (e instanceof Anthropic.APIError && e.status === 529) return { ...failure('rate_limit', '服务繁忙'), durationMs: d }
      if (e instanceof Anthropic.APIError) return { ...failure('other', `接口错误 ${e.status ?? ''}`.trim()), durationMs: d }
      return { ...failure('other', e instanceof Error ? e.message : String(e)), durationMs: d }
    }
  }
}

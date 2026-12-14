/** OpenAI 兼容 API 和 Ollama 适配器（直接用 fetch）。 */
import { z } from 'zod'
import type { AdapterRequest, AdapterResult, ModelAdapter } from '../types'
import { failure, fetchJson, sinceStart } from './common'

const openAiResponse = z.object({
  model: z.string().optional(),
  choices: z.array(z.object({ message: z.object({ content: z.string().nullable().optional() }) })).min(1),
  usage: z.object({ prompt_tokens: z.number().optional(), completion_tokens: z.number().optional() }).optional()
})

export interface HttpAdapterOptions {
  apiKey: string | null
  model: string
  baseUrl: string
  now: () => number
}

const trimSlash = (s: string): string => s.replace(/\/+$/, '')

export function createOpenAiAdapter(o: HttpAdapterOptions): ModelAdapter {
  return {
    kind: 'openai',
    async call(req: AdapterRequest): Promise<AdapterResult> {
      const start = o.now()
      const res = await fetchJson(
        `${trimSlash(o.baseUrl)}/chat/completions`,
        {
          headers: o.apiKey ? { authorization: `Bearer ${o.apiKey}` } : {},
          body: { model: o.model, messages: [{ role: 'system', content: req.system }, { role: 'user', content: req.user }] }
        },
        req.timeoutMs
      )
      const d = sinceStart(o.now, start)
      if (!res.ok) return { ...res.result, durationMs: d }
      const p = openAiResponse.safeParse(res.json)
      if (!p.success) return { ...failure('format', '接口返回格式不对'), durationMs: d }
      const text = p.data.choices[0]?.message.content ?? ''
      if (!text.trim()) return { ...failure('format', '模型没有返回文字'), durationMs: d }
      return { ok: true, text, durationMs: d, tokensIn: p.data.usage?.prompt_tokens ?? null, tokensOut: p.data.usage?.completion_tokens ?? null, model: p.data.model ?? o.model, errorKind: null, error: null }
    }
  }
}

const ollamaResponse = z.object({
  model: z.string().optional(),
  message: z.object({ content: z.string() }),
  prompt_eval_count: z.number().optional(),
  eval_count: z.number().optional()
})

export function createOllamaAdapter(o: HttpAdapterOptions): ModelAdapter {
  return {
    kind: 'ollama',
    async call(req: AdapterRequest): Promise<AdapterResult> {
      const start = o.now()
      const res = await fetchJson(
        `${trimSlash(o.baseUrl || 'http://127.0.0.1:11434')}/api/chat`,
        {
          headers: {},
          body: { model: o.model, stream: false, format: 'json', messages: [{ role: 'system', content: req.system }, { role: 'user', content: req.user }] }
        },
        req.timeoutMs
      )
      const d = sinceStart(o.now, start)
      if (!res.ok) return { ...res.result, durationMs: d }
      const p = ollamaResponse.safeParse(res.json)
      if (!p.success) return { ...failure('format', '接口返回格式不对'), durationMs: d }
      if (!p.data.message.content.trim()) return { ...failure('format', '模型没有返回文字'), durationMs: d }
      return { ok: true, text: p.data.message.content, durationMs: d, tokensIn: p.data.prompt_eval_count ?? null, tokensOut: p.data.eval_count ?? null, model: p.data.model ?? o.model, errorKind: null, error: null }
    }
  }
}

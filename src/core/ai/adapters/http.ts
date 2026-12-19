/** OpenAI 兼容 API 和 Ollama 适配器（直接用 fetch）。 */
import { z } from 'zod'
import type { AdapterRequest, AdapterResult, ModelAdapter, VisionRequest } from '../model'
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

type OpenAiContent = string | ({ type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } })[]

/** OpenAI 兼容接口：能不能看图取决于模型，接口不告诉我们。先当作支持；模型不接受图片时这次看图失败，按「暂时看不到」处理 */
export function createOpenAiAdapter(o: HttpAdapterOptions): ModelAdapter {
  return {
    kind: 'openai',
    call: (req) => send(req, req.user),
    supportsVision: async () => true,
    see: (req: VisionRequest) =>
      send(req, [
        { type: 'image_url', image_url: { url: `data:${req.image.mimetype};base64,${req.image.base64}` } },
        { type: 'text', text: req.user }
      ])
  }

  async function send(req: AdapterRequest, content: OpenAiContent): Promise<AdapterResult> {
    const start = o.now()
    const res = await fetchJson(
      `${trimSlash(o.baseUrl)}/chat/completions`,
      {
        headers: o.apiKey ? { authorization: `Bearer ${o.apiKey}` } : {},
        body: { model: o.model, messages: [{ role: 'system', content: req.system }, { role: 'user', content }] }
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

const ollamaResponse = z.object({
  model: z.string().optional(),
  message: z.object({ content: z.string() }),
  prompt_eval_count: z.number().optional(),
  eval_count: z.number().optional()
})

const ollamaShow = z.object({ capabilities: z.array(z.string()).optional() })
/** 适配器每次按设置新建，看图能力按「地址|模型」缓存 */
const visionCache = new Map<string, Promise<boolean>>()

/** Ollama：只有视觉模型能看图（问 /api/show 的 capabilities；旧版本不报就当作不支持），结果按模型缓存 */
export function createOllamaAdapter(o: HttpAdapterOptions): ModelAdapter {
  const base = trimSlash(o.baseUrl || 'http://127.0.0.1:11434')
  const cacheKey = `${base}|${o.model}`
  return {
    kind: 'ollama',
    call: (req) => send(req, null),
    supportsVision() {
      let v = visionCache.get(cacheKey)
      if (!v) {
        v = fetchJson(`${base}/api/show`, { headers: {}, body: { model: o.model } }, 10_000).then((r) => {
          // 连不上不缓存，下次再问
          if (!r.ok) visionCache.delete(cacheKey)
          return r.ok ? (ollamaShow.safeParse(r.json).data?.capabilities?.includes('vision') ?? false) : false
        })
        visionCache.set(cacheKey, v)
      }
      return v
    },
    see: (req: VisionRequest) => send(req, req.image.base64)
  }

  async function send(req: AdapterRequest, image: string | null): Promise<AdapterResult> {
    const start = o.now()
    const user = image ? { role: 'user', content: req.user, images: [image] } : { role: 'user', content: req.user }
    const res = await fetchJson(
      `${base}/api/chat`,
      {
        headers: {},
        body: { model: o.model, stream: false, format: 'json', messages: [{ role: 'system', content: req.system }, user] }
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

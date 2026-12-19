/**
 * 各适配器的看图请求格式：起一个本机 HTTP 服务（127.0.0.1，随机端口）记下请求体，不连外网、不用真实密钥。
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { createAdapter, type VisionRequest } from '../../src/core/ai'

type Handler = (path: string, body: Record<string, unknown>) => unknown
const servers: { close(): void }[] = []
afterEach(() => servers.splice(0).forEach((s) => s.close()))

async function serve(handler: Handler): Promise<{ url: string; seen: { path: string; body: Record<string, unknown> }[] }> {
  const seen: { path: string; body: Record<string, unknown> }[] = []
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    let raw = ''
    req.on('data', (c: Buffer) => (raw += c.toString()))
    req.on('end', () => {
      const body = (raw ? JSON.parse(raw) : {}) as Record<string, unknown>
      const path = (req.url ?? '').split('?')[0]!
      seen.push({ path, body })
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify(handler(path, body)))
    })
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  servers.push(server)
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, seen }
}

const env = { apiKey: 'test-key-not-real', sandboxRoot: '', now: () => 0 }
const req: VisionRequest = { system: 'sys', user: '请识别这张图片。', timeoutMs: 5_000, image: { base64: 'AAAA', mimetype: 'image/jpeg' } }
const VISION_JSON = '{"description":"杯子","text":"","kind":"产品照"}'

describe('适配器看图', () => {
  it('OpenAI 兼容：image_url 带 data URI', async () => {
    const srv = await serve(() => ({ model: 'm', choices: [{ message: { content: VISION_JSON } }] }))
    const a = createAdapter({ kind: 'openai', model: 'vision-model', baseUrl: srv.url, command: null }, env)!
    expect(await a.supportsVision!()).toBe(true)
    const r = await a.see!(req)
    expect(r.ok).toBe(true)
    const user = (srv.seen[0]!.body.messages as { content: unknown }[])[1]!.content
    expect(user).toEqual([
      { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,AAAA' } },
      { type: 'text', text: '请识别这张图片。' }
    ])
  })

  it('Ollama：只有视觉模型支持；图片放在 images 里', async () => {
    const srv = await serve((path, body) =>
      path === '/api/show'
        ? { capabilities: body.model === 'llava-test' ? ['completion', 'vision'] : ['completion'] }
        : { model: String(body.model), message: { content: VISION_JSON } }
    )
    const vision = createAdapter({ kind: 'ollama', model: 'llava-test', baseUrl: srv.url, command: null }, env)!
    const text = createAdapter({ kind: 'ollama', model: 'text-only-test', baseUrl: srv.url, command: null }, env)!
    expect(await vision.supportsVision!()).toBe(true)
    expect(await text.supportsVision!()).toBe(false)
    expect((await vision.see!(req)).ok).toBe(true)
    const chat = srv.seen.find((x) => x.path === '/api/chat')!
    expect((chat.body.messages as { images?: string[] }[])[1]!.images).toEqual(['AAAA'])
  })

  it('Anthropic：base64 图片块在文字前面', async () => {
    const srv = await serve(() => ({
      id: 'msg_test',
      type: 'message',
      role: 'assistant',
      model: 'claude-haiku-5-5',
      content: [{ type: 'text', text: VISION_JSON }],
      stop_reason: 'end_turn',
      stop_sequence: null,
      usage: { input_tokens: 10, output_tokens: 5 }
    }))
    const a = createAdapter({ kind: 'anthropic', model: 'claude-haiku-5-5', baseUrl: srv.url, command: null }, env)!
    expect(await a.supportsVision!()).toBe(true)
    const r = await a.see!(req)
    expect(r.ok).toBe(true)
    const msg = (srv.seen[0]!.body.messages as { content: unknown }[])[0]!.content
    expect(msg).toEqual([
      { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'AAAA' } },
      { type: 'text', text: '请识别这张图片。' }
    ])
  })

  it('CLI 不能看图（没有看图方法）', () => {
    for (const kind of ['claude_cli', 'codex_cli'] as const) {
      const a = createAdapter({ kind, model: '', baseUrl: null, command: null }, env)!
      expect(a.see).toBeUndefined()
      expect(a.supportsVision).toBeUndefined()
    }
  })
})

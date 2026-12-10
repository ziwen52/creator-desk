/**
 * 发件箱「人工确认」模式：打开对话、填好内容，由我在 WhatsApp 里按发送。
 * 内容同时复制到剪贴板：如果输入框没有拿到焦点，可以直接 Ctrl+V。图片需要我手动添加。
 */
import { clipboard } from 'electron'
import { z } from 'zod'
import type { OutboxTask } from '../../core/outbox'
import { viewState } from './view'

const openResultSchema = z.union([z.object({ ok: z.literal(true) }), z.object({ error: z.literal('NOT_REGISTERED') })])
const delay = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

export async function presentInWhatsApp(task: OutboxTask, showWhatsApp: () => void): Promise<void> {
  clipboard.writeText(task.body)
  showWhatsApp()
  const client = viewState.client
  const view = viewState.view
  if (!client || !view) throw new Error('WhatsApp 视图未创建')
  const r = openResultSchema.parse(await client.request('openChat', { phone: task.phone }, 30_000))
  if ('error' in r) throw new Error('号码未注册 WhatsApp')
  // 等对话打开、输入框拿到焦点
  await delay(800)
  view.webContents.focus()
  await view.webContents.insertText(task.body)
}

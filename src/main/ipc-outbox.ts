/** 「话术」「发件箱」页和安全阀的 IPC。入参一律用 zod 校验。 */
import { ipcMain } from 'electron'
import { z } from 'zod'
import { STAGES } from '../core/creators'
import type { Db } from '../core/db'
import type { Clock } from '../core/clock'
import { cancelTask, countByStatus, getOutboxSettings, listTasks, requeueTask, TASK_STATUSES } from '../core/outbox'
import {
  brandInputSchema,
  deleteBrand,
  deleteTemplate,
  imageDataUri,
  imageNameSchema,
  importTemplates,
  listBrands,
  listTemplates,
  MAX_IMAGE_BYTES,
  MAX_IMAGES,
  MAX_ROUND,
  parseBlocks,
  PURPOSES,
  EXAMPLE_TAGS,
  readDocument,
  saveBrand,
  saveImage,
  saveTemplate,
  TEMPLATE_VARS,
  templateInputSchema
} from '../core/templates'
import { IPC, type OutboxStatusView, type TemplatesMeta } from '../preload/api'
import type { OutboxRunner } from './outbox-runner'

const idSchema = z.number().int().positive()
const optionalId = idSchema.nullable()
const bytesSchema = (max: number) => z.instanceof(Uint8Array).refine((b) => b.length <= max, `文件超过 ${Math.round(max / 1048576)}MB`)
const importedSchema = z
  .array(
    z.object({
      category: z.string().max(200),
      name: z.string().max(200),
      purpose: z.enum(PURPOSES),
      tag: z.enum(EXAMPLE_TAGS).nullable(),
      round: z.number().int().min(2).max(MAX_ROUND).nullable(),
      stages: z.array(z.string().max(40)).max(20),
      brands: z.array(z.string().max(100)).max(50),
      body: z.string().max(5000),
      note: z.string().max(5000),
      images: z.array(z.string().max(8 * 1024 * 1024)).max(MAX_IMAGES),
      enabled: z.boolean(),
      warnings: z.array(z.string()).max(50)
    })
  )
  .max(2000)

export function registerOutboxIpc(deps: { db: Db; clock: Clock; imagesDir: string; runner: OutboxRunner; changed: () => void }): void {
  const { db, clock, imagesDir, runner } = deps

  // ---------- 话术与品牌 ----------
  ipcMain.handle(IPC.templatesList, () => listTemplates(db))
  ipcMain.handle(IPC.templatesMeta, (): TemplatesMeta => ({ variables: [...TEMPLATE_VARS], defaultName: getOutboxSettings(db).defaultName }))
  ipcMain.handle(IPC.templatesSave, (_e, id: unknown, input: unknown) => saveTemplate(db, clock, optionalId.parse(id), templateInputSchema.parse(input)))
  ipcMain.handle(IPC.templatesRemove, (_e, id: unknown) => deleteTemplate(db, idSchema.parse(id)))
  ipcMain.handle(IPC.templatesImportDoc, async (_e, name: unknown, bytes: unknown) => {
    const doc = await readDocument(z.string().min(1).max(255).parse(name), bytesSchema(50 * 1024 * 1024).parse(bytes))
    return { ...parseBlocks(doc.blocks, STAGES), messages: doc.messages.slice(0, 20) }
  })
  ipcMain.handle(IPC.templatesImportApply, (_e, items: unknown) => importTemplates(db, clock, imagesDir, importedSchema.parse(items)))

  ipcMain.handle(IPC.brandsList, () => listBrands(db))
  ipcMain.handle(IPC.brandsSave, (_e, id: unknown, input: unknown) => {
    const b = saveBrand(db, clock, optionalId.parse(id), brandInputSchema.parse(input))
    deps.changed()
    return b
  })
  ipcMain.handle(IPC.brandsRemove, (_e, id: unknown) => deleteBrand(db, idSchema.parse(id)))

  ipcMain.handle(IPC.imagesSave, (_e, bytes: unknown) => saveImage(imagesDir, bytesSchema(MAX_IMAGE_BYTES).parse(bytes)))
  ipcMain.handle(IPC.imagesData, (_e, name: unknown) => imageDataUri(imagesDir, imageNameSchema.parse(name)))

  // ---------- 发件箱 ----------
  ipcMain.handle(IPC.outboxList, (_e, statuses: unknown) => listTasks(db, { statuses: z.array(z.enum(TASK_STATUSES)).max(5).parse(statuses), limit: 2000 }))
  ipcMain.handle(IPC.outboxStatus, (): OutboxStatusView => ({
    counts: countByStatus(db),
    awaitingManual: runner.outbox.awaitingManual(),
    lastTick: runner.lastTick()
  }))
  ipcMain.handle(IPC.outboxCancel, (_e, id: unknown) => {
    const taskId = idSchema.parse(id)
    if (runner.outbox.awaitingManual() === taskId) return runner.outbox.abandonManual('我取消了')
    const ok = cancelTask(db, clock, taskId, '我取消了')
    deps.changed()
    return ok
  })
  ipcMain.handle(IPC.outboxRetry, (_e, id: unknown) => {
    const ok = requeueTask(db, clock, idSchema.parse(id))
    deps.changed()
    return ok
  })
  ipcMain.handle(IPC.outboxManualDone, () => runner.outbox.completeManual(null))
  ipcMain.handle(IPC.outboxManualAbandon, () => runner.outbox.abandonManual())
}

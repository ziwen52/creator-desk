/** 「达人」页的 IPC：列表、批量修改、导入、导出、发送开场白。入参一律用 zod 校验。 */
import { writeFile } from 'node:fs/promises'
import { dialog, ipcMain, type BrowserWindow } from 'electron'
import { z } from 'zod'
import type { Clock } from '../core/clock'
import {
  applyImport,
  COOP_TYPES,
  creatorBrands,
  creatorFilterSchema,
  editablePatchSchema,
  creatorsToCsv,
  detectMapping,
  IMPORT_FIELD_LABELS,
  IMPORT_FIELDS,
  listCreators,
  mappingSchema,
  parsePasted,
  parseSpreadsheet,
  previewImport,
  getCreator,
  STAGES,
  updateCreators
} from '../core/creators'
import { getSetting, setSetting, type Db } from '../core/db'
import { deleteRunsFor } from '../core/ai'
import { forgetCreators, setStageManually, type FlowContext } from '../core/flow'
import { enqueueOpeners } from '../core/outbox'
import { listBrands } from '../core/templates'
import { IPC, type CreatorsMeta, type ImportTable } from '../preload/api'

const COUNTRY_KEY = 'creators.defaultCountryCode'
const MAX_FILE_BYTES = 20 * 1024 * 1024

const idsSchema = z.array(z.number().int().positive()).min(1).max(100_000)
const tableSchema = z.array(z.array(z.string().max(10_000)).max(300)).max(100_000)
const countrySchema = z.string().regex(/^\d{0,4}$/, '国家区号只能是 1~4 位数字')
const sourceSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('paste'), text: z.string().max(10 * 1024 * 1024) }),
  z.object({
    kind: z.literal('file'),
    name: z.string().min(1).max(255),
    bytes: z.instanceof(Uint8Array).refine((b) => b.length <= MAX_FILE_BYTES, '文件超过 20MB')
  })
])
const choicesSchema = z.record(z.string().regex(/^\d+$/), z.string().max(40)).transform((r) =>
  Object.fromEntries(Object.entries(r).map(([k, v]) => [Number(k), v]))
)

export function registerCreatorsIpc(deps: {
  db: Db
  clock: Clock
  getWindow: () => BrowserWindow | null
  changed: () => void
  /** 改阶段、删除都交给流程引擎（写变化记录、取消待发任务） */
  flow: FlowContext
  /** 删除达人时清掉内存里等着的 AI 调用 */
  forgetAi: (id: number) => void
}): void {
  const { db, clock, changed } = deps

  ipcMain.handle(IPC.creatorsMeta, (): CreatorsMeta => {
    const code = getSetting(db, COUNTRY_KEY)
    const brands = new Set([...listBrands(db).map((b) => b.name), ...creatorBrands(db)])
    return {
      stages: [...STAGES],
      coopTypes: [...COOP_TYPES],
      brands: [...brands].sort(),
      importFields: IMPORT_FIELDS.map((value) => ({ value, label: IMPORT_FIELD_LABELS[value] })),
      defaultCountryCode: typeof code === 'string' ? code : ''
    }
  })

  ipcMain.handle(IPC.creatorsList, (_e, filter: unknown) => listCreators(db, creatorFilterSchema.parse(filter)))

  ipcMain.handle(IPC.creatorsUpdate, (_e, ids: unknown, patch: unknown) => {
    const list = idsSchema.parse(ids)
    // 黑名单只能通过「标记为骗子」设置，这里不接受
    const { stage, ...rest } = editablePatchSchema.parse(patch)
    if (stage !== undefined) {
      for (const id of list) if (getCreator(db, id)?.stage !== stage) setStageManually(deps.flow, id, stage, '在编辑框里修改')
    }
    const n = Object.keys(rest).length > 0 ? updateCreators(db, clock, list, rest) : list.length
    changed()
    return n
  })

  ipcMain.handle(IPC.creatorsRemove, (_e, ids: unknown) => {
    const list = idsSchema.parse(ids)
    // AI 记录跟着达人一起删
    for (const id of list) {
      deps.forgetAi(id)
      deleteRunsFor(db, id)
    }
    const n = forgetCreators(deps.flow, list)
    changed()
    return n
  })

  ipcMain.handle(IPC.creatorsImportParse, (_e, source: unknown): ImportTable => {
    const s = sourceSchema.parse(source)
    const table = s.kind === 'paste' ? parsePasted(s.text) : parseSpreadsheet(s.name, s.bytes)
    if (table.length < 2) throw new Error('没有读到数据：第一行应该是表头，下面是达人')
    return { table, mapping: detectMapping(table[0]!) }
  })

  ipcMain.handle(IPC.creatorsImportPreview, (_e, table: unknown, mapping: unknown, code: unknown) => {
    const defaultCountryCode = countrySchema.parse(code)
    setSetting(db, clock, COUNTRY_KEY, defaultCountryCode)
    return previewImport(db, tableSchema.parse(table), mappingSchema.parse(mapping), { defaultCountryCode })
  })

  ipcMain.handle(IPC.creatorsImportApply, (_e, table: unknown, mapping: unknown, choices: unknown, code: unknown) => {
    const r = applyImport(db, clock, tableSchema.parse(table), mappingSchema.parse(mapping), choicesSchema.parse(choices), {
      defaultCountryCode: countrySchema.parse(code)
    })
    changed()
    return r
  })

  ipcMain.handle(IPC.creatorsExportCsv, async (_e, filter: unknown) => {
    const list = listCreators(db, creatorFilterSchema.parse(filter))
    const win = deps.getWindow()
    const options = { title: '导出达人', defaultPath: '达人.csv', filters: [{ name: 'CSV', extensions: ['csv'] }] }
    const r = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options)
    if (r.canceled || !r.filePath) return null
    await writeFile(r.filePath, creatorsToCsv(list), 'utf8')
    return r.filePath
  })

  ipcMain.handle(IPC.creatorsSendOpeners, (_e, ids: unknown, mode: unknown) => {
    const r = enqueueOpeners(db, clock, idsSchema.parse(ids), z.enum(['auto', 'manual']).parse(mode))
    changed()
    return r
  })
}

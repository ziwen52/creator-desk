/** 「达人」页：列表、批量修改、导入、导出、发送开场白。入参已按契约校验。 */
import { writeFile } from 'node:fs/promises'
import { dialog, type BrowserWindow } from 'electron'
import { deleteRunsFor } from '../../core/ai'
import type { Clock } from '../../core/clock'
import {
  applyImport,
  COOP_TYPES,
  creatorBrands,
  creatorsToCsv,
  detectMapping,
  getCreator,
  getDefaultCountryCode,
  IMPORT_FIELD_LABELS,
  IMPORT_FIELDS,
  listCreators,
  parsePasted,
  parseSpreadsheet,
  previewImport,
  saveDefaultCountryCode,
  STAGES,
  updateCreators
} from '../../core/creators'
import type { Db } from '../../core/db'
import { enqueueOpeners, forgetCreators, fieldFilled, setStageManually, type FlowContext } from '../../core/flow'
import { listBrands } from '../../core/templates'
import { contract } from '../../contract'
import { handle } from './handle'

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

  handle(contract.creators.meta, () => {
    const brands = new Set([...listBrands(db).map((b) => b.name), ...creatorBrands(db)])
    return {
      stages: [...STAGES],
      coopTypes: [...COOP_TYPES],
      brands: [...brands].sort(),
      importFields: IMPORT_FIELDS.map((value) => ({ value, label: IMPORT_FIELD_LABELS[value] })),
      defaultCountryCode: getDefaultCountryCode(db)
    }
  })

  handle(contract.creators.saveCountryCode, (code) => saveDefaultCountryCode(db, clock, code))

  handle(contract.creators.list, (filter) => listCreators(db, filter))

  handle(contract.creators.update, (list, patch) => {
    const { stage, ...rest } = patch
    if (stage !== undefined) {
      for (const id of list) if (getCreator(db, id)?.stage !== stage) setStageManually(deps.flow, id, stage, '在编辑框里修改')
    }
    // 亚马逊主页 / TK 账号：值真的变了才算「填上」（编辑框会把没改的字段也一起提交）
    const refilled = list.flatMap((id) => {
      const c = getCreator(db, id)
      if (!c) return []
      return ([['amazon', rest.amazonUrl, c.amazonUrl], ['tk', rest.tkAccount, c.tkAccount]] as const).filter(([, next, old]) => next && next !== old).map(([item]) => ({ id, item }))
    })
    const n = Object.keys(rest).length > 0 ? updateCreators(db, clock, list, rest) : list.length
    // 对应的清单项还是「未收到」就变成「待审核」
    for (const f of refilled) fieldFilled(deps.flow, f.id, f.item, '手动')
    changed()
    return n
  })

  handle(contract.creators.remove, (list) => {
    // AI 记录跟着达人一起删
    for (const id of list) {
      deps.forgetAi(id)
      deleteRunsFor(db, id)
    }
    const n = forgetCreators(deps.flow, list)
    changed()
    return n
  })

  handle(contract.creators.importParse, (s) => {
    const table = s.kind === 'paste' ? parsePasted(s.text) : parseSpreadsheet(s.name, s.bytes)
    if (table.length < 2) throw new Error('没有读到数据：第一行应该是表头，下面是达人')
    return { table, mapping: detectMapping(table[0]!) }
  })

  handle(contract.creators.importPreview, (table, mapping, defaultCountryCode) => {
    saveDefaultCountryCode(db, clock, defaultCountryCode)
    return previewImport(db, table, mapping, { defaultCountryCode })
  })

  handle(contract.creators.importApply, (table, mapping, choices, defaultCountryCode) => {
    const r = applyImport(db, clock, table, mapping, choices, { defaultCountryCode })
    changed()
    return r
  })

  handle(contract.creators.exportCsv, async (filter) => {
    const list = listCreators(db, filter)
    const win = deps.getWindow()
    const options = { title: '导出达人', defaultPath: '达人.csv', filters: [{ name: 'CSV', extensions: ['csv'] }] }
    const r = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options)
    if (r.canceled || !r.filePath) return null
    await writeFile(r.filePath, creatorsToCsv(list), 'utf8')
    return r.filePath
  })

  handle(contract.creators.sendOpeners, (ids, mode) => {
    const r = enqueueOpeners(db, clock, ids, mode)
    changed()
    return r
  })
}

import type { Clock } from '../clock'
import { nextId, type Db } from '../db'
import { STAGE } from '../stages'
import { emitCreatorChange } from './changes'
import {
  BOOLEAN_FIELDS,
  creatorPatchSchema,
  DEFAULT_COOP_TYPE,
  FIRST_STAGE,
  PATCH_COLUMNS,
  toCreator,
  type Creator,
  type CreatorFilter,
  type CreatorPatch,
  type CreatorRow
} from './model'

/** 新增达人；号码已存在时只在传了名字时更新名字。号码须已整理成纯数字。 */
export function upsertCreator(db: Db, clock: Clock, phone: string, name: string | null = null): Creator {
  db.prepare(
    `INSERT INTO creators (id, phone, name, stage, coop_type, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(phone) DO UPDATE SET name = COALESCE(excluded.name, creators.name)`
  ).run(nextId(db, 'creators'), phone, name, FIRST_STAGE, DEFAULT_COOP_TYPE, clock.now(), clock.now())
  return getCreatorByPhone(db, phone)!
}

export function getCreatorByPhone(db: Db, phone: string): Creator | null {
  const row = db.prepare('SELECT * FROM creators WHERE phone = ?').get(phone) as CreatorRow | undefined
  return row ? toCreator(row) : null
}

export function getCreator(db: Db, id: number): Creator | null {
  const row = db.prepare('SELECT * FROM creators WHERE id = ?').get(id) as CreatorRow | undefined
  return row ? toCreator(row) : null
}

export function listCreators(db: Db, filter: CreatorFilter = {}): Creator[] {
  const where: string[] = []
  const params: unknown[] = []
  const search = filter.search?.trim()
  if (search) {
    const like = `%${search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`
    where.push(
      `(phone LIKE ? ESCAPE '\\' OR name LIKE ? ESCAPE '\\' OR tk_account LIKE ? ESCAPE '\\' OR note LIKE ? ESCAPE '\\' OR order_no LIKE ? ESCAPE '\\')`
    )
    params.push(like, like, like, like, like)
  }
  if (filter.stages && filter.stages.length > 0) {
    where.push(`stage IN (${filter.stages.map(() => '?').join(', ')})`)
    params.push(...filter.stages)
  }
  const brandConds: string[] = []
  if (filter.brands && filter.brands.length > 0) {
    brandConds.push(`brand IN (${filter.brands.map(() => '?').join(', ')})`)
    params.push(...filter.brands)
  }
  if (filter.noBrand) brandConds.push(`(brand IS NULL OR brand = '')`)
  if (brandConds.length > 0) where.push(`(${brandConds.join(' OR ')})`)
  for (const [key, col] of [['blacklisted', 'blacklisted'], ['fromHistory', 'from_history'], ['scammer', 'scammer']] as const) {
    const v = filter[key]
    if (v === undefined) continue
    where.push(`${col} = ?`)
    params.push(v ? 1 : 0)
  }
  const DONE = `IN ('通过', '跳过')`
  const CHECKLIST_SQL: Record<string, string> = {
    amazon_review: `amazon_status = '待审核'`,
    tk_review: `tk_status = '待审核'`,
    video_review: `video_status = '待审核'`,
    form_review: `form_status = '待核对'`,
    any_review: `(amazon_status = '待审核' OR tk_status = '待审核' OR video_status = '待审核' OR form_status = '待核对')`,
    missing: `stage = '${STAGE.prep}' AND (amazon_status = '未收到' OR tk_status = '未收到' OR video_status = '未收到' OR form_status = '未填')`,
    ready: `stage = '${STAGE.prep}' AND amazon_status ${DONE} AND tk_status ${DONE} AND video_status ${DONE} AND form_status ${DONE} AND policy IS NOT NULL AND policy != ''`
  }
  if (filter.checklist) where.push(CHECKLIST_SQL[filter.checklist]!)
  if (filter.origin === 'inbound') where.push(`source = '主动联系'`)
  else if (filter.origin === 'history') where.push('from_history = 1')
  else if (filter.origin === 'outreach') where.push(`(source IS NULL OR source != '主动联系') AND from_history = 0`)
  const sql = `SELECT * FROM creators ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY created_at, id`
  return (db.prepare(sql).all(...params) as CreatorRow[]).map(toCreator)
}

/** 已有的号码（导入去重用）。 */
export function existingPhones(db: Db): Set<string> {
  return new Set((db.prepare('SELECT phone FROM creators').all() as { phone: string }[]).map((r) => r.phone))
}

/** 已用过的品牌名（筛选下拉框用）。 */
export function creatorBrands(db: Db): string[] {
  const rows = db.prepare(`SELECT DISTINCT brand FROM creators WHERE brand IS NOT NULL AND brand != '' ORDER BY brand`).all() as {
    brand: string
  }[]
  return rows.map((r) => r.brand)
}

/** 号码 → 名字，供界面显示。 */
export function creatorNames(db: Db): Map<string, string> {
  const rows = db.prepare('SELECT phone, name FROM creators WHERE name IS NOT NULL').all() as { phone: string; name: string }[]
  return new Map(rows.map((r) => [r.phone, r.name]))
}

function toDbValue(key: keyof CreatorPatch, value: unknown): unknown {
  if (BOOLEAN_FIELDS.has(key)) return value ? 1 : 0
  if (key === 'coopType' && (value === null || value === '')) return DEFAULT_COOP_TYPE
  if (typeof value === 'string' && value === '') return null
  return value
}

/**
 * 批量修改（单个编辑也走这里）。改了合作阶段的达人同时更新「阶段更新时间」；每位达人改完发一次「资料变了」（见 changes.ts）。
 * 返回实际修改的达人数。
 */
export function updateCreators(db: Db, clock: Clock, ids: number[], patchInput: CreatorPatch): number {
  const patch = creatorPatchSchema.parse(patchInput)
  // 手动改了 TK 账号 / 亚马逊主页 = 我确认过了，去掉「AI 提取，待确认」
  if (patch.tkAccount !== undefined && patch.tkAccountAi === undefined) patch.tkAccountAi = false
  if (patch.amazonUrl !== undefined && patch.amazonUrlAi === undefined) patch.amazonUrlAi = false
  const keys = Object.keys(patch) as (keyof CreatorPatch)[]
  if (keys.length === 0 || ids.length === 0) return 0
  const now = clock.now()
  const sets = keys.map((k) => `${PATCH_COLUMNS[k]} = ?`)
  const values = keys.map((k) => toDbValue(k, patch[k]))
  const update = db.prepare(`UPDATE creators SET ${sets.join(', ')}, updated_at = ? WHERE id = ?`)
  const stageTouch = db.prepare('UPDATE creators SET stage_updated_at = ? WHERE id = ?')
  let changed = 0
  db.transaction(() => {
    for (const id of ids) {
      const old = getCreator(db, id)
      if (!old) continue
      changed += update.run(...values, now, id).changes
      if (patch.stage !== undefined && patch.stage !== old.stage) stageTouch.run(now, id)
      emitCreatorChange(db, { before: old, after: getCreator(db, id)! })
    }
  })()
  return changed
}

export function deleteCreators(db: Db, ids: number[]): number {
  const del = db.prepare('DELETE FROM creators WHERE id = ?')
  let n = 0
  db.transaction(() => {
    for (const id of ids) n += del.run(id).changes
  })()
  return n
}

export interface NewCreator extends CreatorPatch {
  phone: string
}

/** 插入一个新达人（号码已存在时返回 null，不覆盖）。 */
export function insertCreator(db: Db, clock: Clock, input: NewCreator): Creator | null {
  const { phone, ...rest } = input
  const patch = creatorPatchSchema.parse(rest)
  const now = clock.now()
  const keys = Object.keys(patch) as (keyof CreatorPatch)[]
  const cols = ['id', 'phone', 'created_at', 'updated_at', ...keys.map((k) => PATCH_COLUMNS[k])]
  const vals: unknown[] = [nextId(db, 'creators'), phone, now, now, ...keys.map((k) => toDbValue(k, patch[k]))]
  if (!keys.includes('stage')) {
    cols.push('stage')
    vals.push(FIRST_STAGE)
  }
  if (!keys.includes('coopType')) {
    cols.push('coop_type')
    vals.push(DEFAULT_COOP_TYPE)
  }
  cols.push('stage_updated_at')
  vals.push(now)
  const res = db
    .prepare(`INSERT INTO creators (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')}) ON CONFLICT(phone) DO NOTHING`)
    .run(...vals)
  return res.changes > 0 ? getCreatorByPhone(db, phone) : null
}

/** 主动联系、只拿到 LID 的号码：先用 LID 对话标识建档，标「号码待解析」。已存在时返回 null。 */
export function insertPendingCreator(db: Db, clock: Clock, chatId: string, input: CreatorPatch): Creator | null {
  const c = insertCreator(db, clock, { phone: chatId, ...input })
  if (!c) return null
  db.prepare('UPDATE creators SET phone_pending = 1 WHERE id = ?').run(c.id)
  return getCreator(db, c.id)
}

/** 修正号码（「检查号码格式」补国家区号）：新号码已被别的记录占用时抛错，由调用方先合并。 */
export function setCreatorPhone(db: Db, clock: Clock, id: number, phone: string): Creator {
  db.prepare('UPDATE creators SET phone = ?, updated_at = ? WHERE id = ?').run(phone, clock.now(), id)
  return getCreator(db, id)!
}

/** 换算出了手机号：把「号码待解析」的记录改成真实号码（号码已被别的记录占用时抛错，由调用方先合并）。 */
export function resolveCreatorPhone(db: Db, clock: Clock, id: number, phone: string): Creator {
  db.prepare('UPDATE creators SET phone = ?, phone_pending = 0, updated_at = ? WHERE id = ? AND phone_pending = 1').run(phone, clock.now(), id)
  return getCreator(db, id)!
}

import type { Clock } from '../clock'
import { getSetting, setSetting, type Db } from '../db'
import { brandProblems, complianceProblems } from './compliance'
import {
  brandInputSchema,
  templateInputSchema,
  type Brand,
  type BrandInput,
  type ExampleTag,
  type Purpose,
  type Template,
  type TemplateInput
} from './types'

const json = (v: string): string[] => {
  const parsed = JSON.parse(v) as unknown
  return Array.isArray(parsed) ? parsed.map(String) : []
}

// ---------- 品牌 ----------

interface BrandRow {
  id: number
  name: string
  tk_account: string | null
  hashtags: string | null
  disclosure: string | null
  video_requirements: string | null
  facts: string | null
  links: string | null
  images: string
  created_at: number
  updated_at: number
}

const toBrand = (r: BrandRow): Brand => ({
  id: r.id,
  name: r.name,
  tkAccount: r.tk_account,
  hashtags: r.hashtags,
  disclosure: r.disclosure,
  videoRequirements: r.video_requirements,
  facts: r.facts,
  links: r.links,
  images: json(r.images),
  createdAt: r.created_at,
  updatedAt: r.updated_at
})

export function listBrands(db: Db): Brand[] {
  return (db.prepare('SELECT * FROM brands ORDER BY name').all() as BrandRow[]).map(toBrand)
}

export function getBrandByName(db: Db, name: string): Brand | null {
  const row = db.prepare('SELECT * FROM brands WHERE name = ?').get(name) as BrandRow | undefined
  return row ? toBrand(row) : null
}

/** 新增（id 为空）或修改品牌；违反合规底线时抛错。 */
export function saveBrand(db: Db, clock: Clock, id: number | null, input: BrandInput): Brand {
  const b = brandInputSchema.parse(input)
  const problems = brandProblems(b)
  if (problems.length > 0) throw new Error(problems.join('；'))
  const now = clock.now()
  const values = [b.name, b.tkAccount, b.hashtags, b.disclosure, b.videoRequirements, b.facts, b.links, JSON.stringify(b.images)]
  try {
    if (id === null) {
      db.prepare(
        `INSERT INTO brands (name, tk_account, hashtags, disclosure, video_requirements, facts, links, images, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(...values, now, now)
    } else {
      const res = db
        .prepare(
          `UPDATE brands SET name = ?, tk_account = ?, hashtags = ?, disclosure = ?, video_requirements = ?, facts = ?, links = ?,
           images = ?, updated_at = ? WHERE id = ?`
        )
        .run(...values, now, id)
      if (res.changes === 0) throw new Error('品牌不存在')
    }
  } catch (error) {
    if (error instanceof Error && /UNIQUE/.test(error.message)) throw new Error(`已有同名品牌：${b.name}`)
    throw error
  }
  return getBrandByName(db, b.name)!
}

export function deleteBrand(db: Db, id: number): void {
  db.prepare('DELETE FROM brands WHERE id = ?').run(id)
}

// ---------- 话术 ----------

interface TemplateRow {
  id: number
  code: string
  name: string
  purpose: Purpose
  tag: ExampleTag | null
  round: number | null
  stages: string
  brands: string
  body: string
  images: string
  enabled: number
  created_at: number
  updated_at: number
}

const toTemplate = (r: TemplateRow): Template => ({
  id: r.id,
  code: r.code,
  name: r.name,
  purpose: r.purpose,
  tag: r.tag,
  round: r.round,
  stages: json(r.stages),
  brands: json(r.brands),
  body: r.body,
  images: json(r.images),
  enabled: r.enabled === 1,
  createdAt: r.created_at,
  updatedAt: r.updated_at
})

const SEQ_KEY = 'templates.nextCode'

/** 下一个编号（只增不减，删除的编号不复用）。 */
function nextCode(db: Db, clock: Clock): string {
  const stored = Number(getSetting(db, SEQ_KEY) ?? 1)
  const row = db.prepare(`SELECT MAX(CAST(SUBSTR(code, 2) AS INTEGER)) AS n FROM templates WHERE code LIKE 'T%'`).get() as {
    n: number | null
  }
  const n = Math.max(Number.isFinite(stored) ? stored : 1, (row.n ?? 0) + 1)
  setSetting(db, clock, SEQ_KEY, n + 1)
  return `T${n}`
}

export function listTemplates(db: Db): Template[] {
  return (db.prepare('SELECT * FROM templates ORDER BY purpose, tag, round, id').all() as TemplateRow[]).map(toTemplate)
}

export function getTemplate(db: Db, id: number): Template | null {
  const row = db.prepare('SELECT * FROM templates WHERE id = ?').get(id) as TemplateRow | undefined
  return row ? toTemplate(row) : null
}

/** 新增（id 为空）或修改话术；编辑不改编号。违反合规底线时抛错。 */
export function saveTemplate(db: Db, clock: Clock, id: number | null, input: TemplateInput): Template {
  const t = templateInputSchema.parse(input)
  const problems = complianceProblems(t.body)
  if (problems.length > 0) throw new Error(problems.join('；'))
  const now = clock.now()
  const values = [t.name, t.purpose, t.tag, t.round, JSON.stringify(t.stages), JSON.stringify(t.brands), t.body, JSON.stringify(t.images), t.enabled ? 1 : 0]
  return db.transaction((): Template => {
    if (id === null) {
      const res = db
        .prepare(
          `INSERT INTO templates (code, name, purpose, tag, round, stages, brands, body, images, enabled, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(nextCode(db, clock), ...values, now, now)
      return getTemplate(db, Number(res.lastInsertRowid))!
    }
    const res = db
      .prepare(
        `UPDATE templates SET name = ?, purpose = ?, tag = ?, round = ?, stages = ?, brands = ?, body = ?, images = ?, enabled = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(...values, now, id)
    if (res.changes === 0) throw new Error('话术不存在')
    return getTemplate(db, id)!
  })()
}

export function setTemplateEnabled(db: Db, clock: Clock, id: number, enabled: boolean): void {
  db.prepare('UPDATE templates SET enabled = ?, updated_at = ? WHERE id = ?').run(enabled ? 1 : 0, clock.now(), id)
}

export function deleteTemplate(db: Db, id: number): void {
  db.prepare('DELETE FROM templates WHERE id = ?').run(id)
}

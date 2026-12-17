/**
 * 按格式从 .docx / .md / .txt 导入话术（参考旧插件 scripts/docimport.js）。
 *
 * 推荐格式：
 *   ## 话术名称（二级标题，每个二级标题是一条话术）
 *   阶段：已建联, 沟通中      ← 以「阶段 / 用途 / 品牌 / 备注」开头的行是属性（中英文冒号都行）
 *   用途：范例（开场白 / 产品图片 / 范例；认不出的按范例）
 *   正文……（其余文字；正文里的图片按顺序归到这条话术）
 *
 * 兼容格式：一级标题或单独一行的加粗文字是分类，下面是两列表格（左列发送内容、右列备注）；
 * 每一行是一条话术，名称 = 分类名-序号，单元格里的图片归到这一行。
 */
import mammoth from 'mammoth'
import { blocksFromHtml, blocksFromMarkdown, type Block } from './blocks'
import { LEGACY_STAGE_NAMES } from '../stages'
import { MAX_IMAGES, type Purpose } from './types'

export interface ImportedTemplate {
  category: string
  name: string
  purpose: Purpose
  /** 适用阶段（范例按这个挑给 AI 参考） */
  stages: string[]
  brands: string[]
  body: string
  note: string
  /** data URI，确认导入时才存成文件 */
  images: string[]
  enabled: boolean
  warnings: string[]
}

/** 读取文档 → 块 */
export async function readDocument(fileName: string, bytes: Uint8Array): Promise<{ blocks: Block[]; messages: string[] }> {
  const name = fileName.toLowerCase()
  if (name.endsWith('.docx')) {
    const result = await mammoth.convertToHtml({ buffer: Buffer.from(bytes) })
    return { blocks: blocksFromHtml(result.value), messages: result.messages.map((m) => m.message) }
  }
  if (name.endsWith('.doc')) throw new Error('不支持旧版 .doc 文件：请用 Word 或 WPS 另存为 .docx 后再导入')
  if (/\.(md|markdown|txt)$/.test(name)) return { blocks: blocksFromMarkdown(new TextDecoder('utf-8').decode(bytes)), messages: [] }
  throw new Error('只支持 .docx、.md、.txt 文件（飞书文档请先导出为 .docx）')
}

/** 「用途」文字 → 开场白 / 产品图片 / 范例。M3 的跟进、停留提醒、索取资料等都按范例导入。认不出返回 null（按范例导入并提示）。 */
export function parsePurpose(text: string): Purpose | null {
  const t = text.trim().toLowerCase()
  if (!t) return null
  if (/开场|打招呼|开发信|首次|opener|greeting/.test(t)) return 'opener'
  if (/产品图|图片|photo|image/.test(t)) return 'product_images'
  if (/范例|example|跟进|follow|round|轮|验证视频|verification|资料|主页|profile|填表|表单|form|再次联系|再联系|recontact|通知|notice|停留|超时|催|nudge|回复|reply/.test(t)) return 'example'
  return null
}

const splitList = (s: string): string[] =>
  s
    .split(/[,，、/;；]/)
    .map((x) => x.trim())
    .filter(Boolean)

const ATTRS: [string, RegExp][] = [
  ['stages', /^(阶段|适用阶段|stages?)\s*[:：]\s*(.*)$/i],
  ['purpose', /^(用途|类型|purpose|type)\s*[:：]\s*(.*)$/i],
  ['brands', /^(品牌|适用品牌|brands?)\s*[:：]\s*(.*)$/i],
  ['note', /^(备注|note|关键词|关键字|keywords?|语言|language|意图|intent)\s*[:：]\s*(.*)$/i]
]

const HEADER_WORDS = /^(english|英文|中文|中文翻译|翻译|内容|话术|备注|原文|译文|chinese|translation|script|note)$/i

function newItem(fields: Partial<ImportedTemplate>, category: string): ImportedTemplate {
  const guess = parsePurpose(category)
  const base: ImportedTemplate = {
    category,
    name: '',
    purpose: guess ?? 'example',
    stages: [],
    brands: [],
    body: '',
    note: '',
    images: [],
    enabled: true,
    warnings: guess ? [] : ['认不出用途，按「范例」导入，可以在预览里修改']
  }
  return { ...base, ...fields }
}

/** 属性行写进话术；不是属性行返回 false。 */
function applyAttr(item: ImportedTemplate, line: string, stages: readonly string[]): boolean {
  for (const [key, re] of ATTRS) {
    const m = re.exec(line.trim())
    if (!m) continue
    const value = m[2]!.trim()
    if (key === 'stages') {
      // 旧文档里的「已回复」「有意向」已合并为「沟通中」
      const list = [...new Set(splitList(value).map((s) => LEGACY_STAGE_NAMES[s] ?? s))]
      const unknown = list.filter((s) => !stages.includes(s))
      item.stages = list.filter((s) => stages.includes(s))
      if (unknown.length) item.warnings.push(`不认识的阶段：${unknown.join('、')}`)
    } else if (key === 'purpose') {
      const p = parsePurpose(value)
      item.warnings = item.warnings.filter((w) => !w.startsWith('认不出用途'))
      item.purpose = p ?? 'example'
      if (!p) item.warnings.push(`不认识的用途「${value}」，按「范例」导入`)
    } else if (key === 'brands') item.brands = splitList(value)
    else item.note = [item.note, `${m[1]}：${value}`].filter(Boolean).join('\n')
    return true
  }
  return false
}

/** 块 → 话术预览。stages：可用的合作阶段，不在里面的阶段名会提示。 */
export function parseBlocks(blocks: Block[], stages: readonly string[]): { items: ImportedTemplate[]; ignored: number } {
  const items: ImportedTemplate[] = []
  let category = ''
  let current: ImportedTemplate | null = null
  let body: { text: string; images: string[] }[] = []
  const loose: { text: string; images: string[]; category: string }[] = []
  const tableCount = new Map<string, number>()

  const finish = (): void => {
    if (!current) return
    const lines: string[] = []
    for (const b of body) {
      const rest = b.text.split('\n').filter((line) => !applyAttr(current!, line, stages))
      if (rest.join('').trim() || b.images.length === 0) lines.push(rest.join('\n'))
      current.images.push(...b.images)
    }
    current.body = lines.join('\n').replace(/\n{3,}/g, '\n\n').trim()
    items.push(current)
    current = null
    body = []
  }
  const nextContent = (i: number): Block | undefined =>
    blocks.slice(i + 1).find((b) => !(b.type === 'p' && !b.text && b.images.length === 0))

  blocks.forEach((b, i) => {
    const next = nextContent(i)?.type
    if (b.type === 'h1' || (b.type === 'p' && b.bold && !current && b.text.length <= 60 && (next === 'table' || next === 'h2'))) {
      finish()
      category = b.text
      return
    }
    if (b.type === 'h2') {
      finish()
      current = newItem({ name: b.text }, category)
      return
    }
    if (b.type === 'table') {
      finish()
      b.rows.forEach((cells, r) => {
        const texts = cells.map((c) => c.text)
        if (r === 0 && texts.length >= 2 && texts.every((t) => HEADER_WORDS.test(t.trim()))) return
        const images = cells.flatMap((c) => c.images)
        if (!texts.join('').trim() && images.length === 0) return
        const n = (tableCount.get(category) ?? 0) + 1
        tableCount.set(category, n)
        items.push(newItem({ name: `${category || '未分类'}-${n}`, body: texts[0] ?? '', note: texts.slice(1).filter(Boolean).join('\n'), images }, category))
      })
      return
    }
    const block = b.type === 'img' ? { text: '', images: b.images } : { text: b.text, images: 'images' in b ? b.images : [] }
    if (current) body.push(block)
    else if (block.text || block.images.length) loose.push({ ...block, category })
  })
  finish()

  let ignored = 0
  if (items.length === 0) {
    loose.forEach((b, i) => {
      if (b.text) items.push(newItem({ name: `${b.category || '导入'}-${i + 1}`, body: b.text, images: b.images }, b.category))
    })
  } else ignored = loose.filter((b) => b.text).length

  for (const it of items) {
    if (it.images.length > MAX_IMAGES) {
      it.warnings.push(`图片有 ${it.images.length} 张，只保留前 ${MAX_IMAGES} 张`)
      it.images = it.images.slice(0, MAX_IMAGES)
    }
    if (!it.body) it.warnings.push('没有正文')
    it.name = it.name.slice(0, 100)
  }
  return { items, ignored }
}

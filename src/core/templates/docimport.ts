/**
 * 按格式从 .docx / .md / .txt 导入话术（参考旧插件 scripts/docimport.js）。
 *
 * 推荐格式：
 *   ## 话术名称（二级标题，每个二级标题是一条话术）
 *   阶段：已建联, 有意向      ← 以「阶段 / 用途 / 品牌 / 备注」开头的行是属性（中英文冒号都行）
 *   用途：第 2 轮跟进
 *   正文……（其余文字；正文里的图片按顺序归到这条话术）
 *
 * 兼容格式：一级标题或单独一行的加粗文字是分类，下面是两列表格（左列发送内容、右列备注）；
 * 每一行是一条话术，名称 = 分类名-序号，单元格里的图片归到这一行。
 */
import mammoth from 'mammoth'
import { blocksFromHtml, blocksFromMarkdown, type Block } from './blocks'
import { MAX_IMAGES, MAX_ROUND, type ExampleTag, type Purpose } from './types'

export interface ImportedTemplate {
  category: string
  name: string
  purpose: Purpose
  /** 范例的用途标签 */
  tag: ExampleTag | null
  round: number | null
  stages: string[]
  brands: string[]
  body: string
  note: string
  /** data URI，确认导入时才存成文件 */
  images: string[]
  /** 用途认不出的话术默认停用 */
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

const CN_NUM: Record<string, number> = { 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 }

type ParsedPurpose = { purpose: Purpose; tag: ExampleTag | null; round: number | null }
const ex = (tag: ExampleTag, round: number | null = null): ParsedPurpose => ({ purpose: 'example', tag, round })

/** 「用途」文字 → { purpose, tag, round }；开场白、产品图片以外的都是范例（带用途标签）。认不出返回 null。 */
export function parsePurpose(text: string): ParsedPurpose | null {
  const t = text.trim().toLowerCase()
  if (!t) return null
  const n = /第\s*([2-9二三四五六七八九])\s*轮/.exec(t) ?? /round\s*([2-9])/.exec(t)
  if (n || /跟进|follow/.test(t)) {
    const v = n ? (CN_NUM[n[1]!] ?? Number(n[1])) : 2
    return ex('followup', Math.min(MAX_ROUND, Math.max(2, v)))
  }
  if (/开场|打招呼|开发信|首次|opener|greeting/.test(t)) return { purpose: 'opener', tag: null, round: null }
  if (/产品图|图片|photo|image/.test(t)) return { purpose: 'product_images', tag: null, round: null }
  if (/验证视频|verification/.test(t)) return ex('ask_video')
  if (/索取资料|资料|主页|profile/.test(t)) return ex('ask_info')
  if (/填表|表单|form/.test(t)) return ex('form_link')
  if (/再次联系|再联系|recontact/.test(t)) return ex('recontact')
  if (/阶段通知|通知|notice/.test(t)) return ex('stage_notice')
  if (/停留|超时|催|nudge/.test(t)) return ex('nudge')
  if (/回复|reply|范例|example/.test(t)) return ex('reply')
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
    purpose: guess?.purpose ?? 'example',
    tag: guess ? guess.tag : 'nudge',
    round: guess?.round ?? null,
    stages: [],
    brands: [],
    body: '',
    note: '',
    images: [],
    enabled: guess !== null,
    warnings: guess ? [] : ['认不出用途，默认为「停留提醒」范例并停用，请在预览里修改']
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
      const list = splitList(value)
      const unknown = list.filter((s) => !stages.includes(s))
      item.stages = list.filter((s) => stages.includes(s))
      if (unknown.length) item.warnings.push(`不认识的阶段：${unknown.join('、')}`)
    } else if (key === 'purpose') {
      const p = parsePurpose(value)
      item.warnings = item.warnings.filter((w) => !w.startsWith('认不出用途'))
      if (p) Object.assign(item, { purpose: p.purpose, tag: p.tag, round: p.round, enabled: true })
      else {
        Object.assign(item, { purpose: 'example', tag: 'nudge', round: null, enabled: false })
        item.warnings.push(`不支持的用途「${value}」，已设为停留提醒范例并停用`)
      }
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

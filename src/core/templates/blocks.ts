/**
 * 文档 → 「块」。.docx 先由 mammoth 转成 HTML（图片是 data URI），再用这里的小解析器读成块；
 * .md / .txt 直接按行读。mammoth 输出的 HTML 结构很规整（p、h1~h6、table、ul/ol、strong、img、br、a），
 * 不需要完整的 HTML 解析器。
 */
export interface Cell {
  text: string
  images: string[]
}
export type Block =
  | { type: 'h1' | 'h2'; text: string }
  | { type: 'p'; text: string; bold: boolean; images: string[] }
  | { type: 'img'; images: string[] }
  | { type: 'table'; rows: Cell[][] }

interface Node {
  tag: string
  attrs: Record<string, string>
  children: (Node | string)[]
}

const VOID = new Set(['img', 'br', 'hr', 'col', 'meta', 'input'])
const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : whole
    }
    return ENTITIES[e.toLowerCase()] ?? whole
  })
}

/** 把 HTML 片段解析成树（容错：不认识的结束标签忽略，没闭合的标签在父元素结束时自动闭合）。 */
export function parseHtml(html: string): Node {
  const root: Node = { tag: 'body', attrs: {}, children: [] }
  const stack: Node[] = [root]
  const re = /<!--[\s\S]*?-->|<\/([a-zA-Z0-9]+)\s*>|<([a-zA-Z0-9]+)((?:\s+[^\s=>/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*(\/?)>|([^<]+)/g
  for (const m of html.matchAll(re)) {
    const top = stack[stack.length - 1]!
    if (m[5] !== undefined) {
      top.children.push(decodeEntities(m[5]))
    } else if (m[1]) {
      const tag = m[1].toLowerCase()
      const idx = stack.map((n) => n.tag).lastIndexOf(tag)
      if (idx > 0) stack.length = idx
    } else if (m[2]) {
      const tag = m[2].toLowerCase()
      const attrs: Record<string, string> = {}
      for (const a of (m[3] ?? '').matchAll(/([^\s=>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) {
        attrs[a[1]!.toLowerCase()] = decodeEntities(a[2] ?? a[3] ?? a[4] ?? '')
      }
      const node: Node = { tag, attrs, children: [] }
      top.children.push(node)
      if (!VOID.has(tag) && m[4] !== '/') stack.push(node)
    }
  }
  return root
}

function walk(node: Node | string, fn: (n: Node) => void): void {
  if (typeof node === 'string') return
  fn(node)
  node.children.forEach((c) => walk(c, fn))
}

function textOf(node: Node | string): string {
  if (typeof node === 'string') return node
  if (node.tag === 'br') return '\n'
  const inner = node.children.map(textOf).join('')
  return node.tag === 'p' || node.tag === 'li' ? `${inner}\n` : inner
}

function imagesOf(node: Node): string[] {
  const out: string[] = []
  walk(node, (n) => {
    if (n.tag === 'img' && n.attrs['src']) out.push(n.attrs['src'])
  })
  return out
}

function cellOf(node: Node): Cell {
  const text = textOf(node)
    .replace(/ /g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  return { text, images: imagesOf(node) }
}

function boldOnly(node: Node): boolean {
  const text = textOf(node).trim()
  if (!text) return false
  let bold = ''
  walk(node, (n) => {
    if (n.tag === 'strong' || n.tag === 'b') bold += textOf(n)
  })
  return bold.trim() === text
}

/** mammoth 生成的 HTML → 块 */
export function blocksFromHtml(html: string): Block[] {
  const blocks: Block[] = []
  for (const el of parseHtml(html).children) {
    if (typeof el === 'string') {
      if (el.trim()) blocks.push({ type: 'p', text: el.trim(), bold: false, images: [] })
      continue
    }
    if (el.tag === 'h1' || el.tag === 'h2') blocks.push({ type: el.tag, text: textOf(el).trim() })
    else if (/^h[3-6]$/.test(el.tag)) blocks.push({ type: 'p', text: textOf(el).trim(), bold: true, images: [] })
    else if (el.tag === 'table') {
      const rows: Cell[][] = []
      walk(el, (n) => {
        if (n.tag === 'tr') rows.push(n.children.filter((c): c is Node => typeof c !== 'string' && /^t[dh]$/.test(c.tag)).map(cellOf))
      })
      blocks.push({ type: 'table', rows: rows.filter((r) => r.length > 0) })
    } else if (el.tag === 'ul' || el.tag === 'ol') {
      for (const li of el.children) {
        if (typeof li === 'string' || li.tag !== 'li') continue
        const c = cellOf(li)
        blocks.push({ type: 'p', text: `• ${c.text}`, bold: false, images: c.images })
      }
    } else {
      const c = cellOf(el)
      if (!c.text && c.images.length) blocks.push({ type: 'img', images: c.images })
      else blocks.push({ type: 'p', text: c.text, bold: boldOnly(el) && c.images.length === 0, images: c.images })
    }
  }
  return blocks
}

const MD_IMAGE = /!\[[^\]]*\]\((data:[^)\s]+)\)/g
const mdImages = (s: string): string[] => [...s.matchAll(MD_IMAGE)].map((m) => m[1]!)

/** Markdown / 纯文本 → 块。图片只认 data: 开头的（不会去网上下载）。 */
export function blocksFromMarkdown(text: string): Block[] {
  const blocks: Block[] = []
  const lines = text.replace(/^﻿/, '').split(/\r?\n/)
  let para: string[] = []
  const flush = (): void => {
    if (para.length === 0) return
    const joined = para.join('\n')
    const images = mdImages(joined)
    const clean = joined.replace(/!\[[^\]]*\]\([^)]*\)/g, '').trim()
    const bold = /^\*\*[^*]+\*\*$/.test(clean) || /^__[^_]+__$/.test(clean)
    if (!clean && images.length) blocks.push({ type: 'img', images })
    else blocks.push({ type: 'p', text: bold ? clean.slice(2, -2).trim() : clean, bold, images })
    para = []
  }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    const h = /^(#{1,6})\s+(.*)$/.exec(line)
    if (h) {
      flush()
      const level = h[1]!.length
      const t = h[2]!.trim()
      blocks.push(level === 1 ? { type: 'h1', text: t } : level === 2 ? { type: 'h2', text: t } : { type: 'p', text: t, bold: true, images: [] })
      continue
    }
    if (/^\s*\|.*\|\s*$/.test(line)) {
      flush()
      const rows: Cell[][] = []
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i]!)) {
        const cells = lines[i]!.trim().slice(1, -1).split('|').map((c) => c.trim())
        if (!cells.every((c) => /^:?-{2,}:?$/.test(c))) {
          rows.push(
            cells.map((c) => ({
              text: c.replace(/<br\s*\/?>/gi, '\n').replace(/!\[[^\]]*\]\([^)]*\)/g, '').trim(),
              images: mdImages(c)
            }))
          )
        }
        i++
      }
      i--
      blocks.push({ type: 'table', rows })
      continue
    }
    if (!line.trim()) flush()
    else para.push(line)
  }
  flush()
  return blocks
}

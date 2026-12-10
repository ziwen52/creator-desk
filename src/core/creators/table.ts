/**
 * 导入来源 → 二维表（第一行是表头）：粘贴的文字、CSV、Excel（SheetJS）。
 * 只读第一个工作表；数字单元格按原值转成文字（长号码不会变成科学计数法）。
 */
import * as XLSX from 'xlsx'

export type Table = string[][]

/** RFC 4180 风格的 CSV 解析：支持引号、引号里的逗号和换行、"" 转义。delimiter 默认逗号。 */
export function parseCsv(text: string, delimiter = ','): Table {
  const rows: Table = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  const src = text.replace(/^﻿/, '')
  for (let i = 0; i < src.length; i++) {
    const c = src[i]!
    if (quoted) {
      if (c === '"') {
        if (src[i + 1] === '"') {
          cell += '"'
          i++
        } else quoted = false
      } else cell += c
      continue
    }
    if (c === '"' && cell === '') quoted = true
    else if (c === delimiter) {
      row.push(cell)
      cell = ''
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++
      row.push(cell)
      rows.push(row)
      row = []
      cell = ''
    } else cell += c
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell)
    rows.push(row)
  }
  return tidy(rows)
}

/**
 * 粘贴的文字：从 Excel / 飞书复制出来的是制表符分隔；也支持逗号分隔；
 * 只有一列时每行一个号码（没有表头时自动补一个「手机号」表头）。
 */
export function parsePasted(text: string): Table {
  const delimiter = text.includes('\t') ? '\t' : ','
  const table = parseCsv(text, delimiter)
  if (table.length === 0) return table
  const first = table[0]!
  const looksLikeData = first.length === 1 && /\d{5,}/.test(first[0]!.replace(/\D/g, ''))
  return looksLikeData ? [['手机号'], ...table] : table
}

/** Excel（.xlsx / .xls）或 CSV 文件的字节 → 二维表。 */
export function parseSpreadsheet(fileName: string, bytes: Uint8Array): Table {
  if (/\.csv$/i.test(fileName)) return parseCsv(new TextDecoder('utf-8').decode(bytes))
  if (/\.tsv$|\.txt$/i.test(fileName)) return parsePasted(new TextDecoder('utf-8').decode(bytes))
  if (!/\.(xlsx|xlsm|xls)$/i.test(fileName)) throw new Error('只支持 .xlsx、.xls、.csv 文件')
  const book = XLSX.read(bytes, { type: 'array', cellDates: false, dense: true })
  const sheetName = book.SheetNames[0]
  if (!sheetName) return []
  const sheet = book.Sheets[sheetName]!
  // raw：数字按原值读取，避免「常规」格式把长号码显示成科学计数法
  const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: true, defval: '', blankrows: false })
  return tidy(rows.map((r) => r.map(cellText)))
}

function cellText(v: unknown): string {
  if (v === null || v === undefined) return ''
  if (typeof v === 'number') return Number.isInteger(v) ? v.toFixed(0) : String(v)
  return String(v)
}

/** 去掉每格首尾空白、全空的行；按表头补齐列数。 */
function tidy(rows: Table): Table {
  const cleaned = rows.map((r) => r.map((c) => c.trim())).filter((r) => r.some((c) => c !== ''))
  const width = Math.max(0, ...cleaned.map((r) => r.length))
  return cleaned.map((r) => (r.length < width ? [...r, ...Array<string>(width - r.length).fill('')] : r))
}

/** 导出 CSV：需要时加引号；开头带 BOM，Excel 直接打开不乱码。 */
export function toCsv(rows: Table): string {
  const esc = (v: string): string => {
    // 防止 CSV 注入：以 = + - @ 开头的文字前加单引号（号码以数字开头不受影响）
    const safe = /^[=+\-@]/.test(v) ? `'${v}` : v
    return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
  }
  return '﻿' + rows.map((r) => r.map(esc).join(',')).join('\r\n') + '\r\n'
}

/** 测试和「下载模板」用：二维表 → .xlsx 字节。 */
export function tableToXlsx(rows: Table): Uint8Array {
  const book = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), 'Sheet1')
  return new Uint8Array(XLSX.write(book, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer)
}

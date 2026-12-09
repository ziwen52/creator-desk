// 敏感信息检查：疑似 API 密钥（sk- / sk-ant-）、连续 10 位以上数字（疑似电话号码）、超过 5MB 的文件。
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { extname, join } from 'node:path'
import { ROOT } from './lib/fs-utils.mjs'

const MAX_BYTES = 5 * 1024 * 1024
const BINARY = new Set(['.png', '.ico', '.jpg', '.jpeg', '.gif', '.webp', '.woff', '.woff2', '.ttf'])
// lock 文件里全是哈希，数字检查容易误报；密钥检查仍然做。vendor/ 的例外见 registeredVendorFiles。
const SKIP_NUMBER_CHECK = new Set(['package-lock.json'])
const KEY_RE = /\bsk-(?:ant-)?[A-Za-z0-9_-]{8,}/g
const NUMBER_RE = /(?<![\d.])\d{10,}(?![\d.])/g

/**
 * vendor/ 里压缩后的第三方代码常含长数字常量，会误报「疑似号码」。
 * 只有在 vendor/README.md 中以「## 文件名」登记了版本和 SHA-256、且实际内容哈希与登记一致的文件，
 * 才跳过「连续数字」这一项；密钥和 5MB 检查照常。未登记或内容被改过的文件照常检查。
 */
function registeredVendorFiles() {
  const readme = join(ROOT, 'vendor', 'README.md')
  const registered = new Map()
  if (!existsSync(readme)) return registered
  for (const section of readFileSync(readme, 'utf8').split(/^## /m).slice(1)) {
    const name = section.split(/\r?\n/, 1)[0].trim()
    const version = /^\|\s*版本\s*\|\s*\S+/m.test(section)
    const sha = /^\|\s*SHA-256\s*\|\s*`([0-9a-f]{64})`/m.exec(section)?.[1]
    if (name && version && sha) registered.set(`vendor/${name}`, sha)
  }
  return registered
}
const VENDOR_REGISTERED = registeredVendorFiles()

function skipNumberCheck(file, full) {
  if (SKIP_NUMBER_CHECK.has(file)) return true
  const sha = VENDOR_REGISTERED.get(file)
  return sha !== undefined && createHash('sha256').update(readFileSync(full)).digest('hex') === sha
}

function trackedFiles() {
  // 已提交 + 未被 .gitignore 忽略的新文件
  const out = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: ROOT })
  return out.toString('utf8').split('\0').filter(Boolean)
}

const problems = []
for (const file of trackedFiles()) {
  const full = join(ROOT, file)
  let size
  try {
    size = statSync(full).size
  } catch {
    continue // 已删除但未提交
  }
  if (size > MAX_BYTES) problems.push(`${file}: 文件超过 5MB（${(size / 1048576).toFixed(1)} MB）`)
  if (BINARY.has(extname(file).toLowerCase())) continue
  const lines = readFileSync(full, 'utf8').split(/\r?\n/)
  const skipNumbers = skipNumberCheck(file, full)
  lines.forEach((line, i) => {
    for (const m of line.matchAll(KEY_RE)) problems.push(`${file}:${i + 1}: 疑似密钥 ${m[0].slice(0, 6)}…`)
    if (skipNumbers) return
    for (const m of line.matchAll(NUMBER_RE)) problems.push(`${file}:${i + 1}: 连续 ${m[0].length} 位数字（疑似号码）`)
  })
}

if (problems.length > 0) {
  console.error('敏感信息检查未通过：')
  for (const p of problems) console.error('  ' + p)
  process.exit(1)
}
console.log('check:secrets 通过')

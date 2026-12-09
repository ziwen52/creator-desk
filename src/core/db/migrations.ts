import { z } from 'zod'

export interface Migration {
  version: number
  name: string
  sql: string
}

const FILE_PATTERN = /^(\d{3,})_([a-z0-9_]+)\.sql$/

const migrationSchema = z.object({
  version: z.number().int().positive(),
  name: z.string().min(1),
  sql: z.string().min(1)
})

/**
 * 把「文件名 -> SQL 内容」解析为按编号排序的迁移列表。
 * 文件名必须形如 001_init.sql；编号重复或格式错误直接抛错，避免静默跳过。
 */
export function parseMigrationFiles(files: Record<string, string>): Migration[] {
  const seen = new Set<number>()
  const list = Object.entries(files).map(([path, sql]) => {
    const fileName = path.split(/[\\/]/).pop() ?? path
    const match = FILE_PATTERN.exec(fileName)
    if (!match) throw new Error(`迁移文件名不合法：${fileName}（应为 001_name.sql）`)
    const version = Number(match[1])
    if (seen.has(version)) throw new Error(`迁移编号重复：${version}`)
    seen.add(version)
    return migrationSchema.parse({ version, name: match[2], sql })
  })
  return list.sort((a, b) => a.version - b.version)
}

/** 打包进应用的内置迁移（构建时由 Vite 内联 SQL 文本）。 */
export function builtinMigrations(): Migration[] {
  const files = import.meta.glob<string>('./migrations/*.sql', {
    query: '?raw',
    import: 'default',
    eager: true
  })
  return parseMigrationFiles(files)
}

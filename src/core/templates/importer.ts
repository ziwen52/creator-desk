import type { Clock } from '../clock'
import type { Db } from '../db'
import type { ImportedTemplate } from './docimport'
import { saveDataUri } from './images'
import { saveTemplate } from './store'

export interface TemplateImportResult {
  imported: number
  /** 没导入的话术及原因（如违反合规底线、没有正文） */
  failed: { name: string; reason: string }[]
}

/** 确认导入：图片存成文件，每条话术单独保存；一条出错不影响其他条。 */
export function importTemplates(db: Db, clock: Clock, imagesDir: string, items: ImportedTemplate[]): TemplateImportResult {
  const result: TemplateImportResult = { imported: 0, failed: [] }
  for (const it of items) {
    try {
      const images = it.images.map((uri) => saveDataUri(imagesDir, uri))
      saveTemplate(db, clock, null, {
        name: it.name || '导入的话术',
        purpose: it.purpose,
        tag: it.tag,
        round: it.round,
        stages: it.stages,
        brands: it.brands,
        body: it.body,
        images,
        enabled: it.enabled
      })
      result.imported++
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      result.failed.push({ name: it.name, reason: reason.length > 200 ? `${reason.slice(0, 200)}…` : reason })
    }
  }
  return result
}

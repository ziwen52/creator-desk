/**
 * 启动时整理旧数据：清理过时的「等我确认的建议」（每次启动）、把以前因号码未注册失败的达人改成「未注册 WhatsApp」（0.7.4，只做一次）。
 * 第一次整理前和数据库迁移一样自动备份；备份没成功就先不整理，下次启动再试（待办显示前本来就会核对，不影响使用）。
 */
import { settleAiSuggestions } from '../core/ai'
import { listCreators } from '../core/creators'
import { backupOnce } from '../core/db'
import { migrateNotRegistered, needsNotRegisteredMigration, settleSuggestions, type FlowContext } from '../core/flow'

/** 备份文件名里的说明 */
export const TIDY_BACKUP_LABEL = '0.7.4整理前'

export function tidyOnStartup(ctx: FlowContext): void {
  if (needsNotRegisteredMigration(ctx.db) && listCreators(ctx.db).length > 0) {
    try {
      const path = backupOnce(ctx.db, ctx.clock, TIDY_BACKUP_LABEL)
      console.info('[db] 0.7.4 整理前已备份：', path ?? '无')
    } catch (error) {
      console.warn('[db] 0.7.4 整理前备份失败，这次先不整理，下次启动再试：', error instanceof Error ? error.message : String(error))
      return
    }
  }
  const stale = settleSuggestions(ctx) + settleAiSuggestions(ctx)
  console.info(`[flow] 启动清理：${stale} 条已经处理过或重复的待确认建议`)
  const moved = migrateNotRegistered(ctx)
  if (moved) console.info(`[flow] 升级整理：${moved.marked} 位以前因号码未注册发送失败的达人改为「未注册」，${moved.needCheck} 位可能缺了 +1，放进「需要你处理」`)
}

/**
 * 发送开场白：为每个勾选的达人加一条 open:<达人ID> 任务（编号唯一，重复点不会重复加）。
 * 跳过：黑名单（骗子）、明确拒绝 / 不符合要求、来自历史数据、已经联系过（阶段不是「未联系」）、没有适用的开场白话术。
 */
import type { Clock } from '../clock'
import { getCreator } from '../creators'
import { STAGE } from '../stages'
import type { Db } from '../db'
import { getBrandByName, listTemplates, pickTemplate, renderText, variablesFor } from '../templates'
import { getOutboxSettings } from './settings'
import { NEVER_SEND_STAGES } from './sender'
import { enqueue, type SendMode } from './store'

export interface OpenerResult {
  added: number
  /** 已经在发件箱里的（编号重复，忽略） */
  existing: number
  skipped: { creatorId: number; phone: string | null; reason: string }[]
}

export function enqueueOpeners(
  db: Db,
  clock: Clock,
  creatorIds: number[],
  mode: SendMode,
  random: () => number = Math.random
): OpenerResult {
  const result: OpenerResult = { added: 0, existing: 0, skipped: [] }
  const templates = listTemplates(db)
  const defaultName = getOutboxSettings(db).defaultName
  const now = clock.now()
  for (const id of creatorIds) {
    const c = getCreator(db, id)
    const skip = (reason: string): void => void result.skipped.push({ creatorId: id, phone: c?.phone ?? null, reason })
    if (!c) {
      skip('达人不存在')
      continue
    }
    if (c.blacklisted) skip('在黑名单里')
    else if (NEVER_SEND_STAGES.has(c.stage)) skip(`阶段是「${c.stage}」，不发开场白`)
    else if (c.fromHistory) skip('来自历史数据（先「纳入自动流程」）')
    else if (c.stage !== STAGE.uncontacted) skip(`已经联系过（${c.stage}）`)
    else {
      const t = pickTemplate(templates, 'opener', c, { random })
      if (!t) {
        skip('没有适用的开场白话术（检查话术的启用、适用阶段和品牌）')
        continue
      }
      const brand = c.brand ? getBrandByName(db, c.brand) : null
      const body = renderText(t.body, variablesFor(c, brand), defaultName)
      const task = enqueue(db, clock, {
        key: `open:${c.id}`,
        creatorId: c.id,
        phone: c.phone,
        scheduledAt: now,
        body,
        images: t.images,
        templateId: t.id,
        source: '开场白',
        mode
      })
      if (task) result.added++
      else result.existing++
    }
  }
  return result
}

/** 「设置」页「发送节奏与安全」的 IPC：读取（含当前状态）、保存（立即生效，记修改日志）、急停 / 恢复。 */
import { app, ipcMain } from 'electron'
import { z } from 'zod'
import type { Clock } from '../core/clock'
import { listSettingChanges, type Db, type SettingChange } from '../core/db'
import { estimateNextSend, getOutboxSettings, saveOutboxSettings } from '../core/outbox'
import {
  dailyLimit,
  getSafetyConfig,
  getSafetyState,
  health,
  intervalFloor,
  MIN_INTERVAL_FLOOR,
  saveSafetyConfig,
  throttleReason,
  WARMUP_DAYS,
  warmupDay,
  windowCheck
} from '../core/safety'
import { IPC, type SendSettingsView } from '../preload/api'
import type { OutboxRunner } from './outbox-runner'

// 只校验类型；数值是否合理由 core 检查，给出中文提示
const patchSchema = z
  .object({
    safety: z
      .object({
        minIntervalSec: z.number(),
        maxIntervalSec: z.number(),
        dailyLimit: z.number(),
        windowStart: z.string().max(10),
        windowEnd: z.string().max(10),
        windowAllDay: z.boolean(),
        warmupEnabled: z.boolean(),
        warmupStartedAt: z.number().nullable(),
        perCreatorDailyAuto: z.number(),
        healthSampleSize: z.number(),
        healthMinSamples: z.number(),
        maxFailureRate: z.number(),
        maxRefusalRate: z.number()
      })
      .partial()
      .strict()
      .optional(),
    outbox: z
      .object({ defaultMode: z.enum(['manual', 'auto']), expireHours: z.number(), defaultName: z.string().max(200) })
      .partial()
      .strict()
      .optional()
  })
  .strict()

export function registerSettingsIpc(deps: { db: Db; clock: Clock; runner: OutboxRunner; changed: () => void }): void {
  const { db, clock, runner } = deps
  const dev = !app.isPackaged

  const view = (): SendSettingsView => {
    const now = clock.now()
    const cfg = getSafetyConfig(db)
    const state = getSafetyState(db)
    const isRefused = runner.outbox.isRefused
    const daily = dailyLimit(db, clock, isRefused)
    const h = health(db, isRefused, cfg)
    const wd = warmupDay(cfg, now)
    return {
      isDev: dev,
      intervalFloor: intervalFloor(dev),
      productionFloor: MIN_INTERVAL_FLOOR.production,
      safety: cfg,
      outbox: getOutboxSettings(db),
      status: {
        usedToday: daily.usedToday,
        limit: daily.limit,
        base: daily.base,
        warmup: wd === null ? null : { day: wd + 1, totalDays: WARMUP_DAYS, limitToday: daily.limit },
        inWindow: windowCheck(cfg, now).inside,
        nextSend: estimateNextSend(db, clock, isRefused),
        state: state.stopped ? 'stopped' : daily.throttled ? 'throttled' : 'normal',
        stopReason: state.stopReason,
        throttleReason: throttleReason(h, cfg),
        health: h
      },
      recentChanges: listSettingChanges(db, 10).map(({ id, at, label, from, to }) => ({ id, at, label, from, to }))
    }
  }

  ipcMain.handle(IPC.safetyGet, view)
  ipcMain.handle(IPC.safetySave, (_e, input: unknown) => {
    const patch = patchSchema.parse(input)
    // 放在一个事务里：任何一部分不合理都整体不保存
    const changes = db.transaction((): SettingChange[] => [
      ...(patch.safety ? saveSafetyConfig(db, clock, patch.safety, { dev }).changes : []),
      ...(patch.outbox ? saveOutboxSettings(db, clock, patch.outbox).changes : [])
    ])()
    for (const c of changes) console.info(`[settings] ${c.label}：${c.from} → ${c.to}`)
    deps.changed()
    return view()
  })
  ipcMain.handle(IPC.safetyStop, () => runner.stop('手动急停'))
  ipcMain.handle(IPC.safetyResume, () => runner.resume())
}

/** 设置：通用的设置读写；「发送节奏与安全」读取（含当前状态）、保存（立即生效，记修改日志）、急停 / 恢复。入参已按契约校验。 */
import { app } from 'electron'
import type { Clock } from '../../core/clock'
import { getSetting, listSettingChanges, setSetting, type Db, type SettingChange } from '../../core/db'
import { estimateNextSend, getOutboxSettings, saveOutboxSettings } from '../../core/outbox'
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
} from '../../core/safety'
import type { SendSettingsView } from '../../core/outbox'
import { contract } from '../../contract'
import type { OutboxRunner } from '../outbox-runner'
import { handle } from './handle'

export function registerSettingsIpc(deps: { db: Db; clock: Clock; runner: OutboxRunner; changed: () => void }): void {
  const { db, clock, runner } = deps
  const dev = !app.isPackaged

  handle(contract.settings.get, (key) => getSetting(db, key))
  handle(contract.settings.set, (key, value) => setSetting(db, clock, key, value))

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

  handle(contract.safety.get, view)
  handle(contract.safety.save, (patch) => {
    // 放在一个事务里：任何一部分不合理都整体不保存
    const changes = db.transaction((): SettingChange[] => [
      ...(patch.safety ? saveSafetyConfig(db, clock, patch.safety, { dev }).changes : []),
      ...(patch.outbox ? saveOutboxSettings(db, clock, patch.outbox).changes : [])
    ])()
    for (const c of changes) console.info(`[settings] ${c.label}：${c.from} → ${c.to}`)
    deps.changed()
    return view()
  })
  handle(contract.safety.stop, () => runner.stop('手动急停'))
  handle(contract.safety.resume, () => runner.resume())
}

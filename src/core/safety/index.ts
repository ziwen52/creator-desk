/** safety：安全阀（频率、时间段、预热、异常减半、急停）。safety_log 表归本模块所有。 */
export {
  DEFAULT_SAFETY_CONFIG,
  getSafetyConfig,
  getSafetyState,
  safetyConfigFields,
  safetyConfigSchema,
  saveSafetyConfig,
  type SafetyConfig,
  type SafetyState
} from './config'
export {
  checkSend,
  dailyLimit,
  emergencyStop,
  evaluateHealth,
  health,
  isStopped,
  recordSend,
  resume,
  startOfLocalDay,
  WARMUP_DAYS,
  WARMUP_START_LIMIT,
  warmupDay,
  windowCheck,
  type CheckResult,
  type DailyLimit,
  type GateReason,
  type Health,
  type IsRefused,
  type SendKind
} from './valve'

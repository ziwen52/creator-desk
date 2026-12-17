/** db：数据库连接、迁移、备份，以及 settings 表的读写。 */
export { openDatabase, runMigrations, getSchemaVersion } from './database'
export type { Db, MigrationResult, OpenDatabaseOptions } from './database'
export { parseMigrationFiles, builtinMigrations } from './migrations'
export type { Migration } from './migrations'
export { getSetting, setSetting, settingKeySchema } from './settings'
export { diffSettings, listSettingChanges, logSettingChanges, SettingsInvalidError, type SettingChange, type SettingChangeRecord } from './settings-log'
export {
  defineSetting,
  defineSettings,
  formatSettingValue,
  readSettings,
  readValue,
  saveSettings,
  SETTING_PAGES,
  withUnit,
  writeValue,
  type SaveSettingsResult,
  type ScalarSetting,
  type SettingDefinition,
  type SettingField,
  type SettingPage,
  type SettingsContext,
  type SettingsGroup
} from './registry'

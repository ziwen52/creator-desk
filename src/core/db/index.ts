/** db：数据库连接、迁移、备份，以及 settings 表的读写。 */
export { backupOnce, openDatabase, runMigrations, getSchemaVersion } from './database'
export type { Db, MigrationResult, OpenDatabaseOptions } from './database'
export { parseMigrationFiles, builtinMigrations } from './migrations'
export type { Migration } from './migrations'
export { nextId } from './ids'
export { auditCreatorRefs, creatorAuditLines, type AuditItem, type CreatorAudit } from './creator-audit'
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
  SETTINGS_TABS,
  withUnit,
  writeValue,
  type SaveSettingsResult,
  type ScalarSetting,
  type SettingDefinition,
  type SettingField,
  type SettingInput,
  type SettingsTab,
  type SettingPage,
  type SettingsContext,
  type SettingsGroup
} from './registry'
export { describeSettings, readAllSettings, saveSettingsPage, settingIdOf, settingsCatalogView, SCALAR_FIELD, type SettingsSaver } from './catalog-view'
export { settingsPagePatchSchema, type SettingFieldView, type SettingsCatalogView, type SettingsPagePatch } from './model'

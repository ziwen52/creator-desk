import { join } from 'node:path'
import { app } from 'electron'

/**
 * 开发模式（未打包，npm run dev / preview）把 userData 指向项目根目录下的 dev-data/，
 * 与正式安装版（%APPDATA%/Creator Desk）的数据完全分开。必须在 app ready 之前调用。
 */
export function configureDataDir(): void {
  if (!app.isPackaged) app.setPath('userData', join(app.getAppPath(), 'dev-data'))
}

export function dataDir(): string {
  return join(app.getPath('userData'), 'data')
}

export function dbFile(): string {
  return join(dataDir(), 'creator-desk.sqlite')
}

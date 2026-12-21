import { join } from 'node:path'
import { app } from 'electron'

/**
 * 开发模式（未打包，npm run dev / preview）把 userData 指向项目根目录下的 dev-data/，
 * 与正式安装版（%APPDATA%/Creator Desk）的数据完全分开。必须在 app ready 之前调用。
 * 开发模式下可以用环境变量 CREATOR_DESK_DEV_DATA 换成别的目录（截图、试空白数据时用；正式版不认）。
 */
export function configureDataDir(): void {
  if (app.isPackaged) return
  app.setPath('userData', process.env.CREATOR_DESK_DEV_DATA || join(app.getAppPath(), 'dev-data'))
}

export function dataDir(): string {
  return join(app.getPath('userData'), 'data')
}

export function dbFile(): string {
  return join(dataDir(), 'creator-desk.sqlite')
}

/** 「达人」页：列表、批量修改、导入、导出、发送开场白。 */
import { z } from 'zod'
import {
  countryCodeSchema,
  creatorFilterSchema,
  creatorIdsSchema,
  editablePatchSchema,
  importSourceSchema,
  importTableSchema,
  mappingSchema,
  stageChoicesSchema,
  type Creator,
  type CreatorsMeta,
  type ImportPreview,
  type ImportTable
} from '../core/creators/model'
import { SEND_MODES, type OpenerResult } from '../core/outbox/model'
import { call, event, returns } from './define'

export const creatorsContract = {
  creators: {
    meta: call(z.tuple([]), returns<CreatorsMeta>()),
    list: call(z.tuple([creatorFilterSchema]), returns<Creator[]>()),
    /** 黑名单只能通过「标记为骗子」设置，这里不接受 */
    update: call(z.tuple([creatorIdsSchema, editablePatchSchema]), returns<number>()),
    remove: call(z.tuple([creatorIdsSchema]), returns<number>()),
    importParse: call(z.tuple([importSourceSchema]), returns<ImportTable>()),
    importPreview: call(z.tuple([importTableSchema, mappingSchema, countryCodeSchema]), returns<ImportPreview>()),
    importApply: call(
      z.tuple([importTableSchema, mappingSchema, stageChoicesSchema, countryCodeSchema]),
      returns<{ inserted: number; skipped: number }>()
    ),
    /** 弹出保存对话框；取消时返回 null */
    exportCsv: call(z.tuple([creatorFilterSchema]), returns<string | null>()),
    sendOpeners: call(z.tuple([creatorIdsSchema, z.enum(SEND_MODES)]), returns<OpenerResult>()),
    /** 设置里的「默认国家区号」 */
    saveCountryCode: call(z.tuple([countryCodeSchema]), returns<string>()),
    onChanged: event<void>()
  }
}

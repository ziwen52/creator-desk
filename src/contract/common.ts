/** 契约里通用的入参 schema。 */
import { z } from 'zod'

export const positiveId = z.number().int().positive()
/** 新建时为 null */
export const optionalId = positiveId.nullable()
/** 上传的文件内容，限制大小 */
export const bytesSchema = (max: number) =>
  z.custom<Uint8Array>((b) => b instanceof Uint8Array).refine((b) => b.length <= max, `文件超过 ${Math.round(max / 1048576)}MB`)

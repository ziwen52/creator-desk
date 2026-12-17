/** db 对外的数据结构（只依赖 zod）。 */
import { z } from 'zod'

/** 设置项的键 */
export const settingKeySchema = z
  .string()
  .min(1)
  .max(100)
  .regex(/^[a-z][a-zA-Z0-9_.-]*$/, '设置项 key 只能包含字母、数字、下划线、点和短横线')

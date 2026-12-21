/**
 * 「达人」页的设置：导入、新增号码时的默认国家区号（导入预览时记住上次填的）。
 * 0.7.0 起默认 1（美国）并换了新键：旧键 creators.defaultCountryCode 以前默认为空，每次导入预览都会把空值存下来，沿用旧键新默认值就不生效。
 */
import { z } from 'zod'
import type { Clock } from '../clock'
import { defineSetting, readValue, writeValue, type Db } from '../db'

export const DEFAULT_COUNTRY_SETTING = defineSetting<string>({
  key: 'creators.countryCode',
  page: 'phones',
  section: 'country',
  label: '默认国家区号',
  unit: '（数字，不带 +）',
  description: '导入、新增的号码去掉空格横线后正好 10 位、又没写 + 或 00 时补上（默认 1 = 美国）；留空表示不补。导入预览时记住上次填的',
  schema: z.string().regex(/^\d{0,4}$/, '国家区号只能是 1~4 位数字'),
  defaultValue: '1'
})

export const getDefaultCountryCode = (db: Db): string => readValue(db, DEFAULT_COUNTRY_SETTING)
export const saveDefaultCountryCode = (db: Db, clock: Clock, code: string): string => writeValue(db, clock, DEFAULT_COUNTRY_SETTING, code)

/** 「达人」页的设置：导入时的默认国家区号（导入预览时记住上次填的）。 */
import { z } from 'zod'
import type { Clock } from '../clock'
import { defineSetting, readValue, writeValue, type Db } from '../db'

export const DEFAULT_COUNTRY_SETTING = defineSetting<string>({
  key: 'creators.defaultCountryCode',
  page: 'creators',
  label: '默认国家区号',
  description: '导入的号码没有区号时补上；导入预览时记住上次填的',
  schema: z.string(),
  defaultValue: ''
})

export const getDefaultCountryCode = (db: Db): string => readValue(db, DEFAULT_COUNTRY_SETTING)
export const saveDefaultCountryCode = (db: Db, clock: Clock, code: string): string => writeValue(db, clock, DEFAULT_COUNTRY_SETTING, code)

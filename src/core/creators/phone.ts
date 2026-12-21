/**
 * 手机号清洗与校验（参考旧插件 shared/phone.js）。
 * 清洗：去掉空格、横杠、括号、点、斜杠，以及从网页 / Excel / 飞书复制带进来的隐藏字符；全角数字转半角；去掉开头的 + 和 00、tel:。
 * 默认国家区号：去掉分隔符后正好 10 位、又不以 + 或 00 开头的号码（美国本地号码的写法）补上默认国家区号。
 * 校验：清洗后必须是 8~15 位纯数字；再用 libphonenumber 检查这个国际号码是否有效（无效或有歧义时给出提示，不拦住导入）。
 */
import { parsePhoneNumberFromString } from 'libphonenumber-js/max'

export const PHONE_MIN_DIGITS = 8
export const PHONE_MAX_DIGITS = 15
/** 正好这么多位、又没写国家区号的号码，视为本国号码（美国 10 位本地号码） */
const LOCAL_DIGITS = 10

// 零宽字符、方向控制字符、BOM、软连字符
const INVISIBLE = /[​-‏‪-‮⁠-⁤⁦-⁩﻿­]/g
const SEPARATORS = /[\s\-‐-―－()（）.．/／]/g

export interface CleanedPhone {
  /** 清洗后的号码（含国家区号）；不合格时是清洗到一半的结果 */
  phone: string
  valid: boolean
  /** 不合格原因；合格时为空字符串 */
  reason: string
  addedCountryCode: boolean
  /** 需要我看一眼的提示（预览里标黄）：按国家区号解析无效、有歧义；没有问题为空字符串 */
  warning: string
}

export interface CleanPhoneOptions {
  /** 默认国家区号（如 '1'），为空不自动加 */
  defaultCountryCode?: string
}

const toHalfWidthDigits = (s: string): string =>
  s.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))

function stripPhone(raw: unknown): { digits: string; international: boolean } {
  let s = toHalfWidthDigits(String(raw ?? '').replace(INVISIBLE, ''))
  s = s.replace(/^\s*tel:/i, '').replace(SEPARATORS, '')
  let international = false
  if (/^[+＋]/.test(s)) {
    s = s.slice(1)
    international = true
  } else if (s.startsWith('00')) {
    s = s.slice(2)
    international = true
  }
  return { digits: s, international }
}

export function validatePhone(phone: string): string {
  if (!phone) return '号码为空'
  if (!/^\d+$/.test(phone)) return '号码含有非数字字符'
  if (phone.length < PHONE_MIN_DIGITS || phone.length > PHONE_MAX_DIGITS) {
    return `号码位数不对（应为 ${PHONE_MIN_DIGITS}~${PHONE_MAX_DIGITS} 位，实际 ${phone.length} 位）`
  }
  return ''
}

export function cleanPhone(raw: unknown, options: CleanPhoneOptions = {}): CleanedPhone {
  const { digits, international } = stripPhone(raw)
  const code = String(options.defaultCountryCode ?? '').replace(/\D/g, '')
  let phone = digits
  let addedCountryCode = false
  if (code && !international && /^\d+$/.test(digits) && digits.length === LOCAL_DIGITS) {
    phone = code + digits
    addedCountryCode = true
  }
  const reason = validatePhone(phone)
  let warning = ''
  if (!reason) {
    if (!isValidInternational(phone)) {
      warning = addedCountryCode ? `已补 +${code}，但按 +${code} 解析不是有效号码，请核对` : '不是有效的国际号码，请核对国家区号'
    } else if (addedCountryCode && isValidInternational(digits)) {
      warning = `已补 +${code}；这个号码也可能是 +${digits.slice(0, 2)}… 开头的其他国家号码，请核对`
    }
  }
  return { phone, valid: !reason, reason, addedCountryCode, warning }
}

/** 纯数字（含国家区号）是不是有效的国际号码（libphonenumber 的完整规则） */
export function isValidInternational(digits: string): boolean {
  if (!/^\d{6,15}$/.test(digits)) return false
  return parsePhoneNumberFromString(`+${digits}`)?.isValid() ?? false
}

/**
 * 已有数据里疑似缺了国家区号的号码：存的是 10 位（显示为 + 后面 10 位），按这 10 位当国际号码无效、
 * 补上 code 后有效。返回补好的号码，不像就返回 null。
 */
export function suggestCountryFix(phone: string, code: string): string | null {
  const cc = code.replace(/\D/g, '')
  if (!cc || !/^\d+$/.test(phone) || phone.length !== LOCAL_DIGITS) return null
  if (isValidInternational(phone)) return null
  return isValidInternational(cc + phone) ? cc + phone : null
}

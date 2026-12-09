/**
 * 手机号清洗与校验（参考旧插件 shared/phone.js）。
 * 清洗：去掉空格、横杠、括号、点、斜杠，以及从网页 / Excel / 飞书复制带进来的隐藏字符；全角数字转半角；去掉开头的 + 和 00、tel:。
 * 默认国家区号：号码没写国家区号（不以 + 或 00 开头，且不超过 10 位）时自动加上，开头的 0 去掉。
 * 校验：清洗后必须是 8~15 位纯数字。
 */
export const PHONE_MIN_DIGITS = 8
export const PHONE_MAX_DIGITS = 15
/** 不超过这么多位、又没写国家区号的号码，视为本国号码 */
const LOCAL_MAX_DIGITS = 10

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
  if (code && !international && /^\d+$/.test(digits) && digits.length <= LOCAL_MAX_DIGITS) {
    const national = digits.replace(/^0+/, '')
    if (national) {
      phone = code + national
      addedCountryCode = true
    }
  }
  const reason = validatePhone(phone)
  return { phone, valid: !reason, reason, addedCountryCode }
}

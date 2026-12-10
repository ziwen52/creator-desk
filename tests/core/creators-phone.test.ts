import { describe, expect, it } from 'vitest'
import { cleanPhone } from '../../src/core/creators'

/** 期望值写成带空格的形式再去掉空格（仓库里不出现连续 10 位以上的数字） */
const d = (s: string): string => s.replace(/ /g, '')
const US = { defaultCountryCode: '1' }

describe('号码清洗（参考旧插件 shared/phone.js）', () => {
  const cases: [string, { defaultCountryCode?: string }, string, boolean][] = [
    ['+86 138-0013-8000', {}, d('86 1380 013 8000'), true],
    ['0086 (138) 0013 8000', {}, d('86 1380 013 8000'), true],
    ['＋1 (415) 555-2671', {}, d('1 415 555 2671'), true],
    ['00 44 20 7946 0958', {}, d('44 20 7946 0958'), true],
    ['（852）9123　4567', {}, d('852 9123 4567'), true],
    ['12345678', {}, '12345678', true],
    ['1234567', {}, '1234567', false],
    ['138abc00000', {}, '138abc00000', false],
    ['', {}, '', false],
    ['   ', {}, '', false],
    ['(415) 555-2671', US, d('1 415 555 2671'), true],
    ['415.555.2671', US, d('1 415 555 2671'), true],
    [d('415 555 2671'), US, d('1 415 555 2671'), true],
    [d('1 415 555 2671'), US, d('1 415 555 2671'), true],
    ['+1 415-555-2671', US, d('1 415 555 2671'), true],
    ['1-415-555-2671', US, d('1 415 555 2671'), true],
    ['+86 138 0013 8000', US, d('86 1380 013 8000'), true],
    ['\u202A+1 (415) 555\u20112671\u202C', US, d('1 415 555 2671'), true],
    ['４１５５５５２６７１', US, d('1 415 555 2671'), true],
    ['tel:+1 415 555 2671', US, d('1 415 555 2671'), true],
    ['\u200B415 555 2671', US, d('1 415 555 2671'), true],
    ['(415) 555-2671', {}, d('415 555 2671'), true]
  ]
  it.each(cases)('%s %o → %s', (input, options, phone, valid) => {
    const r = cleanPhone(input, options)
    expect(r.phone).toBe(phone)
    expect(r.valid).toBe(valid)
  })

  it('超过 15 位不合格，并给出原因', () => {
    const r = cleanPhone('1234 5678 9012 3456')
    expect(r.valid).toBe(false)
    expect(r.reason).toContain('位数不对')
  })

  it('标记是否自动加了区号', () => {
    expect(cleanPhone('415 555 2671', US).addedCountryCode).toBe(true)
    expect(cleanPhone('+1 415 555 2671', US).addedCountryCode).toBe(false)
  })
})

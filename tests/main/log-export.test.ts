/** 导出日志：号码只留后四位，邮箱遮盖；设置修改记录里的号码同样遮盖。号码、邮箱一律虚构（拼起来写，源代码里不出现连续的长数字）。 */
import { describe, expect, it } from 'vitest'
import { buildLogExport, createLogBuffer, maskLogLine, maskSensitive } from '../../src/main/log-buffer'

const phone = ['1555', '000', '8437'].join('') // 11 位虚构号码
const lid = ['9876', '5432', '1012', '34'].join('')

describe('导出日志的遮盖', () => {
  it('各种写法的号码只留后四位；邮箱换成 [邮箱]', () => {
    expect(maskSensitive(`[outbox] 发给 ${phone} 成功`)).toBe('[outbox] 发给 ******8437 成功')
    expect(maskSensitive(`+${phone}`)).toBe('******8437')
    expect(maskSensitive('+1 555 000 8437')).toBe('******8437')
    expect(maskSensitive('+1 (555) 000-8437')).toBe('******8437')
    expect(maskSensitive(`${lid}@lid`)).toBe('******1234@lid')
    expect(maskSensitive(`${phone}@c.us`)).toBe('******8437@c.us')
    expect(maskSensitive('联系 someone.test@example.test 或 a_b+c@mail.example.org')).toBe('联系 [邮箱] 或 [邮箱]')
  })

  it('不是号码的数字不动：短数字、版本号、日期和时间', () => {
    const text = '版本 0.7.1，已执行迁移 16，今日 30 / 40 条，耗时 1234 ms，预热开始日期：2026-12-21，09:00–20:00'
    expect(maskSensitive(text)).toBe(text)
  })

  it('日志行开头的时间保留，后面遮盖', () => {
    expect(maskLogLine(`2026-12-21 05:39:16 [info] 收到 ${phone} 的消息`)).toBe('2026-12-21 05:39:16 [info] 收到 ******8437 的消息')
  })

  it('导出的文本：设置修改（如「我的号码」）和运行日志都遮盖，内存里的日志原样不动', () => {
    const buf = createLogBuffer(() => Date.UTC(2026, 11, 21, 2))
    buf.push('info', [`[flow] 新达人 ${phone}，邮箱 someone.test@example.test`])
    const text = buildLogExport({
      header: ['Creator Desk 0.7.1'],
      changes: [
        { at: Date.UTC(2026, 11, 21, 1), scope: '流程', label: '我的号码', from: '', to: `${phone}、+1 555 000 1234` },
        { at: Date.UTC(2026, 11, 21, 1), scope: '发送节奏与安全', label: '每日上限', from: '40', to: '30' }
      ],
      lines: buf.lines()
    })
    expect(text).toContain('流程 · 我的号码： → ******8437、******1234')
    expect(text).toContain('发送节奏与安全 · 每日上限：40 → 30')
    expect(text).toContain('[flow] 新达人 ******8437，邮箱 [邮箱]')
    expect(text).not.toContain(phone)
    expect(text).not.toContain('example.test')
    expect(buf.lines()[0]).toContain(phone)
  })
})

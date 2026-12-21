import { describe, expect, it } from 'vitest'
import { judgeSend } from '../../src/main/whatsapp/send-result'

describe('页面桥发送结果的判断（wa-js 不检查发送结果）', () => {
  it('WhatsApp 确认发出才算发出', () => {
    expect(judgeSend({ id: 'x', ack: 1, result: 'OK', mediaStage: 'RESOLVED' })).toBe('ok')
    expect(judgeSend({ id: 'x', ack: 2 })).toBe('ok')
  })
  it('发送结果是错误、图片上传失败、ack = -1：确定没发出', () => {
    expect(judgeSend({ id: 'x', ack: 1, result: 'ERROR_UNKNOWN' })).toMatchObject({ code: 'SEND_FAILED' })
    expect(judgeSend({ id: 'x', ack: 0, mediaStage: 'ERROR_UPLOAD' })).toMatchObject({ code: 'SEND_FAILED', message: expect.stringContaining('图片上传失败') })
    expect(judgeSend({ id: 'x', ack: -1 })).toMatchObject({ code: 'SEND_FAILED' })
  })
  it('还在本地排队（ack = 0）：不确定，交给发件箱核对', () => {
    expect(judgeSend({ id: 'x', ack: 0, result: null, mediaStage: 'UPLOADING' })).toMatchObject({ code: 'POSSIBLY_SENT' })
  })
})

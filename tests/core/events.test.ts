import { describe, expect, it } from 'vitest'
import { createEventBus } from '../../src/core/events'

const resolved = { chatId: 'lid-1', phone: '15550001' }

describe('事件总线', () => {
  it('按订阅顺序调用（流程先、AI 后）', () => {
    const bus = createEventBus()
    const calls: string[] = []
    bus.on('phone.resolved', () => calls.push('flow'))
    bus.on('phone.resolved', () => calls.push('ai'))
    bus.emit('phone.resolved', resolved)
    expect(calls).toEqual(['flow', 'ai'])
  })

  it('处理函数抛错时抛给发事件的一方，后面的不再调用', () => {
    const bus = createEventBus()
    const calls: string[] = []
    bus.on('phone.resolved', () => {
      throw new Error('坏了')
    })
    bus.on('phone.resolved', () => calls.push('later'))
    expect(() => bus.emit('phone.resolved', resolved)).toThrow('坏了')
    expect(calls).toEqual([])
  })

  it('取消订阅后不再收到', () => {
    const bus = createEventBus()
    const calls: string[] = []
    const off = bus.on('phone.resolved', (p) => calls.push(p.phone))
    bus.emit('phone.resolved', resolved)
    off()
    bus.emit('phone.resolved', resolved)
    expect(calls).toEqual(['15550001'])
  })
})

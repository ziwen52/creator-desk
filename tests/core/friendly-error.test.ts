/** 0.7.0：校验错误显示成一句中文（公共函数 friendlyError）；产品图片素材有图片时可以不写文字。 */
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { friendlyError, toFriendlyError } from '../../src/contract/errors'
import { createManualClock } from '../../src/core/clock'
import { openDatabase } from '../../src/core/db'
import { saveTemplate } from '../../src/core/templates'

const IMG = `${'c'.repeat(32)}.png`

describe('校验错误显示成一句中文', () => {
  const schema = z.object({ name: z.string().min(1, '名称不能为空'), n: z.number().min(1, '数量至少 1') })

  it('zod 错误取 schema 里写的 message，不显示 JSON', () => {
    const r = schema.safeParse({ name: '', n: 1 })
    expect(friendlyError(r.error)).toBe('名称不能为空')
    const two = schema.safeParse({ name: '', n: 0 })
    expect(friendlyError(two.error)).toBe('名称不能为空（还有 1 处问题）')
  })

  it('经过 IPC 之后只剩 JSON 文字（带 invoke 前缀）也能取出来', () => {
    const r = schema.safeParse({ name: '', n: 1 })
    const ipc = new Error(`Error invoking remote method 'templates:save': ZodError: ${r.error!.message}`)
    expect(friendlyError(ipc)).toBe('名称不能为空')
  })

  it('普通错误去掉 invoke 前缀原样显示；主进程把校验错误换成一句话', () => {
    expect(friendlyError(new Error("Error invoking remote method 'x': Error: 达人不存在"))).toBe('达人不存在')
    const converted = toFriendlyError(schema.safeParse({ name: '', n: 1 }).error) as Error
    expect(converted.message).toBe('名称不能为空')
    const plain = new Error('别的错误')
    expect(toFriendlyError(plain)).toBe(plain)
  })
})

describe('素材的文字', () => {
  const { db } = openDatabase({ file: ':memory:', clock: createManualClock(0) })
  const clock = createManualClock(0)

  it('产品图片素材有图片时可以不写文字', () => {
    expect(saveTemplate(db, clock, null, { name: '只有图', purpose: 'product_images', body: '', images: [IMG] }).body).toBe('')
  })

  it('开场白和范例仍然必须有文字；产品图片没文字也没图片不行', () => {
    expect(() => saveTemplate(db, clock, null, { name: '空开场', purpose: 'opener', body: '' })).toThrow()
    try {
      saveTemplate(db, clock, null, { name: '空范例', purpose: 'example', body: '  ' })
    } catch (e) {
      expect(friendlyError(e)).toBe('素材文字不能为空')
    }
    try {
      saveTemplate(db, clock, null, { name: '空产品图', purpose: 'product_images', body: '' })
      expect.unreachable()
    } catch (e) {
      expect(friendlyError(e)).toBe('产品图片素材至少要有文字或一张图片')
    }
  })
})

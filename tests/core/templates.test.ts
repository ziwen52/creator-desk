import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createManualClock } from '../../src/core/clock'
import { openDatabase } from '../../src/core/db'
import {
  blocksFromHtml,
  blocksFromMarkdown,
  brandWarnings,
  deleteTemplate,
  importTemplates,
  listTemplates,
  parseBlocks,
  parsePurpose,
  pickTemplate,
  readDocument,
  renderText,
  saveBrand,
  saveImage,
  saveTemplate,
  templateInputSchema,
  unknownVariables,
  variablesFor,
  type Template
} from '../../src/core/templates'
import { createTestDir } from '../helpers/test-dir'
import { STAGE } from '../../src/core/stages'

function setup() {
  const clock = createManualClock(Date.UTC(2026, 0, 1))
  const { db } = openDatabase({ file: ':memory:', clock })
  return { clock, db }
}

const STAGES = [STAGE.uncontacted, STAGE.connected, STAGE.talking]
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])
const PNG_URI = `data:image/png;base64,${Buffer.from(PNG).toString('base64')}`

const creator = { name: 'Amy', tkAccount: '@amy', country: 'US', styleColor: '', wishlistUrl: null, brand: '示例品牌', stage: STAGE.uncontacted }
const brand = {
  id: 1,
  name: '示例品牌',
  tkAccount: '@demo_brand',
  hashtags: '#demo',
  disclosure: null,
  videoRequirements: '30 秒以上，带 #ad',
  facts: null,
  links: 'https://example.com',
  images: [],
  warnings: [],
  createdAt: 0,
  updatedAt: 0
}

describe('变量替换', () => {
  it('替换达人和品牌变量；客户名为空用默认称呼；未知变量保留', () => {
    const vars = variablesFor(creator, brand)
    expect(renderText('Hi {客户名}, 我们是 {品牌名}（{品牌账号}）{ 品牌标签 } {合作标注}', vars)).toBe(
      'Hi Amy, 我们是 示例品牌（@demo_brand）#demo #ad #gifted'
    )
    expect(renderText('Hi {客户名}! {名字}', variablesFor({ ...creator, name: ' ' }, null), 'there')).toBe('Hi there! {名字}')
    expect(renderText('来自{国家}的{款式颜色}', vars)).toBe('来自US的')
    expect(unknownVariables('{客户名} {名字} {TK账号}')).toEqual(['名字'])
  })
})

describe('软件不检查文字内容；广告披露只提醒', () => {
  it('素材里写 review、评论页也能保存（例如验证视频的范例）', () => {
    const { db, clock } = setup()
    const t = saveTemplate(db, clock, null, { name: '验证视频', purpose: 'example', body: 'Please show your Amazon review page in the video.' })
    expect(t.body).toContain('review')
    expect(saveTemplate(db, clock, null, { name: '示例', purpose: 'example', body: '请在视频里展示你的亚马逊评论页' }).id).toBeGreaterThan(0)
  })

  it('视频要求里没有广告披露：显示提醒，不阻止保存', () => {
    expect(brandWarnings({ videoRequirements: '30 秒以上', disclosure: null })[0]).toContain('广告披露')
    expect(brandWarnings({ videoRequirements: '30 秒，#gifted', disclosure: null })).toEqual([])
    expect(brandWarnings({ videoRequirements: '打开 TikTok 内容披露开关', disclosure: null })).toEqual([])
    expect(brandWarnings({ videoRequirements: null, disclosure: '#sponsored' })).toHaveLength(1)
    const { db, clock } = setup()
    const b = saveBrand(db, clock, null, { name: '示例品牌', videoRequirements: '拍一段视频', facts: '可以提 review 和 refund 这些词' })
    expect(b.warnings[0]).toContain('广告披露')
    expect(saveBrand(db, clock, null, { name: '示例品牌二', videoRequirements: '拍一段视频 #ad' }).warnings).toEqual([])
    expect(() => saveBrand(db, clock, null, { name: '示例品牌' })).toThrow('同名')
  })
})

describe('话术库', () => {
  it('编号 T1、T2……编辑不改编号，删除后不复用', () => {
    const { db, clock } = setup()
    const a = saveTemplate(db, clock, null, { name: '开场 A', purpose: 'opener', body: 'Hi {客户名}' })
    const b = saveTemplate(db, clock, null, { name: '跟进', purpose: 'example', stages: [STAGE.connected], body: 'Hello again' })
    expect([a.code, b.code, b.stages]).toEqual(['T1', 'T2', [STAGE.connected]])
    expect(saveTemplate(db, clock, a.id, { name: '开场 A2', purpose: 'opener', body: 'Hey' }).code).toBe('T1')
    deleteTemplate(db, b.id)
    expect(saveTemplate(db, clock, null, { name: 'c', purpose: 'example', body: 'c' })).toMatchObject({ code: 'T3', stages: [] })
    expect(listTemplates(db)).toHaveLength(2)
  })

  it('挑素材：启用、用途、阶段、品牌；指定品牌的优先', () => {
    const t = (id: number, over: Partial<Template>): Template => ({
      id,
      code: `T${id}`,
      name: '',
      purpose: 'opener',
      stages: [],
      brands: [],
      body: String(id),
      images: [],
      enabled: true,
      createdAt: 0,
      updatedAt: 0,
      ...over
    })
    const list = [t(1, {}), t(2, { brands: ['示例品牌'] }), t(3, { enabled: false, brands: ['示例品牌'] }), t(4, { purpose: 'product_images' })]
    expect(pickTemplate(list, 'opener', { stage: STAGE.uncontacted, brand: '示例品牌' })?.id).toBe(2)
    expect(pickTemplate(list, 'opener', { stage: STAGE.uncontacted, brand: '别的' })?.id).toBe(1)
    expect(pickTemplate([t(1, { stages: [STAGE.talking] })], 'opener', { stage: STAGE.uncontacted, brand: null })).toBeNull()
    expect(pickTemplate(list, 'product_images', { stage: STAGE.talking, brand: null })?.id).toBe(4)
    expect(pickTemplate(list, 'example', { stage: STAGE.talking, brand: null })).toBeNull()
  })

  it('图片按内容哈希保存，只接受图片', () => {
    const dir = createTestDir()
    const name = saveImage(dir, PNG)
    expect(name).toMatch(/^[0-9a-f]{32}\.png$/)
    expect(saveImage(dir, PNG)).toBe(name)
    expect(readFileSync(join(dir, name))).toEqual(Buffer.from(PNG))
    expect(() => saveImage(dir, new Uint8Array([1, 2, 3]))).toThrow('只支持')
  })
})

describe('按格式导入话术', () => {
  it('用途文字', () => {
    expect(parsePurpose('开场白')).toBe('opener')
    expect(parsePurpose('产品图片')).toBe('product_images')
    // 旧的用途标签（跟进、停留提醒、阶段通知……）一律当范例
    expect(parsePurpose('第三轮跟进')).toBe('example')
    expect(parsePurpose('Round 4')).toBe('example')
    expect(parsePurpose('停留提醒')).toBe('example')
    expect(parsePurpose('阶段通知')).toBe('example')
    expect(parsePurpose('随便写写')).toBeNull()
  })

  it('推荐格式（Markdown）：二级标题 + 属性行 + 正文 + 图片', () => {
    const md = [
      '# 示例分类',
      '## 开场白 - 寄样邀请',
      '阶段：未联系，有意向, 已回复, 不存在',
      '用途：开场白',
      '品牌：示例品牌',
      'Hi {客户名}! Want a free sample?',
      '',
      `![](${PNG_URI})`,
      '## 再次邀请',
      '用途：第 2 轮跟进',
      'Just checking in.'
    ].join('\n')
    const { items } = parseBlocks(blocksFromMarkdown(md), STAGES)
    expect(items).toHaveLength(2)
    expect(items[0]).toMatchObject({
      category: '示例分类',
      name: '开场白 - 寄样邀请',
      purpose: 'opener',
      stages: [STAGE.uncontacted, STAGE.talking],
      brands: ['示例品牌'],
      body: 'Hi {客户名}! Want a free sample?',
      images: [PNG_URI],
      enabled: true
    })
    expect(items[0]!.warnings).toEqual(['不认识的阶段：不存在'])
    expect(items[1]).toMatchObject({ purpose: 'example', stages: [], body: 'Just checking in.' })
    expect(items[1]).not.toHaveProperty('tag')
  })

  it('兼容格式（mammoth 生成的 HTML）：加粗分类 + 两列表格', () => {
    const html =
      '<p><strong>开场白</strong></p><table><tr><td><p>English</p></td><td><p>中文</p></td></tr>' +
      `<tr><td><p>Hi there &amp; welcome</p><p>Line 2</p></td><td><p>你好</p></td></tr>` +
      `<tr><td><p><img src="${PNG_URI}" /></p><p>See pic</p></td><td></td></tr></table>` +
      '<h1>其他</h1><h2>未知用途</h2><p>Body</p>'
    const blocks = blocksFromHtml(html)
    expect(blocks[0]).toEqual({ type: 'p', text: '开场白', bold: true, images: [] })
    const { items } = parseBlocks(blocks, STAGES)
    expect(items.map((i) => [i.name, i.purpose, i.body, i.note, i.images.length, i.enabled])).toEqual([
      ['开场白-1', 'opener', 'Hi there & welcome\nLine 2', '你好', 0, true],
      ['开场白-2', 'opener', 'See pic', '', 1, true],
      ['未知用途', 'example', 'Body', '', 0, true]
    ])
  })

  it('读 .md 文件、拒绝 .doc；确认导入时图片存成文件；不检查文字内容', async () => {
    const { db, clock } = setup()
    const dir = createTestDir()
    const { blocks } = await readDocument('a.md', new TextEncoder().encode('## A\n用途：开场白\nHi\n## B\n用途：开场白\nleave a review'))
    await expect(readDocument('a.doc', new Uint8Array())).rejects.toThrow('.docx')
    const { items } = parseBlocks(blocks, STAGES)
    items[0]!.images = [PNG_URI]
    const r = importTemplates(db, clock, dir, items)
    expect(r.imported).toBe(2)
    expect(r.failed).toEqual([])
    const saved = listTemplates(db)[0]!
    expect(existsSync(join(dir, saved.images[0]!))).toBe(true)
  })
})

describe('0.7.0：产品图片素材有图片时可以不写文字', () => {
  const img = `${'d'.repeat(32)}.png`
  it('产品图片 + 图片 + 空文字可以保存；开场白、范例仍然必须有文字，错误是一句中文', () => {
    expect(templateInputSchema.safeParse({ name: '产品图', purpose: 'product_images', stages: [], body: '', images: [img] }).success).toBe(true)
    const noImage = templateInputSchema.safeParse({ name: '产品图', purpose: 'product_images', stages: [], body: '  ', images: [] })
    expect(noImage.success).toBe(false)
    expect(noImage.error?.issues[0]?.message).toBe('产品图片素材至少要有文字或一张图片')
    const opener = templateInputSchema.safeParse({ name: '开场', purpose: 'opener', stages: [], body: '' })
    expect(opener.error?.issues[0]?.message).toBe('素材文字不能为空')
  })
})

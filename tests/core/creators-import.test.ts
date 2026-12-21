import { describe, expect, it } from 'vitest'
import { createManualClock } from '../../src/core/clock'
import {
  applyImport,
  creatorsToCsv,
  detectMapping,
  historyStage,
  listCreators,
  parseCsv,
  parseFollowers,
  parsePasted,
  parseSpreadsheet,
  previewImport,
  tableToXlsx,
  updateCreators,
  upsertCreator,
  type Table
} from '../../src/core/creators'
import { openDatabase } from '../../src/core/db'
import { STAGE } from '../../src/core/stages'

function setup() {
  const clock = createManualClock(Date.UTC(2026, 0, 1))
  const { db } = openDatabase({ file: ':memory:', clock })
  return { clock, db }
}

describe('表格解析', () => {
  it('CSV：引号、引号里的逗号和换行、BOM', () => {
    expect(parseCsv('﻿手机号,备注\r\n"+1 555 0001","a, ""b""\nc"\r\n\r\n')).toEqual([
      ['手机号', '备注'],
      ['+1 555 0001', 'a, "b"\nc']
    ])
  })

  it('粘贴：制表符分隔；只有号码时补表头', () => {
    expect(parsePasted('手机号\t名字\n555 0001\tAmy')).toEqual([
      ['手机号', '名字'],
      ['555 0001', 'Amy']
    ])
    expect(parsePasted('+1 555 0001\n+1 555 0002\n')).toEqual([['手机号'], ['+1 555 0001'], ['+1 555 0002']])
  })

  it('Excel：读第一个工作表，数字号码不会变成科学计数法', () => {
    const big = Number('86' + '1380' + '0138' + '000')
    // aoa_to_sheet 写入的是文字；再用 SheetJS 写一个数字单元格，模拟 Excel 里「常规」格式的号码
    const bytes = tableToXlsx([['手机号', '粉丝数'], [big as unknown as string, '12k']])
    const numeric = parseSpreadsheet('a.xlsx', bytes)
    expect(numeric[1]![0]).toBe(String(big))
  })

  it('粉丝数解析', () => {
    expect(parseFollowers('12,345')).toBe(12345)
    expect(parseFollowers('12.3k')).toBe(12300)
    expect(parseFollowers('1.2M')).toBe(1_200_000)
    expect(parseFollowers('3.5万')).toBe(35_000)
    expect(parseFollowers('很多')).toBeNull()
  })
})

describe('列识别', () => {
  it('识别常见表头，收件地址列固定不导入', () => {
    expect(detectMapping(['手机号', '名字', 'TK 账号', '粉丝数', '品牌', '收件地址', '备注'])).toEqual([
      'phone',
      'name',
      'tkAccount',
      'followers',
      'brand',
      'ignore',
      'note'
    ])
  })

  it('飞书表格四列：手机号、状态、意向、阶段', () => {
    expect(detectMapping(['手机号', '状态', '意向', '阶段'])).toEqual(['phone', 'historyStatus', 'historyIntent', 'historyStage'])
  })
})

describe('导入预览与写入', () => {
  it('按清洗后的号码去重：文件里重复、库里已有、不合格', () => {
    const { db, clock } = setup()
    upsertCreator(db, clock, '15550003')
    const table: Table = [['手机号', '名字'], ['+1 555-0001', 'Amy'], ['1 (555) 0001', 'Amy 2'], ['1555 0003', 'Old'], ['12', 'Bad'], ['15550004', 'Bo']]
    const p = previewImport(db, table, detectMapping(table[0]!))
    expect(p.rows.map((r) => r.status)).toEqual(['new', 'duplicate', 'exists', 'invalid', 'new'])
    expect(p.counts).toMatchObject({ new: 2, duplicate: 1, exists: 1, invalid: 1 })
    expect(applyImport(db, clock, table, detectMapping(table[0]!), {})).toEqual({ inserted: 2, skipped: 3 })
    expect(listCreators(db).map((c) => c.phone)).toEqual(['15550003', '15550001', '15550004'])
    expect(listCreators(db)[1]).toMatchObject({ name: 'Amy', stage: STAGE.uncontacted, fromHistory: false })
  })

  it('默认国家区号', () => {
    const { db } = setup()
    const p = previewImport(db, [['手机号'], ['(555) 000-0011']], ['phone'], { defaultCountryCode: '1' })
    expect(p.rows[0]!.phone).toBe('1' + '555' + '0000011')
  })

  it('收件地址列即使手动选了也不导入', () => {
    const { db, clock } = setup()
    const table: Table = [['手机号', '收货地址'], ['15550001', '某某路 1 号']]
    const p = previewImport(db, table, ['phone', 'note'])
    expect(p.addressColumns).toEqual(['收货地址'])
    expect(p.rows[0]!.fields.note).toBeUndefined()
    applyImport(db, clock, table, ['phone', 'note'], {})
    expect(listCreators(db)[0]!.note).toBeNull()
  })

  it('没选手机号列时报错', () => {
    const { db } = setup()
    expect(() => previewImport(db, [['a'], ['1']], ['ignore'])).toThrow('手机号')
  })
})

describe('飞书历史数据', () => {
  const h = (status: string, stage: string, intent = '') => historyStage({ status, stage, intent })

  it('拒绝类最优先：状态已拒绝、阶段已流失 → 明确拒绝（不进黑名单）', () => {
    expect(h('已拒绝', STAGE.shipped)).toMatchObject({ stage: STAGE.refused })
    expect(h('已回复', '已流失')).toMatchObject({ stage: STAGE.refused })
    expect(h('已拒绝', '')).not.toHaveProperty('blacklist')
  })

  it('其次看阶段列（飞书的已回复 / 有意向 → 沟通中）', () => {
    expect(h('已发送', '已回复').stage).toBe(STAGE.talking)
    expect(h('已发送', '有意向').stage).toBe(STAGE.talking)
    expect(h('', '已报价').stage).toBe(STAGE.toOrder)
    expect(h('', STAGE.shipped).stage).toBe(STAGE.shipped)
    expect(h('', '已成交').stage).toBe(STAGE.done)
  })

  it('阶段为空时看状态', () => {
    for (const s of ['已发送', '待跟进', '已结束-无回复', '已结束—无回复']) expect(h(s, '').stage).toBe(STAGE.connected)
    expect(h('已回复', '').stage).toBe(STAGE.talking)
    expect(h('待发送', '').stage).toBe(STAGE.uncontacted)
    expect(h('跳过', '').stage).toBe(STAGE.uncontacted)
    expect(h('失败', '')).toMatchObject({ stage: STAGE.uncontacted, notes: ['历史发送失败', '历史状态：失败'] })
  })

  it('对不上的值需要用户选', () => {
    expect(h('奇怪', '')).toMatchObject({ stage: null, unknown: '状态「奇怪」' })
    expect(h('', '谈判中')).toMatchObject({ stage: null, unknown: '阶段「谈判中」' })
  })

  it('意向写进意向备注；原始状态和阶段写进备注；合作类型 TK 视频、品牌留空、标记来自历史数据', () => {
    const { db, clock } = setup()
    const table: Table = [
      ['手机号', '状态', '意向', '阶段', '地址'],
      ['15550001', '已发送', '高', '已报价', 'X 路'],
      ['15550002', '已拒绝', '', '', ''],
      ['15550003', '奇怪', '低', '', '']
    ]
    const mapping = detectMapping(table[0]!)
    const p = previewImport(db, table, mapping)
    expect(p.history).toBe(true)
    expect(p.counts.needsStage).toBe(1)
    expect(p.rows[2]).toMatchObject({ line: 4, stage: null, unknown: '状态「奇怪」' })
    expect(() => applyImport(db, clock, table, mapping, {})).toThrow('第 4 行')
    expect(listCreators(db)).toHaveLength(0)

    expect(applyImport(db, clock, table, mapping, { 4: STAGE.connected }).inserted).toBe(3)
    const [a, b, c] = listCreators(db)
    expect(a).toMatchObject({ stage: STAGE.toOrder, source: '导入', coopType: 'TK 视频', brand: null, fromHistory: true, blacklisted: false })
    expect(a!.note).toBe('历史状态：已发送\n历史阶段：已报价')
    expect(a).toMatchObject({ intentNote: '高', intentSource: '手动' })
    expect(b).toMatchObject({ stage: STAGE.refused, blacklisted: false, fromHistory: true, intentNote: null })
    expect(c).toMatchObject({ stage: STAGE.connected, note: '历史状态：奇怪', intentNote: '低' })
  })

  it('为标黄的行选「明确拒绝」不加入黑名单（黑名单只放骗子）', () => {
    const { db, clock } = setup()
    const table: Table = [['手机号', '状态'], ['15550001', '？？']]
    applyImport(db, clock, table, detectMapping(table[0]!), { 2: STAGE.refused })
    expect(listCreators(db)[0]).toMatchObject({ stage: STAGE.refused, blacklisted: false })
  })
})

describe('列表、批量修改、导出', () => {
  it('搜索、按阶段和品牌筛选', () => {
    const { db, clock } = setup()
    const a = upsertCreator(db, clock, '15550001', 'Amy')
    const b = upsertCreator(db, clock, '15550002', 'Bob')
    upsertCreator(db, clock, '15550003', 'Cat')
    updateCreators(db, clock, [a.id], { brand: '示例品牌A', stage: '有意向' })
    updateCreators(db, clock, [b.id], { brand: '示例品牌B' })
    expect(listCreators(db, { search: 'am' }).map((c) => c.name)).toEqual(['Amy'])
    expect(listCreators(db, { search: '0002' }).map((c) => c.name)).toEqual(['Bob'])
    expect(listCreators(db, { stages: ['有意向'] }).map((c) => c.name)).toEqual(['Amy'])
    expect(listCreators(db, { brands: ['示例品牌B'], noBrand: true }).map((c) => c.name)).toEqual(['Bob', 'Cat'])
    expect(listCreators(db, { search: '%' })).toHaveLength(0)
  })

  it('批量修改阶段时更新阶段更新时间', () => {
    const { db, clock } = setup()
    const a = upsertCreator(db, clock, '15550001')
    const b = upsertCreator(db, clock, '15550002')
    clock.advance(60_000)
    expect(updateCreators(db, clock, [a.id, b.id], { stage: STAGE.connected, coopType: 'TK 视频' })).toBe(2)
    expect(listCreators(db).every((c) => c.stage === STAGE.connected && c.stageUpdatedAt === clock.now())).toBe(true)
    clock.advance(60_000)
    updateCreators(db, clock, [a.id], { note: 'x' })
    expect(listCreators(db)[0]!.stageUpdatedAt).toBe(clock.now() - 60_000)
    expect(() => updateCreators(db, clock, [a.id], { eta: '明天' } as never)).toThrow()
  })

  it('导出 CSV 带 BOM、表头，防 CSV 注入', () => {
    const { db, clock } = setup()
    const a = upsertCreator(db, clock, '15550001', '=cmd')
    updateCreators(db, clock, [a.id], { note: 'a,"b"' })
    const csv = creatorsToCsv(listCreators(db))
    expect(csv.startsWith('﻿手机号,名字,TK 账号')).toBe(true)
    expect(csv).toContain(`15550001,'=cmd,`)
    expect(csv).toContain('"a,""b"""')
    expect(csv).not.toMatch(/地址/)
  })
})

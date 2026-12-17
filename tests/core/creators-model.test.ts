import { describe, expect, it } from 'vitest'
import { createManualClock } from '../../src/core/clock'
import { BOOLEAN_FIELDS, CREATOR_COLUMNS } from '../../src/core/creators/model'
import { openDatabase } from '../../src/core/db'

describe('达人的定义（creators/model.ts）', () => {
  it('schema 的每个字段在数据库 creators 表里都有对应的列（表里还有几列旧迁移留下、已不用的列）', () => {
    const { db } = openDatabase({ file: ':memory:', clock: createManualClock(0) })
    const columns = (db.prepare('PRAGMA table_info(creators)').all() as { name: string; type: string }[]).map((c) => c.name)
    expect(Object.values(CREATOR_COLUMNS).filter((c) => !columns.includes(c))).toEqual([])
    db.close()
  })

  it('布尔字段就是以前存成 0 / 1 的那几列', () => {
    expect([...BOOLEAN_FIELDS].sort()).toEqual(['aiPaused', 'amazonUrlAi', 'blacklisted', 'fromHistory', 'phonePending', 'scammer', 'tkAccountAi'].sort())
  })
})

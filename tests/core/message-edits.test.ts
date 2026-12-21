/**
 * 0.7.0 对方编辑消息：实时编辑事件和补抓都同步编辑后的内容；当作一次新动作（旧草稿作废、重新生成）。
 * 聊天内容是虚构的测试文字。
 */
import { describe, expect, it } from 'vitest'
import { getRun, openDrafts } from '../../src/core/ai'
import { listMessages } from '../../src/core/messages'
import { STAGE } from '../../src/core/stages'
import { out, setupAi } from '../helpers/ai-setup'

const SEC = 1000

describe('对方编辑消息', () => {
  it('实时编辑：内容更新、记下编辑时间；旧草稿作废，按新内容重新生成', async () => {
    const s = setupAi({ settings: { tierGlobal: 'draft' } })
    s.primary.push({ text: out({ reply: 'first draft (test)' }) }, { text: out({ reply: 'second draft (test)' }) })
    const c = s.creator('15559101', { stage: STAGE.talking })
    const m = s.conn.simulateReply(c.phone, 'how much is shipping?')
    await s.advanceAi(15 * SEC, 5 * SEC)
    const [d1] = openDrafts(s.db, c.id)
    s.clock.advance(SEC)
    s.conn.simulateEdit(m.id, 'how long is shipping?')
    const stored = listMessages(s.db, c.phone).find((x) => x.waId === m.id)!
    expect(stored).toMatchObject({ body: 'how long is shipping?' })
    expect(stored.editedAt).not.toBeNull()
    expect(getRun(s.db, d1!.id)!.outcome).toBe('void')
    await s.advanceAi(15 * SEC, 5 * SEC)
    expect(openDrafts(s.db, c.id).map((d) => d.draftText)).toEqual(['second draft (test)'])
  })

  it('应用没开着时编辑的：补抓时同步编辑后的内容', async () => {
    const s = setupAi({ settings: { tierGlobal: 'draft' } })
    const c = s.creator('15559102', { stage: STAGE.talking })
    const m = s.conn.simulateReply(c.phone, 'original text')
    s.conn.simulateEdit(m.id, 'edited while offline', { event: false })
    await s.sync.catchUp()
    expect(listMessages(s.db, c.phone).find((x) => x.waId === m.id)!.body).toBe('edited while offline')
  })
})

/** 「素材库」页：素材、品牌、图片、链接白名单。入参已按契约校验。 */
import type { Clock } from '../../core/clock'
import { STAGES } from '../../core/creators'
import type { Db } from '../../core/db'
import { getOutboxSettings } from '../../core/outbox'
import {
  deleteBrand,
  deleteTemplate,
  getLinkWhitelist,
  imageDataUri,
  importTemplates,
  listBrands,
  listTemplates,
  parseBlocks,
  readDocument,
  saveBrand,
  saveImage,
  saveLinkWhitelist,
  saveTemplate,
  TEMPLATE_VARS
} from '../../core/templates'
import { contract } from '../../contract'
import { handle } from './handle'

export function registerTemplatesIpc(deps: { db: Db; clock: Clock; imagesDir: string; changed: () => void }): void {
  const { db, clock, imagesDir } = deps

  handle(contract.templates.list, () => listTemplates(db))
  handle(contract.templates.meta, () => ({ variables: [...TEMPLATE_VARS], defaultName: getOutboxSettings(db).defaultName }))
  handle(contract.templates.save, (id, input) => saveTemplate(db, clock, id, input))
  handle(contract.templates.remove, (id) => deleteTemplate(db, id))
  handle(contract.templates.importDoc, async (name, bytes) => {
    const doc = await readDocument(name, bytes)
    return { ...parseBlocks(doc.blocks, STAGES), messages: doc.messages.slice(0, 20) }
  })
  handle(contract.templates.importApply, (items) => importTemplates(db, clock, imagesDir, items))

  handle(contract.brands.list, () => listBrands(db))
  handle(contract.brands.save, (id, input) => {
    const b = saveBrand(db, clock, id, input)
    deps.changed()
    return b
  })
  handle(contract.brands.remove, (id) => deleteBrand(db, id))

  handle(contract.images.save, (bytes) => saveImage(imagesDir, bytes))
  handle(contract.images.data, (name) => imageDataUri(imagesDir, name))

  handle(contract.links.get, () => getLinkWhitelist(db))
  handle(contract.links.save, (list) => {
    saveLinkWhitelist(db, clock, list)
    return getLinkWhitelist(db)
  })
}

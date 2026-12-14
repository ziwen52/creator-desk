/** templates：素材库（开场白、产品图片、范例）、品牌（事实卡）、链接白名单。templates、brands 表归本模块所有。 */
export {
  deleteBrand,
  deleteTemplate,
  getBrandByName,
  getTemplate,
  listBrands,
  listTemplates,
  saveBrand,
  saveTemplate,
  setTemplateEnabled
} from './store'
export {
  brandInputSchema,
  EXAMPLE_TAGS,
  isExampleTag,
  TAG_LABELS,
  type ExampleTag,
  type TemplateUse,
  imageNameSchema,
  MAX_BRAND_IMAGES,
  MAX_IMAGES,
  MAX_ROUND,
  PURPOSE_LABELS,
  PURPOSES,
  purposeName,
  templateInputSchema,
  type Brand,
  type BrandInput,
  type Purpose,
  type Template,
  type TemplateInput
} from './types'
export { brandProblems, complianceProblems, hasDisclosure } from './compliance'
export {
  appliesTo,
  matchesUse,
  BRAND_VARS,
  CREATOR_VARS,
  pickTemplate,
  renderText,
  TEMPLATE_VARS,
  unknownVariables,
  variablesFor,
  type CreatorVars
} from './render'
export { imageDataUri, imagePath, MAX_IMAGE_BYTES, saveDataUri, saveImage, sniffImage } from './images'
export { blocksFromHtml, blocksFromMarkdown, parseHtml, type Block, type Cell } from './blocks'
export { parseBlocks, parsePurpose, readDocument, type ImportedTemplate } from './docimport'
export { importTemplates, type TemplateImportResult } from './importer'
export { getLinkWhitelist, linkWhitelistSchema, saveLinkWhitelist, type LinkEntry } from './links'

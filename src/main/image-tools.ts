/** 看图用的缩图工具：Electron 自带的 nativeImage 解码、缩到长边不超过 maxSide、转 JPEG（不加新依赖）。 */
import { nativeImage } from 'electron'
import { fitSize, type ImageTools } from '../core/ai'

export const imageTools: ImageTools = {
  toJpeg(bytes, maxSide) {
    const img = nativeImage.createFromBuffer(Buffer.from(bytes))
    if (img.isEmpty()) return null
    const { width, height } = img.getSize()
    const size = fitSize(width, height, maxSide)
    const out = size.width === width && size.height === height ? img : img.resize({ ...size, quality: 'good' })
    return new Uint8Array(out.toJPEG(85))
  }
}

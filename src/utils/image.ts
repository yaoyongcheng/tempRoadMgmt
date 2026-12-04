/**
 * 手机拍照 / 相册选择的图片压缩。
 *
 * 现场一张原图 3~8MB，三张就超过 localStorage 5MB 配额，而且上传也没必要。
 * canvas 缩到长边 960、JPEG 0.72，通常 80~150KB，详情页观感不受影响。
 *
 * 后端 complaint_photo.photo_url 早期是 VARCHAR(1000)，装不下 data URL，
 * 带照片的投诉会直接 409（已由后端 V4 迁移放宽为 MEDIUMTEXT）。这里额外按字符
 * 预算逐级回落，避免个别机型忽略质量参数时把几 MB 的字符串塞进请求体。
 */
const MAX_EDGE = 960
const QUALITY = 0.72

/** 单张照片 data URL 的字符上限（约 300KB 原图），超出则继续降档。 */
const MAX_CHARS = 400_000

/** 逐级回落的压缩档位：先保清晰度，实在压不下去再降分辨率。 */
const STEPS: Array<{ edge: number; quality: number }> = [
  { edge: MAX_EDGE, quality: QUALITY },
  { edge: 720, quality: 0.6 },
  { edge: 560, quality: 0.5 },
  { edge: 420, quality: 0.4 },
]

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onerror = () => reject(new Error('image'))
    img.onload = () => resolve(img)
    img.src = src
  })
}

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('read'))
    reader.onload = () => resolve(String(reader.result))
    reader.readAsDataURL(file)
  })
}

function encode(img: HTMLImageElement, edge: number, quality: number): string | null {
  const scale = Math.min(1, edge / Math.max(img.width, img.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(img.width * scale))
  canvas.height = Math.max(1, Math.round(img.height * scale))
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
  return canvas.toDataURL('image/jpeg', quality)
}

/**
 * 压缩一张图片为 data URL。
 * 全部档位都超预算时抛错，由调用方提示「照片过大」而不是提交一个畸形请求。
 */
export async function compressImage(file: File): Promise<string> {
  const raw = await readAsDataUrl(file)
  const img = await loadImage(raw)

  let last: string | null = null
  for (const step of STEPS) {
    const out = encode(img, step.edge, step.quality)
    if (!out) break
    last = out
    if (out.length <= MAX_CHARS) return out
  }
  if (last && last.length <= MAX_CHARS) return last
  throw new Error('too-large')
}

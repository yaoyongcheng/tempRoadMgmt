/**
 * 总图分享：把「底图 + 道路着色 + 文字清单」拼成一张 PNG。
 *
 * 现场习惯是微信群发图，不是发链接：手机端没有打印条件，截图又会带上状态栏和
 * 操作按钮。这里用 canvas 画一张干净的图，优先走系统分享面板（可直接发微信），
 * 不支持时退化为下载。
 */
export interface ShareRoad {
  points: [number, number][]
  color: string
  /** 线宽（图幅单位）：与底图绿带等宽，主路 4 / 支路 2.4，不要自己放大 */
  band: number
}

export async function shareOverviewPng(input: {
  title: string
  baseSvg: string
  roads: ShareRoad[]
  rows: string[]
}): Promise<'shared' | 'saved'> {
  const inner = input.baseSvg
    .replace(/^[\s\S]*?<svg[^>]*>/i, '')
    .replace(/<\/svg>\s*$/i, '')
  const marks = input.roads
    .map(
      (road) =>
        `<polyline points="${road.points.map((point) => point.join(',')).join(' ')}" fill="none" stroke="${road.color}" stroke-width="${road.band}" stroke-linecap="round" />`,
    )
    .join('')
  // 视口宽高比从底图自带的 viewBox 读，v6 之后是 400×286（以前写死 400×520，
  // 换版本后分享图会被拉长、厂区上下留一大片空）
  const box = /viewBox="([^"]+)"/i.exec(input.baseSvg)?.[1] || '0 0 400 286'
  const parts = box.trim().split(/[\s,]+/).map(Number)
  const viewW = Number.isFinite(parts[2]) && parts[2] > 0 ? parts[2] : 400
  const viewH = Number.isFinite(parts[3]) && parts[3] > 0 ? parts[3] : 286
  const width = 800
  const mapH = Math.round((width * viewH) / viewW)
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${mapH}" viewBox="${box}">${inner}${marks}</svg>`
  const mapImage = await loadSvg(svg)

  const lineH = 28
  const font = '18px "Microsoft YaHei", "PingFang SC", sans-serif'
  const canvas = document.createElement('canvas')
  canvas.width = width
  const probe = canvas.getContext('2d')
  if (!probe) throw new Error('canvas')
  probe.font = font
  const lines = wrapRows(input.rows, width - 48, probe)
  const height = 72 + mapH + 16 + lines.length * lineH + 24
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('canvas')
  ctx.fillStyle = '#f4f7fb'
  ctx.fillRect(0, 0, width, height)
  ctx.fillStyle = '#163a86'
  ctx.font = '28px "Microsoft YaHei", "PingFang SC", sans-serif'
  ctx.fillText(input.title, 24, 46)
  ctx.drawImage(mapImage, 0, 64, width, mapH)
  ctx.fillStyle = '#1e2a44'
  ctx.font = font
  lines.forEach((line, index) => {
    ctx.fillText(line, 24, 64 + mapH + 28 + index * lineH)
  })

  const png = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('png'))), 'image/png')
  })
  const file = new File([png], `${input.title}.png`, { type: 'image/png' })
  const nav = navigator as Navigator & { canShare?: (data: ShareData) => boolean }
  if (nav.share && nav.canShare?.({ files: [file] })) {
    await nav.share({ title: input.title, text: [input.title, ...input.rows].join('\n'), files: [file] })
    return 'shared'
  }
  if (nav.share) {
    await nav.share({ title: input.title, text: [input.title, ...input.rows].join('\n') })
    return 'shared'
  }
  const link = document.createElement('a')
  link.href = URL.createObjectURL(png)
  link.download = `${input.title}.png`
  link.click()
  URL.revokeObjectURL(link.href)
  return 'saved'
}

/** 按画布宽度折行，续行缩进两字，避免手机号码被裁掉 */
function wrapRows(rows: string[], maxWidth: number, ctx: CanvasRenderingContext2D): string[] {
  const out: string[] = []
  for (const row of rows) {
    let rest = row
    let first = true
    let guard = 0
    while (rest && guard < 40) {
      guard += 1
      const prefix = first ? '' : '  '
      let cut = rest.length
      while (cut > 1 && ctx.measureText(prefix + rest.slice(0, cut)).width > maxWidth) cut -= 1
      // 尽量在空格处断开，避免把手机号、里程这类数字劈成两半
      if (cut < rest.length) {
        const space = rest.lastIndexOf(' ', cut)
        if (space > 8) cut = space
      }
      out.push(prefix + rest.slice(0, cut).trimEnd())
      rest = rest.slice(cut).trimStart()
      first = false
    }
  }
  return out.length ? out : ['']
}

function loadSvg(svg: string): Promise<HTMLImageElement> {  return new Promise((resolve, reject) => {
    const image = new Image()
    const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }))
    image.onload = () => {
      URL.revokeObjectURL(url)
      resolve(image)
    }
    image.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('svg'))
    }
    image.src = url
  })
}

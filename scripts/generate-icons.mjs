/**
 * ⚠️ 已停用（2026-12-18）：本项目图标已统一为「云构智策」品牌图标，
 *    与 xycDigitalMap 项目一致。public/ 下 7 张图标与 startup/ 启动图
 *    均来自品牌母图 scripts/assets/app-icon-1024.png，勿再运行本脚本，
 *    否则会把图标覆盖回旧版蓝色透视道路图案。
 *    重新出图请用 `python scripts/render-icons.py`（需 Pillow）。
 *
 * ---- 以下为旧版说明（仅备查）----
 * PWA 图标与 iOS 启动图生成器（零依赖）
 *
 * 现场离线环境不一定有图像处理库，这里用 zlib + 手写 PNG 编码直接产出：
 *   public/favicon-64.png        桌面标签页
 *   public/pwa-152x152.png       iPad mini
 *   public/pwa-167x167.png       iPad Pro
 *   public/apple-touch-icon.png  iPhone 主屏（180）
 *   public/pwa-192x192.png       安卓主屏 / 启动骨架
 *   public/pwa-512x512.png       manifest 标准图标
 *   public/pwa-maskable-512.png  安卓自适应图标（主体缩进 80% 安全区）
 *   public/startup/*.png         iOS 独立运行启动画面
 *
 * 图形：蓝色渐变底 + 透视道路（白色路面、蓝色虚线中心线），
 * 与系统「占道」主题一致，且在小尺寸下仍可辨认。
 *
 * 运行：npm run icons
 */
import { deflateSync } from 'node:zlib'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

// 保护：默认不再生成旧版道路图标，避免误运行 `npm run icons` 把品牌图标覆盖回去
if (!process.argv.includes('--force-legacy')) {
  console.error('generate-icons.mjs 已停用：当前图标为「云构智策」品牌套件，来源 scripts/assets/app-icon-1024.png。')
  console.error('如确需重出旧版蓝色道路图标，请运行：node scripts/generate-icons.mjs --force-legacy')
  process.exit(0)
}

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const PUBLIC = resolve(ROOT, 'public')

/* ---------------------------------- PNG ---------------------------------- */

const CRC_TABLE = (() => {
  const table = new Int32Array(256)
  for (let n = 0; n < 256; n += 1) {
    let c = n
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c
  }
  return table
})()

function crc32(buf) {
  let c = -1
  for (let i = 0; i < buf.length; i += 1) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  return (c ^ -1) >>> 0
}

function chunk(type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length, 0)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body), 0)
  return Buffer.concat([len, body, crc])
}

function encodePng(width, height, rgba) {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // RGBA
  ihdr[10] = 0
  ihdr[11] = 0
  ihdr[12] = 0

  const stride = width * 4
  const raw = Buffer.alloc((stride + 1) * height)
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0 // filter: none
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, y * stride + stride)
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

/* --------------------------------- Canvas -------------------------------- */

class Canvas {
  constructor(w, h, transparent = false) {
    this.w = w
    this.h = h
    this.data = Buffer.alloc(w * h * 4)
    if (!transparent) this.data.fill(255)
  }

  blend(x, y, r, g, b, a) {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h || a <= 0) return
    const i = (y * this.w + x) * 4
    const d = this.data
    const sa = a / 255
    const da = d[i + 3] / 255
    const oa = sa + da * (1 - sa)
    if (oa <= 0) return
    d[i] = Math.round((r * sa + d[i] * da * (1 - sa)) / oa)
    d[i + 1] = Math.round((g * sa + d[i + 1] * da * (1 - sa)) / oa)
    d[i + 2] = Math.round((b * sa + d[i + 2] * da * (1 - sa)) / oa)
    d[i + 3] = Math.round(oa * 255)
  }

  /** 圆角矩形（含抗锯齿：按像素中心到圆角边界的距离羽化） */
  roundedRect(x, y, w, h, radius, color) {
    const [r, g, b] = color
    const alpha = color[3] ?? 255
    const x0 = Math.max(0, Math.floor(x))
    const y0 = Math.max(0, Math.floor(y))
    const x1 = Math.min(this.w - 1, Math.ceil(x + w))
    const y1 = Math.min(this.h - 1, Math.ceil(y + h))
    for (let py = y0; py <= y1; py += 1) {
      for (let px = x0; px <= x1; px += 1) {
        const cx = px + 0.5
        const cy = py + 0.5
        const dx = Math.max(x + radius - cx, 0, cx - (x + w - radius))
        const dy = Math.max(y + radius - cy, 0, cy - (y + h - radius))
        const dist = Math.hypot(dx, dy)
        const cover = Math.max(0, Math.min(1, radius - dist + 0.5))
        if (cover > 0) this.blend(px, py, r, g, b, alpha * cover)
      }
    }
  }

  /** 凸多边形（扫描线 + 1px 覆盖率近似抗锯齿） */
  polygon(points, color) {
    const [r, g, b] = color
    const alpha = color[3] ?? 255
    const ys = points.map((p) => p[1])
    const y0 = Math.max(0, Math.floor(Math.min(...ys)))
    const y1 = Math.min(this.h - 1, Math.ceil(Math.max(...ys)))
    for (let py = y0; py <= y1; py += 1) {
      const cy = py + 0.5
      const xs = []
      for (let i = 0; i < points.length; i += 1) {
        const a = points[i]
        const c = points[(i + 1) % points.length]
        if (a[1] === c[1]) continue
        if ((a[1] <= cy && c[1] > cy) || (c[1] <= cy && a[1] > cy)) {
          xs.push(a[0] + ((cy - a[1]) / (c[1] - a[1])) * (c[0] - a[0]))
        }
      }
      xs.sort((a, c) => a - c)
      for (let i = 0; i + 1 < xs.length; i += 2) {
        const from = Math.max(0, Math.ceil(xs[i] - 0.5))
        const to = Math.min(this.w - 1, Math.floor(xs[i + 1] - 0.5))
        for (let px = from; px <= to; px += 1) this.blend(px, py, r, g, b, alpha)
      }
    }
  }

  /** 垂直渐变铺底 */
  gradient(top, bottom) {
    for (let y = 0; y < this.h; y += 1) {
      const t = y / Math.max(1, this.h - 1)
      const r = Math.round(top[0] + (bottom[0] - top[0]) * t)
      const g = Math.round(top[1] + (bottom[1] - top[1]) * t)
      const b = Math.round(top[2] + (bottom[2] - top[2]) * t)
      for (let x = 0; x < this.w; x += 1) {
        const i = (y * this.w + x) * 4
        this.data[i] = r
        this.data[i + 1] = g
        this.data[i + 2] = b
        this.data[i + 3] = 255
      }
    }
  }

  blit(src, dx, dy) {
    for (let y = 0; y < src.h; y += 1) {
      const ty = dy + y
      if (ty < 0 || ty >= this.h) continue
      for (let x = 0; x < src.w; x += 1) {
        const tx = dx + x
        if (tx < 0 || tx >= this.w) continue
        const si = (y * src.w + x) * 4
        this.blend(tx, ty, src.data[si], src.data[si + 1], src.data[si + 2], src.data[si + 3])
      }
    }
  }
}

/* ---------------------------------- 图形 --------------------------------- */

/**
 * 画图标主体。
 * @param inset 安全区内缩比例（1 = 占满；0.8 = maskable 安全区）
 */
function drawIcon(size, inset = 1) {
  const c = new Canvas(size, size)
  c.gradient([92, 152, 255], [43, 104, 224])

  // 右上角柔光，避免整块纯色
  const glow = new Canvas(size, size, true)
  const gr = size * 0.52
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const d = Math.hypot(x - size * 0.82, y - size * 0.14) / gr
      if (d < 1) glow.blend(x, y, 255, 255, 255, Math.round(28 * (1 - d) ** 2))
    }
  }
  c.blit(glow, 0, 0)

  const s = size * inset
  const ox = (size - s) / 2
  const oy = (size - s) / 2
  const X = (v) => ox + v * s
  const Y = (v) => oy + v * s

  // 透视路面
  const road = [
    [X(0.245), Y(0.86)],
    [X(0.755), Y(0.86)],
    [X(0.567), Y(0.235)],
    [X(0.433), Y(0.235)],
  ]
  c.polygon(road, [255, 255, 255, 246])

  // 虚线中心线（近大远小）
  const dashes = [
    [0.78, 0.838, 0.024],
    [0.69, 0.742, 0.021],
    [0.6, 0.652, 0.018],
    [0.512, 0.568, 0.015],
    [0.432, 0.49, 0.0125],
    [0.36, 0.418, 0.0105],
  ]
  for (const [top, bottom, width] of dashes) {
    c.polygon(
      [
        [X(0.5 - width / 2), Y(bottom)],
        [X(0.5 + width / 2), Y(bottom)],
        [X(0.5 + width * 0.36), Y(top)],
        [X(0.5 - width * 0.36), Y(top)],
      ],
      [59, 124, 255, 235],
    )
  }

  // 路侧两个白色方块，像地块上的建筑
  c.roundedRect(X(0.075), Y(0.3), s * 0.13, s * 0.1, s * 0.02, [255, 255, 255, 96])
  c.roundedRect(X(0.795), Y(0.44), s * 0.12, s * 0.12, s * 0.02, [255, 255, 255, 78])

  return c
}

/* --------------------------------- 产出 ---------------------------------- */

function write(path, canvas) {
  const out = resolve(PUBLIC, path)
  mkdirSync(dirname(out), { recursive: true })
  writeFileSync(out, encodePng(canvas.w, canvas.h, canvas.data))
  console.log(`  ✓ ${path}  ${canvas.w}×${canvas.h}`)
}

const ICONS = [
  ['favicon-64.png', 64, 1],
  ['pwa-152x152.png', 152, 1],
  ['pwa-167x167.png', 167, 1],
  ['apple-touch-icon.png', 180, 1],
  ['pwa-192x192.png', 192, 1],
  ['pwa-512x512.png', 512, 1],
  ['pwa-maskable-512.png', 512, 0.8],
]

console.log('生成 PWA 图标…')
for (const [name, size, inset] of ICONS) write(name, drawIcon(size, inset))

// iOS 启动图：渐变底 + 居中图标（图标占短边 22%）
const STARTUP = [
  [750, 1334],
  [1125, 2436],
  [828, 1792],
  [1170, 2532],
  [1179, 2556],
  [1284, 2778],
  [1290, 2796],
  [1320, 2868],
  [1206, 2622],
  [1242, 2208],
]

console.log('生成 iOS 启动画面…')
for (const [w, h] of STARTUP) {
  const canvas = new Canvas(w, h)
  canvas.gradient([238, 245, 255], [215, 231, 255])
  const iconSize = Math.round(Math.min(w, h) * 0.22)
  const icon = drawIcon(iconSize)
  canvas.blit(icon, Math.round((w - iconSize) / 2), Math.round(h * 0.4 - iconSize / 2))
  write(`startup/${w}x${h}.png`, canvas)
}

console.log('完成。')

# -*- coding: utf-8 -*-
"""
从母图 scripts/assets/app-icon-1024.png 重出全部 PWA 图标尺寸与 iOS 启动图。

母图已经是「满幅方形、无白边、无光晕」的成品，这里只做缩放与 maskable 的安全区排版：
- any / apple-touch / favicon：直接 LANCZOS 缩到目标尺寸；
- maskable：主体缩到 80% 安全区，四周用逐列/逐行 10px 中位色拉伸补满
  （底部文字靠近下沿，不缩进去会被圆形遮罩切掉；直接拉 1px 边会把噪点拉成条纹）。
"""
import os
import statistics
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MASTER = os.path.join(ROOT, "scripts", "assets", "app-icon-1024.png")
PUB = os.path.join(ROOT, "public")


def _median_strip(pixels):
    return tuple(int(statistics.median([p[k] for p in pixels])) for k in range(3))


def edge_pad(im, total, content_ratio=0.8):
    total = int(total)
    inner_s = int(round(total * content_ratio))
    pad = (total - inner_s) // 2
    inner = im.resize((inner_s, inner_s), Image.LANCZOS).convert("RGB")
    band = 10

    top_cols = inner.crop((0, 0, inner_s, band)).load()
    bot_cols = inner.crop((0, inner_s - band, inner_s, inner_s)).load()
    left_rows = inner.crop((0, 0, band, inner_s)).load()
    right_rows = inner.crop((inner_s - band, 0, inner_s, inner_s)).load()

    top_line = Image.new("RGB", (inner_s, 1))
    bot_line = Image.new("RGB", (inner_s, 1))
    for x in range(inner_s):
        top_line.putpixel((x, 0), _median_strip([top_cols[x, y] for y in range(band)]))
        bot_line.putpixel((x, 0), _median_strip([bot_cols[x, y] for y in range(band)]))

    left_line = Image.new("RGB", (1, inner_s))
    right_line = Image.new("RGB", (1, inner_s))
    for y in range(inner_s):
        left_line.putpixel((0, y), _median_strip([left_rows[x, y] for x in range(band)]))
        right_line.putpixel((0, y), _median_strip([right_rows[x, y] for x in range(band)]))

    canvas = Image.new("RGB", (total, total), inner.getpixel((0, 0)))
    canvas.paste(top_line.resize((inner_s, pad), Image.BILINEAR), (pad, 0))
    canvas.paste(bot_line.resize((inner_s, total - pad - inner_s), Image.BILINEAR), (pad, pad + inner_s))
    canvas.paste(left_line.resize((pad, inner_s), Image.BILINEAR), (0, pad))
    canvas.paste(right_line.resize((total - pad - inner_s, inner_s), Image.BILINEAR), (pad + inner_s, pad))
    canvas.paste(inner, (pad, pad))

    canvas.paste(top_line.crop((0, 0, 1, 1)).resize((pad, pad)), (0, 0))
    canvas.paste(top_line.crop((inner_s - 1, 0, inner_s, 1)).resize((pad, pad)), (pad + inner_s, 0))
    canvas.paste(bot_line.crop((0, 0, 1, 1)).resize((pad, pad)), (0, pad + inner_s))
    canvas.paste(bot_line.crop((inner_s - 1, 0, inner_s, 1)).resize((pad, pad)), (pad + inner_s, pad + inner_s))
    return canvas


def main():
    master = Image.open(MASTER).convert("RGB")
    if master.size != (1024, 1024):
        master = master.resize((1024, 1024), Image.LANCZOS)

    for name, size in (
        ("pwa-192x192.png", 192),
        ("pwa-512x512.png", 512),
        ("pwa-152x152.png", 152),
        ("pwa-167x167.png", 167),
        ("apple-touch-icon.png", 180),
        ("favicon-64.png", 64),
    ):
        path = os.path.join(PUB, name)
        master.resize((size, size), Image.LANCZOS).save(path, optimize=True)
        print("wrote", name, size, os.path.getsize(path), "bytes")

    mk_path = os.path.join(PUB, "pwa-maskable-512.png")
    edge_pad(master, 512, 0.8).save(mk_path, optimize=True)
    print("wrote pwa-maskable-512.png", os.path.getsize(mk_path), "bytes")


if __name__ == "__main__":
    main()

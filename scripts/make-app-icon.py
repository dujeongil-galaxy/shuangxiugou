#!/usr/bin/env python3
"""生成 JJGO APP 图标（方案 A：购物袋挂锁），从单一 1024 主图缩放出 Android 全套密度。

设计口径（2026-12-12 站长选定 A 方案）：
  延续 sxgo 品牌购物袋，袋口挂一把金色锁，深绿底 —— 既是「双休购」的袋，
  又是「加密私密」的锁，和站点顶栏 sxg-logo.png 的绿袋一脉相承。
  只依赖 Pillow，零外部素材；主图常量集中在顶部，改配色/尺寸只改一处。

输出：
  android-app/app/src/main/res/mipmap-{m,hd,xhd,xxhd,xxxhd}pi/ic_launcher.png
  android-app/app/src/main/res/mipmap-anydpi-v26/ic_launcher.xml  (adaptive)
  android-app/app/src/main/res/drawable/ic_launcher_foreground.png
  android-app/app/src/main/res/values/ic_launcher_background.xml
"""
from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
RES = ROOT / "android-app" / "app" / "src" / "main" / "res"

# ---- 品牌配色（与 widget 方案 A 同一套）----
BG = "#12351C"       # 深绿底
BAG = "#A6D829"      # 黄绿购物袋描边
LOCK = "#FFCE3A"     # 金色锁
LOCK_HOLE = "#12351C"

S = 1024  # 主图画布边长


def draw_bag_and_lock(d: ImageDraw.ImageDraw, scale: float = 1.0):
    """在 1024 画布上画购物袋 + 挂锁；adaptive 前景可缩小并居中。"""
    def p(*pts):
        return [int(x * scale) for x in pts]

    cx = S / 2
    # adaptive 前景收进安全区：袋整体缩到 ~0.62，居中
    if scale != 1.0:
        off = (S - S * scale) / 2
        d = TranslatedDraw(d, off, off)

    # 袋身：圆角矩形描边
    d.rounded_rectangle(p(230, 410, 794, 819), radius=int(90 * scale),
                        outline=BAG, width=int(56 * scale))
    # 提手：上半圆弧
    d.arc(p(358, 218, 666, 482), start=180, end=360,
          fill=BAG, width=int(56 * scale))
    # 金色锁体
    d.rounded_rectangle(p(435, 538, 589, 666), radius=int(28 * scale),
                        fill=LOCK)
    # 锁梁：上半圆弧
    d.arc(p(467, 452, 557, 578), start=180, end=360,
          fill=LOCK, width=int(34 * scale))
    # 锁孔
    d.ellipse(p(503, 586, 521, 604), fill=LOCK_HOLE)
    d.rounded_rectangle(p(507, 598, 517, 618), radius=int(4 * scale),
                        fill=LOCK_HOLE)


class TranslatedDraw:
    """把绘制整体平移 (dx,dy)，用于 adaptive 前景居中。"""

    def __init__(self, d, dx, dy):
        self.d, self.dx, self.dy = d, dx, dy

    def rounded_rectangle(self, box, **kw):
        x0, y0, x1, y1 = box
        self.d.rounded_rectangle((x0 + self.dx, y0 + self.dy, x1 + self.dx, y1 + self.dy), **kw)

    def arc(self, box, **kw):
        x0, y0, x1, y1 = box
        self.d.arc((x0 + self.dx, y0 + self.dy, x1 + self.dx, y1 + self.dy), **kw)

    def ellipse(self, box, **kw):
        x0, y0, x1, y1 = box
        self.d.ellipse((x0 + self.dx, y0 + self.dy, x1 + self.dx, y1 + self.dy), **kw)


def build():
    # 1) 主图（legacy 图标源：深绿圆角底 + 袋 + 锁）
    master = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    dm = ImageDraw.Draw(master)
    dm.rounded_rectangle((0, 0, S - 1, S - 1), radius=230, fill=BG)
    draw_bag_and_lock(dm)

    densities = {"mdpi": 48, "hdpi": 72, "xhdpi": 96, "xxhdpi": 144, "xxxhdpi": 192}
    for name, size in densities.items():
        out = RES / f"mipmap-{name}"
        out.mkdir(parents=True, exist_ok=True)
        master.resize((size, size), Image.LANCZOS).save(out / "ic_launcher.png")

    # 2) adaptive 前景：透明底，仅袋 + 锁，收进中心安全区
    fg = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    df = ImageDraw.Draw(fg)
    draw_bag_and_lock(df, scale=0.62)
    fg_dir = RES / "drawable"
    fg_dir.mkdir(parents=True, exist_ok=True)
    fg.resize((432, 432), Image.LANCZOS).save(fg_dir / "ic_launcher_foreground.png")

    # 3) adaptive 描述文件
    v26 = RES / "mipmap-anydpi-v26"
    v26.mkdir(parents=True, exist_ok=True)
    (v26 / "ic_launcher.xml").write_text(
        '<?xml version="1.0" encoding="utf-8"?>\n'
        '<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n'
        '    <background android:drawable="@color/ic_launcher_background"/>\n'
        '    <foreground android:drawable="@drawable/ic_launcher_foreground"/>\n'
        '</adaptive-icon>\n', encoding="utf-8")

    values = RES / "values"
    values.mkdir(parents=True, exist_ok=True)
    (values / "ic_launcher_background.xml").write_text(
        '<?xml version="1.0" encoding="utf-8"?>\n'
        f'<resources><color name="ic_launcher_background">{BG}</color></resources>\n',
        encoding="utf-8")

    # 4) 顺带导出一张 512 预览（供下载引导页/文档引用，非图标资源）
    preview = ROOT / "assets" / "jjgo-icon.png"
    preview.parent.mkdir(parents=True, exist_ok=True)
    master.resize((512, 512), Image.LANCZOS).save(preview)

    print("图标已生成：")
    for name in densities:
        print(f"  mipmap-{name}/ic_launcher.png")
    print("  drawable/ic_launcher_foreground.png")
    print("  mipmap-anydpi-v26/ic_launcher.xml")
    print(f"  {preview.relative_to(ROOT)}")


if __name__ == "__main__":
    build()

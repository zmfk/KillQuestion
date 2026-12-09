from PIL import Image, ImageDraw, ImageFilter
import os

ROOT = r'D:\文档\deepseek-harness\KillQuestion'
SRC = os.path.join(ROOT, 'public', 'icon-512.png')
RES = os.path.join(ROOT, 'android', 'app', 'src', 'main', 'res')

icon = Image.open(SRC).convert('RGBA')
# 品牌绿：从图标左上角取色
brand = icon.getpixel((50, 256))[:3]
print('brand', brand)

def rounded(size):
    return icon.resize((size, size), Image.LANCZOS)

def circular(size):
    im = rounded(size)
    mask = Image.new('L', (size, size), 0)
    d = ImageDraw.Draw(mask)
    d.ellipse((0, 0, size - 1, size - 1), fill=255)
    out = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    out.paste(im, (0, 0), mask)
    return out

# 从原图抠出白色 KQ，做成透明前景；裁掉外圈，避免把白色圆角带进去
crop = icon.crop((90, 90, 422, 422)).convert('RGBA')
fg = Image.new('RGBA', crop.size, (255, 255, 255, 0))
src = crop.load()
dst = fg.load()
for y in range(crop.height):
    for x in range(crop.width):
        r, g, b, a = src[x, y]
        avg = (r + g + b) / 3
        # 背景绿 avg≈70，白字 avg≈255；中间做柔和过渡
        alpha = int(max(0, min(255, (avg - 95) / 150 * 255)))
        dst[x, y] = (255, 255, 255, alpha)

# 自适应图标前景：108dp 画布，KQ 放在中间约 58% 大小
for density, size in [('mdpi', 108), ('hdpi', 162), ('xhdpi', 216), ('xxhdpi', 324), ('xxxhdpi', 432)]:
    canvas = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    logo_size = int(size * 0.58)
    logo = fg.resize((logo_size, logo_size), Image.LANCZOS)
    canvas.paste(logo, ((size - logo_size) // 2, (size - logo_size) // 2), logo)
    canvas.save(os.path.join(RES, f'mipmap-{density}', 'ic_launcher_foreground.png'))

# 传统图标
for density, size in [('mdpi', 48), ('hdpi', 72), ('xhdpi', 96), ('xxhdpi', 144), ('xxxhdpi', 192)]:
    rounded(size).save(os.path.join(RES, f'mipmap-{density}', 'ic_launcher.png'))
    circular(size).save(os.path.join(RES, f'mipmap-{density}', 'ic_launcher_round.png'))

# 自适应图标背景色改成品牌绿
with open(os.path.join(RES, 'values', 'ic_launcher_background.xml'), 'w', encoding='utf-8') as f:
    f.write('<?xml version="1.0" encoding="utf-8"?>\n<resources>\n')
    f.write('    <color name="ic_launcher_background">#%02X%02X%02X</color>\n' % brand)
    f.write('</resources>\n')

# 启动图：品牌绿底 + 居中 KQ
def splash(width, height, path):
    canvas = Image.new('RGB', (width, height), brand)
    logo_size = int(min(width, height) * 0.32)
    logo = fg.resize((logo_size, logo_size), Image.LANCZOS)
    canvas.paste(logo, ((width - logo_size) // 2, (height - logo_size) // 2), logo)
    canvas.save(path)

for p in [
    ('drawable', 480, 320),
    ('drawable-land-mdpi', 480, 320),
    ('drawable-land-hdpi', 800, 480),
    ('drawable-land-xhdpi', 1280, 720),
    ('drawable-land-xxhdpi', 1600, 960),
    ('drawable-land-xxxhdpi', 1920, 1280),
    ('drawable-port-mdpi', 320, 480),
    ('drawable-port-hdpi', 480, 800),
    ('drawable-port-xhdpi', 720, 1280),
    ('drawable-port-xxhdpi', 960, 1600),
    ('drawable-port-xxxhdpi', 1280, 1920),
]:
    folder, w, h = p
    splash(w, h, os.path.join(RES, folder, 'splash.png'))

print('icons + splash generated')

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';

const require = createRequire(import.meta.url);
const sharp = require(
  process.env.KAP_SHARP_PATH ||
    'C:/Users/Aa196/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/sharp',
);
const python =
  process.env.KAP_PYTHON_PATH ||
  'C:/Users/Aa196/.cache/codex-runtimes/codex-primary-runtime/dependencies/python/python.exe';
const directory = path.dirname(fileURLToPath(import.meta.url));
const source = await fs.readFile(path.join(directory, 'kaplugin-icon.svg'), 'utf8');
const sizes = [16, 24, 32, 48, 64, 128, 256];
await fs.mkdir(path.join(directory, 'sizes'), { recursive: true });
await sharp(Buffer.from(source), { density: 288 })
  .resize(512, 512)
  .png()
  .toFile(path.join(directory, 'kaplugin-icon.png'));
for (const size of sizes) {
  // Optical weight correction keeps the existing K legible in the small Windows
  // titlebar sizes; the geometry and colours remain the same brand artwork.
  const small = size <= 24 ? source.replace('stroke-width="0"', 'stroke-width="4"') : source;
  const rendered = await sharp(Buffer.from(small), { density: 288 })
    .resize(size * 4, size * 4)
    .png()
    .toBuffer();
  await sharp(rendered)
    .resize(size, size, { kernel: 'lanczos3' })
    .png()
    .toFile(path.join(directory, 'sizes', `icon-${size}.png`));
}
const code = String.raw`
from pathlib import Path
from PIL import Image, ImageDraw
import hashlib, json, struct, sys
root = Path(sys.argv[1])
sizes = [16,24,32,48,64,128,256]
frames = [Image.open(root/'sizes'/f'icon-{size}.png').convert('RGBA') for size in sizes]
target = root/'kaplugin-icon.ico'
frames[-1].save(target, format='ICO', sizes=[(s,s) for s in sizes], append_images=frames[:-1])
data = target.read_bytes()
reserved, kind, count = struct.unpack_from('<HHH', data, 0)
assert (reserved, kind, count) == (0,1,7)
entries=[]
for i in range(count):
    w,h,colors,pad,planes,bits,length,offset=struct.unpack_from('<BBBBHHII',data,6+i*16)
    w=w or 256; h=h or 256
    assert data[offset:offset+8] == b'\x89PNG\r\n\x1a\n'
    assert offset+length <= len(data)
    entries.append({'width':w,'height':h,'bits':bits,'bytes':length,'offset':offset})
icon=Image.open(target)
assert sorted(icon.ico.sizes()) == [(s,s) for s in sizes]
for size in sizes:
    image=icon.ico.getimage((size,size))
    assert image.mode == 'RGBA' and image.getbbox() and image.getpixel((0,0))[3] <= 1
sheet=Image.new('RGB',(1060,310),'#eeeeee'); draw=ImageDraw.Draw(sheet)
for i,(size,frame) in enumerate(zip(sizes,frames)):
    x=10+i*150
    draw.text((x+10,12),f'{size} x {size}',fill='#303030')
    draw.rectangle((x,40,x+139,166),fill='#f5f5f5')
    thumb=frame.copy(); thumb.thumbnail((112,112),Image.Resampling.LANCZOS)
    sheet.paste(thumb,(x+(140-thumb.width)//2,48+(110-thumb.height)//2),thumb)
    draw.rectangle((x,180,x+139,302),fill='#242424')
    enlarged=frame.resize((96,96),Image.Resampling.NEAREST if size<=32 else Image.Resampling.LANCZOS)
    sheet.paste(enlarged,(x+22,192),enlarged)
sheet.save(root/'icon-size-check.png')
report={'format':'ICO','sizes':sizes,'entries':entries,'pngPreview':[512,512],'sha256':hashlib.sha256(data).hexdigest(),'bytes':len(data),'encoder':'Pillow ICO (32-bit PNG frames)','svgRenderer':'sharp/libvips'}
(root/'icon-validation.json').write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8')
print(json.dumps(report,ensure_ascii=False))
`;
process.stdout.write(execFileSync(python, ['-c', code, directory], { encoding: 'utf8', windowsHide: true }));

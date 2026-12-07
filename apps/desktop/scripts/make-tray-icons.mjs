// 生成托盘 Template 图标：沿用当前猫耳头盔品牌图，按 macOS 菜单栏尺寸放大并居中。
// 运行：node scripts/make-tray-icons.mjs
// 纯黑 + alpha 形状，setTemplateImage(true) 后由系统自动反色。
import { deflateSync } from 'node:zlib';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const assets = join(fileURLToPath(new URL('../', import.meta.url)), 'assets');

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buffer) {
  let c = 0xffffffff;
  for (const byte of buffer) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}
/** pixels: Uint8Array RGBA；输出 8bit RGBA PNG。 */
function png(width, height, pixels) {
  const raw = Buffer.alloc(height * (1 + width * 4));
  for (let y = 0; y < height; y += 1) {
    raw[y * (1 + width * 4)] = 0; // 每行 filter: None
    pixels.subarray(y * width * 4, (y + 1) * width * 4).forEach((value, index) => { raw[y * (1 + width * 4) + 1 + index] = value; });
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// 中文名：母版透明度 —— 当前猫耳头盔托盘图的 32×32 alpha 通道，保留眉耳、面罩孔与双眼。
const masterAlpha = Buffer.from([
  'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
  'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
  'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
  'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAJ+AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABg/98AAAAAAAAAAAAA',
  'AAAAAAAAAAAAAAAAAAAAAAAAQP///yAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAADDv////cAAAAAAAAAAAAAAAAAAAIK9f',
  'EAAAAABAj7/v//////+wAAAAAAAAAAAAAAAAAAAg////r19f3/////////////8gAAAAAAAAAAAAAAAAAADQ////////////',
  '/9CQUECQ/+9AAAAAAAAAAAAAAAAAAJD////////wsGAgAAAAAABg//9AAAAAAAAAAAAAAAAAQP////CQQAAAAAAAABAAAADA',
  '//evAAAAAAAAAAAAAAAA//+gEAAAAAAAAABw/zAAAGD///9QAAAAAAAAAAAAAADv0AAAACAAAAAAAHD/gAAAIP///5AAAAAA',
  'AAAAAAAAUP+QAABA/3AAAAAAIP/PAAAA8P//zwAAAAAAAAAAAACg/5AAADD/wAAAAAAAwMAAAADA//+wAAAAAAAAAAAAALf/',
  'wAAAAOD/EAAAAAAAAAAAEP///yAAAAAAAAAAAABw////AAAAcOAQAAAAAAAAAACf///wAAAAAAAAAAAAAGD///9gAAAAAAAA',
  'AAAAABBf3////5AAAAAAAAAAAAAAEP///88AAAAAAAAAMH/P//////CAAAAAAAAAAAAAAAAAwP///68wACBfn+//////8KBg',
  'AAAAAAAAAAAAAAAAAAAww//////////////QgDAAAAAAAAAAAAAAAAAAAAAAAAAAsP//////8KBgEAAAAAAAAAAAAAAAAAAA',
  'AAAAAAAAAAAAYKCwgDAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
  'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
  'AAAAAAAAAAAAAAAAAAAAAA==',
].join(''), 'base64');
const sourceSize = 32; // 中文名：母版边长
const visibleScale = 1.3; // 中文名：可见图案放大倍数，使菜单栏内可见尺寸接近 17pt
const sourceBounds = (() => { // 中文名：母版可见边界，按非透明像素求外接矩形
  let left = sourceSize;
  let top = sourceSize;
  let right = 0;
  let bottom = 0;
  for (let y = 0; y < sourceSize; y += 1) {
    for (let x = 0; x < sourceSize; x += 1) {
      if (masterAlpha[y * sourceSize + x] === 0) continue;
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x + 1);
      bottom = Math.max(bottom, y + 1);
    }
  }
  return { left, top, width: right - left, height: bottom - top };
})();

// 中文名：双线性取样 —— 在母版 alpha 上按浮点坐标取抗锯齿透明度。
function sampleAlpha(x, y) {
  const x0 = Math.max(0, Math.min(sourceSize - 1, Math.floor(x)));
  const y0 = Math.max(0, Math.min(sourceSize - 1, Math.floor(y)));
  const x1 = Math.min(sourceSize - 1, x0 + 1);
  const y1 = Math.min(sourceSize - 1, y0 + 1);
  const fx = Math.max(0, Math.min(1, x - x0));
  const fy = Math.max(0, Math.min(1, y - y0));
  const a = masterAlpha[y0 * sourceSize + x0];
  const b = masterAlpha[y0 * sourceSize + x1];
  const c = masterAlpha[y1 * sourceSize + x0];
  const d = masterAlpha[y1 * sourceSize + x1];
  return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy;
}

// 中文名：目标透明度 —— 放大母版可见图案后居中放入目标画布。
function targetAlpha(size) {
  const width = Math.max(1, Math.round(sourceBounds.width * visibleScale));
  const height = Math.max(1, Math.round(sourceBounds.height * visibleScale));
  const offsetX = Math.floor((size - width) / 2);
  const offsetY = Math.floor((size - height) / 2);
  const pixels = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const insideX = x - offsetX + 0.5;
      const insideY = y - offsetY + 0.5;
      let alpha = 0;
      if (insideX >= 0 && insideX <= width && insideY >= 0 && insideY <= height) {
        const sx = sourceBounds.left + insideX / visibleScale - 0.5;
        const sy = sourceBounds.top + insideY / visibleScale - 0.5;
        alpha = Math.round(sampleAlpha(sx, sy));
      }
      const offset = (y * size + x) * 4;
      pixels[offset] = 0;
      pixels[offset + 1] = 0;
      pixels[offset + 2] = 0;
      pixels[offset + 3] = alpha;
    }
  }
  return pixels;
}

await mkdir(dirname(join(assets, 'trayTemplate.png')), { recursive: true });
await writeFile(join(assets, 'trayTemplate.png'), png(16, 16, targetAlpha(16)));
await writeFile(join(assets, 'trayTemplate@2x.png'), png(32, 32, targetAlpha(32)));
process.stdout.write('托盘图标已生成（猫耳头盔）：assets/trayTemplate.png 与 trayTemplate@2x.png\n');

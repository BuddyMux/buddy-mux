// 生成托盘 Template 图标：几何取自 Lucide「network」（ISC 许可），按 macOS 菜单栏尺寸重绘。
// 运行：node scripts/make-tray-icons.mjs
// 4x 超采样抗锯齿；纯黑 + alpha 形状，setTemplateImage(true) 后由系统自动反色。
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

const GRID = 24; // 中文名：图标逻辑网格边长，与 Lucide viewBox 一致

// 中文名：节点方块集合 —— 顶部路由入口与两个下游工具节点，对应 Lucide network 的三个 rect
const boxes = [
  { x: 9, y: 2, w: 6, h: 6, r: 1 },
  { x: 2, y: 16, w: 6, h: 6, r: 1 },
  { x: 16, y: 16, w: 6, h: 6, r: 1 },
];

// 中文名：圆弧采样点 —— 把 SVG 的 a1 1 圆角离散成折线，统一按距离场描边
function arcPoints(cx, cy, r, a0, a1, steps = 8) {
  const pts = [];
  for (let i = 0; i <= steps; i += 1) {
    const a = a0 + (a1 - a0) * (i / steps);
    pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  return pts;
}

// 中文名：汇聚连线 —— 底部两节点上行支线 + 顶部入口下行线，取自 Lucide network 的 path d
const strokes = [
  [
    [5, 16], [5, 13],
    ...arcPoints(6, 13, 1, Math.PI, 1.5 * Math.PI).slice(1),
    [18, 12],
    ...arcPoints(18, 13, 1, 1.5 * Math.PI, 2 * Math.PI).slice(1),
    [19, 16],
  ],
  [[12, 12], [12, 8]],
];

const STROKE_HALF = 1.1; // 中文名：描边半宽 —— Lucide 默认 stroke-width 2，取 2.2 全宽适配菜单栏

// 中文名：圆角矩形有向距离 —— 负值在内、正值在外，用于矩形边框描边
function sdRoundRect(px, py, box) {
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  const qx = Math.abs(px - cx) - (box.w / 2 - box.r);
  const qy = Math.abs(py - cy) - (box.h / 2 - box.r);
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - box.r;
}

// 中文名：线段有向距离 —— 点到线段的最短距离，用于连线描边
function sdSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

// 中文名：采样点覆盖判定 —— 判断逻辑网格上一点是否落在任一描边内
function inInk(ix, iy) {
  for (const box of boxes) if (Math.abs(sdRoundRect(ix, iy, box)) <= STROKE_HALF) return true;
  for (const line of strokes) {
    for (let i = 1; i < line.length; i += 1) {
      const [ax, ay] = line[i - 1];
      const [bx, by] = line[i];
      if (sdSegment(ix, iy, ax, ay, bx, by) <= STROKE_HALF) return true;
    }
  }
  return false;
}

// 中文名：抗锯齿栅格化 —— 4x4 超采样求每个像素的覆盖比例，写入 alpha
function rasterize(size) {
  const SUB = 4;
  const pixels = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      let covered = 0;
      for (let sy = 0; sy < SUB; sy += 1) {
        for (let sx = 0; sx < SUB; sx += 1) {
          const ix = ((x + (sx + 0.5) / SUB) / size) * GRID;
          const iy = ((y + (sy + 0.5) / SUB) / size) * GRID;
          if (inInk(ix, iy)) covered += 1;
        }
      }
      const offset = (y * size + x) * 4;
      pixels[offset] = 0;
      pixels[offset + 1] = 0;
      pixels[offset + 2] = 0;
      pixels[offset + 3] = Math.round((covered / (SUB * SUB)) * 255);
    }
  }
  return pixels;
}

await mkdir(dirname(join(assets, 'trayTemplate.png')), { recursive: true });
await writeFile(join(assets, 'trayTemplate.png'), png(16, 16, rasterize(16)));
await writeFile(join(assets, 'trayTemplate@2x.png'), png(32, 32, rasterize(32)));
process.stdout.write('托盘图标已生成（Lucide network）：assets/trayTemplate.png 与 trayTemplate@2x.png\n');

// =========================================================================
// Procedural Textures, Materials & Editable Color Palette
// =========================================================================
import * as THREE from 'three';

export const TILE_SIZE_M = 0.60;

/**
 * Deterministic PRNG (Mulberry32) so procedural textures are reproducible.
 */
function createSeededRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Safely creates a 2D canvas in the browser; returns null in headless Node tests.
 */
function createSafeCanvas(
  w: number,
  h: number
): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D | null } | null {
  if (typeof document === 'undefined') {
    return null;
  }
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  return { canvas, ctx: canvas.getContext('2d') };
}

function makeCanvasTexture(
  canvas: HTMLCanvasElement,
  colorSpace: THREE.ColorSpace,
  repeatX = 1,
  repeatY = 1
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = colorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  return tex;
}

/**
 * Strips undefined map/bumpMap/roughnessMap keys before constructing a
 * Three.js material to prevent console warnings in headless/Node tests.
 */
function withDefinedMaps<T extends Record<string, unknown>>(params: T): T {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined) {
      out[k] = v;
    }
  }
  return out as T;
}

function createPlasterBumpTexture(): THREE.CanvasTexture | undefined {
  const created = createSafeCanvas(256, 256);
  if (!created) return undefined;
  const { canvas, ctx } = created;
  if (ctx) {
    const rng = createSeededRng(1013);
    ctx.fillStyle = '#808080';
    ctx.fillRect(0, 0, 256, 256);
    // Multi-scale plaster grain: fine sand + subtle trowel aggregates
    for (let i = 0; i < 3200; i++) {
      const v = Math.floor(108 + rng() * 40);
      ctx.fillStyle = `rgb(${v},${v},${v})`;
      const s = rng() > 0.85 ? 4 : rng() > 0.55 ? 2 : 1;
      ctx.fillRect(Math.floor(rng() * 256), Math.floor(rng() * 256), s, s);
    }
    for (let i = 0; i < 120; i++) {
      const v = Math.floor(118 + rng() * 22);
      ctx.fillStyle = `rgba(${v},${v},${v},0.35)`;
      ctx.fillRect(Math.floor(rng() * 256), Math.floor(rng() * 256), 10 + Math.floor(rng() * 14), 3);
    }
  }
  return makeCanvasTexture(canvas, THREE.NoColorSpace, 4, 4);
}

function createTileBumpTexture(): THREE.CanvasTexture | undefined {
  const created = createSafeCanvas(256, 256);
  if (!created) return undefined;
  const { canvas, ctx } = created;
  if (ctx) {
    const rng = createSeededRng(2027);
    ctx.fillStyle = '#e0e0e0';
    ctx.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 720; i++) {
      const v = Math.floor(212 + rng() * 28);
      ctx.fillStyle = `rgb(${v},${v},${v})`;
      ctx.fillRect(Math.floor(rng() * 256), Math.floor(rng() * 256), 5, 5);
    }
    // Crisp chamfered grout lines
    ctx.strokeStyle = '#9c9c9c';
    ctx.lineWidth = 8;
    ctx.strokeRect(0, 0, 256, 256);
    ctx.strokeStyle = '#2d2d2d';
    ctx.lineWidth = 4;
    ctx.strokeRect(0, 0, 256, 256);
  }
  return makeCanvasTexture(canvas, THREE.NoColorSpace, 1, 1);
}

function createPoolWaterBumpTexture(): THREE.CanvasTexture | undefined {
  const created = createSafeCanvas(256, 256);
  if (!created) return undefined;
  const { canvas, ctx } = created;
  if (ctx) {
    const img = ctx.createImageData(256, 256);
    const data = img.data;
    const twoPi = Math.PI * 2;
    for (let y = 0; y < 256; y++) {
      const ny = (y / 256) * twoPi;
      for (let x = 0; x < 256; x++) {
        const nx = (x / 256) * twoPi;
        // Tileable layered sine ripples
        const wave =
          Math.sin(nx * 2 + ny) * 0.42 +
          Math.sin(nx - ny * 3) * 0.30 +
          Math.cos(nx * 4 + ny * 2) * 0.18 +
          Math.sin(ny * 5 - nx * 2) * 0.10;
        const v = Math.max(0, Math.min(255, Math.round(128 + wave * 90)));
        const idx = (y * 256 + x) * 4;
        data[idx] = v;
        data[idx + 1] = v;
        data[idx + 2] = v;
        data[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  }
  return makeCanvasTexture(canvas, THREE.NoColorSpace, 3, 2);
}

function createTileRoughnessTexture(): THREE.CanvasTexture | undefined {
  const created = createSafeCanvas(256, 256);
  if (!created) return undefined;
  const { canvas, ctx } = created;
  if (ctx) {
    const rng = createSeededRng(3031);
    ctx.fillStyle = '#8a8a8a';
    ctx.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 400; i++) {
      const v = Math.floor(124 + rng() * 34);
      ctx.fillStyle = `rgb(${v},${v},${v})`;
      ctx.fillRect(Math.floor(rng() * 256), Math.floor(rng() * 256), 8, 8);
    }
    ctx.strokeStyle = '#e8e8e8';
    ctx.lineWidth = 4;
    ctx.strokeRect(0, 0, 256, 256);
  }
  return makeCanvasTexture(canvas, THREE.NoColorSpace, 1, 1);
}

function createWoodPlankBumpTexture(rows: number, repeatX: number, repeatY: number): THREE.CanvasTexture | undefined {
  const created = createSafeCanvas(256, 256);
  if (!created) return undefined;
  const { canvas, ctx } = created;
  if (ctx) {
    const rng = createSeededRng(4049 + rows);
    ctx.fillStyle = '#c8c8c8';
    ctx.fillRect(0, 0, 256, 256);
    const rh = 256 / rows;
    for (let r = 0; r < rows; r++) {
      for (let g = 0; g < 18; g++) {
        const v = Math.floor(180 + rng() * 35);
        ctx.fillStyle = `rgb(${v},${v},${v})`;
        ctx.fillRect(0, r * rh + rng() * rh, 256, 1.5);
      }
      ctx.fillStyle = '#303030';
      ctx.fillRect(0, r * rh, 256, 2);
      const jx = Math.floor(((r * 97) % 200) + 28);
      ctx.fillRect(jx, r * rh, 2, rh);
    }
  }
  return makeCanvasTexture(canvas, THREE.NoColorSpace, repeatX, repeatY);
}

function createLawnBumpTexture(): THREE.CanvasTexture | undefined {
  const created = createSafeCanvas(256, 256);
  if (!created) return undefined;
  const { canvas, ctx } = created;
  if (ctx) {
    const rng = createSeededRng(5051);
    ctx.fillStyle = '#808080';
    ctx.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 1800; i++) {
      const v = Math.floor(90 + rng() * 90);
      ctx.fillStyle = `rgb(${v},${v},${v})`;
      ctx.fillRect(Math.floor(rng() * 256), Math.floor(rng() * 256), 2, 4);
    }
  }
  return makeCanvasTexture(canvas, THREE.NoColorSpace, 8, 6);
}

/**
 * Computes world-scale BoxGeometry UVs so each tile spans exactly tileSize meters
 * on every face without cloning textures (works for unilateral resizing).
 */
export function applyBoxTileUVs(
  geom: THREE.BoxGeometry,
  w: number,
  h: number,
  d: number,
  tileSize = TILE_SIZE_M
): void {
  const pos = geom.attributes.position;
  const norm = geom.attributes.normal;
  const uv = geom.attributes.uv;
  if (!pos || !norm || !uv) return;
  for (let i = 0; i < pos.count; i++) {
    const nx = Math.abs(norm.getX(i));
    const ny = Math.abs(norm.getY(i));
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    if (ny > 0.5) {
      uv.setXY(i, (x + w / 2) / tileSize, (z + d / 2) / tileSize);
    } else if (nx > 0.5) {
      uv.setXY(i, (z + d / 2) / tileSize, (y + h / 2) / tileSize);
    } else {
      uv.setXY(i, (x + w / 2) / tileSize, (y + h / 2) / tileSize);
    }
  }
  uv.needsUpdate = true;
}

function createTileTexture(): THREE.CanvasTexture | undefined {
  const created = createSafeCanvas(256, 256);
  if (!created) return undefined;
  const { canvas: c, ctx } = created;
  if (ctx) {
    const rng = createSeededRng(6113);
    // Matte warm taupe-grey 60x60 porcelain tile with subtle mineral grain and crisp grout
    ctx.fillStyle = '#706f6b';
    ctx.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 620; i++) {
      const x = Math.floor(rng() * 256);
      const y = Math.floor(rng() * 256);
      const s = 3 + Math.floor(rng() * 7);
      ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.025)' : 'rgba(0,0,0,0.028)';
      ctx.fillRect(x, y, s, s);
    }
    // Crisp recessed grout line + soft highlight bevel
    ctx.strokeStyle = 'rgba(255,255,255,0.06)';
    ctx.lineWidth = 7;
    ctx.strokeRect(0, 0, 256, 256);
    ctx.strokeStyle = '#484744';
    ctx.lineWidth = 4;
    ctx.strokeRect(0, 0, 256, 256);
  }
  // Strictly 1 tile = 1 UV unit; real-world 0.60 m scaling is applied via mesh UVs
  return makeCanvasTexture(c, THREE.SRGBColorSpace, 1, 1);
}

function createDeckTexture(): THREE.CanvasTexture | undefined {
  const created = createSafeCanvas(512, 512);
  if (!created) return undefined;
  const { canvas: c, ctx } = created;
  if (ctx) {
    const rng = createSeededRng(6221);
    ctx.fillStyle = '#9c7b5c';
    ctx.fillRect(0, 0, 512, 512);
    const planks = 12;
    const ph = 512 / planks;
    for (let i = 0; i < planks; i++) {
      const shade = ((i % 3) - 1) * 8;
      ctx.fillStyle = `rgb(${156 + shade}, ${123 + shade}, ${92 + shade})`;
      ctx.fillRect(0, i * ph + 2, 512, ph - 3);
      // Fine wood grain fibers
      for (let g = 0; g < 10; g++) {
        ctx.fillStyle = g % 2 === 0 ? 'rgba(62,42,24,0.09)' : 'rgba(225,195,160,0.07)';
        ctx.fillRect(0, i * ph + 3 + rng() * (ph - 6), 512, 1.5);
      }
      ctx.fillStyle = '#53402f';
      ctx.fillRect(0, i * ph, 512, 2);
    }
  }
  return makeCanvasTexture(c, THREE.SRGBColorSpace, 3, 2.5);
}

function createLawnTexture(): THREE.CanvasTexture | undefined {
  const created = createSafeCanvas(256, 256);
  if (!created) return undefined;
  const { canvas: c, ctx } = created;
  if (ctx) {
    const rng = createSeededRng(7331);
    ctx.fillStyle = '#5d8c46';
    ctx.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 1200; i++) {
      ctx.fillStyle = i % 2 ? 'rgba(130, 185, 85, 0.16)' : 'rgba(60, 100, 40, 0.14)';
      ctx.fillRect(rng() * 256, rng() * 256, 4, 4);
    }
  }
  return makeCanvasTexture(c, THREE.SRGBColorSpace, 8, 6);
}

function createAwningTexture(): THREE.CanvasTexture | undefined {
  const created = createSafeCanvas(256, 64);
  if (!created) return undefined;
  const { canvas: c, ctx } = created;
  if (ctx) {
    for (let i = 0; i < 16; i++) {
      ctx.fillStyle = i % 2 === 0 ? '#e5d4b7' : '#faf7f0';
      ctx.fillRect(i * 16, 0, 16, 64);
    }
  }
  return makeCanvasTexture(c, THREE.SRGBColorSpace, 1, 1);
}

function createParquetTexture(): THREE.CanvasTexture | undefined {
  const created = createSafeCanvas(512, 512);
  if (!created) return undefined;
  const { canvas: c, ctx } = created;
  if (ctx) {
    const rng = createSeededRng(6337);
    ctx.fillStyle = '#9e744c';
    ctx.fillRect(0, 0, 512, 512);
    const rows = 8;
    const rh = 512 / rows;
    for (let r = 0; r < rows; r++) {
      const shade = (((r * 3) % 5) - 2) * 6;
      ctx.fillStyle = `rgb(${158 + shade}, ${116 + shade}, ${76 + shade})`;
      ctx.fillRect(0, r * rh + 1, 512, rh - 2);
      // Fine subtle oak grain lines
      for (let g = 0; g < 16; g++) {
        ctx.fillStyle = g % 2 === 0 ? 'rgba(92,58,30,0.08)' : 'rgba(232,196,154,0.06)';
        ctx.fillRect(0, r * rh + 2 + rng() * (rh - 4), 512, 1.5);
      }
      const jx = ((r * 173) % 380) + 60;
      ctx.fillStyle = '#6c4b2f';
      ctx.fillRect(jx, r * rh, 2, rh);
      ctx.fillRect(0, r * rh, 512, 1.5);
    }
  }
  return makeCanvasTexture(c, THREE.SRGBColorSpace, 3, 3);
}

function createGeoTileBlueTexture(): THREE.CanvasTexture | undefined {
  const created = createSafeCanvas(256, 256);
  if (!created) return undefined;
  const { canvas: c, ctx } = created;
  if (ctx) {
    ctx.fillStyle = '#e6e2da';
    ctx.fillRect(0, 0, 256, 256);
    const s = 64;
    for (let y = 0; y < 256; y += s) {
      for (let x = 0; x < 256; x += s) {
        ctx.fillStyle = '#2c5870';
        ctx.beginPath();
        ctx.moveTo(x + s / 2, y);
        ctx.lineTo(x + s, y + s / 2);
        ctx.lineTo(x + s / 2, y + s);
        ctx.lineTo(x, y + s / 2);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#23282e';
        ctx.beginPath();
        ctx.moveTo(x + s / 2, y + 10);
        ctx.lineTo(x + s - 10, y + s / 2);
        ctx.lineTo(x + s / 2, y + s - 10);
        ctx.lineTo(x + 10, y + s / 2);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#b9b4a8';
        ctx.beginPath();
        ctx.moveTo(x + s / 2, y + 20);
        ctx.lineTo(x + s - 20, y + s / 2);
        ctx.lineTo(x + s / 2, y + s - 20);
        ctx.lineTo(x + 20, y + s / 2);
        ctx.closePath();
        ctx.fill();
      }
    }
  }
  return makeCanvasTexture(c, THREE.SRGBColorSpace, 1.5, 1.5);
}

function createGeoTileGrayTexture(): THREE.CanvasTexture | undefined {
  const created = createSafeCanvas(256, 256);
  if (!created) return undefined;
  const { canvas: c, ctx } = created;
  if (ctx) {
    const cols = ['#2b2f35', '#6e7378', '#b5b8bc', '#e2e0db', '#4a5058'];
    const s = 64;
    for (let y = 0; y < 256; y += s) {
      for (let x = 0; x < 256; x += s) {
        const idx = (x / s + (y / s) * 2) % cols.length;
        ctx.fillStyle = cols[idx];
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + s, y);
        ctx.lineTo(x, y + s);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = cols[(idx + 2) % cols.length];
        ctx.beginPath();
        ctx.moveTo(x + s, y);
        ctx.lineTo(x + s, y + s);
        ctx.lineTo(x, y + s);
        ctx.closePath();
        ctx.fill();
      }
    }
  }
  return makeCanvasTexture(c, THREE.SRGBColorSpace, 1.5, 1.5);
}

function createBathCurtainTexture(): THREE.CanvasTexture | undefined {
  const created = createSafeCanvas(256, 256);
  if (!created) return undefined;
  const { canvas: c, ctx } = created;
  if (ctx) {
    ctx.fillStyle = '#e8ebe6';
    ctx.fillRect(0, 0, 256, 256);
    const s = 64;
    ctx.strokeStyle = '#5f8b86';
    ctx.lineWidth = 3;
    for (let y = 0; y < 256; y += s) {
      for (let x = 0; x < 256; x += s) {
        ctx.beginPath();
        ctx.arc(x + s / 2, y + s, s / 2, Math.PI, 0);
        ctx.stroke();
        for (let a = 0.2; a < Math.PI; a += 0.35) {
          ctx.beginPath();
          ctx.moveTo(x + s / 2, y + s);
          ctx.lineTo(x + s / 2 + (Math.cos(a) * s) / 2, y + s - (Math.sin(a) * s) / 2);
          ctx.stroke();
        }
      }
    }
  }
  return makeCanvasTexture(c, THREE.SRGBColorSpace, 1.2, 2.0);
}

function createSunburstTexture(): THREE.CanvasTexture | undefined {
  const created = createSafeCanvas(256, 256);
  if (!created) return undefined;
  const { canvas: c, ctx } = created;
  if (ctx) {
    ctx.fillStyle = '#1d100a';
    ctx.fillRect(0, 0, 256, 256);
    if (typeof ctx.createRadialGradient === 'function') {
      const grad = ctx.createRadialGradient(128, 148, 16, 128, 138, 130);
      grad.addColorStop(0.0, '#d9711e');
      grad.addColorStop(0.42, '#a84312');
      grad.addColorStop(0.72, '#5c210c');
      grad.addColorStop(0.92, '#221109');
      grad.addColorStop(1.0, '#170c07');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 256, 256);
    } else {
      ctx.fillStyle = '#a84312';
      ctx.beginPath();
      ctx.arc(128, 148, 96, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#d9711e';
      ctx.beginPath();
      ctx.arc(128, 148, 52, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createGuitarDarkGreenTexture(): THREE.CanvasTexture | undefined {
  const created = createSafeCanvas(256, 256);
  if (!created) return undefined;
  const { canvas: c, ctx } = created;
  if (ctx) {
    ctx.fillStyle = '#202924';
    ctx.fillRect(0, 0, 256, 256);
    if (typeof ctx.createRadialGradient === 'function') {
      const grad = ctx.createRadialGradient(128, 152, 18, 128, 142, 132);
      grad.addColorStop(0.0, '#5a6b5f');
      grad.addColorStop(0.45, '#3b4a40');
      grad.addColorStop(0.78, '#232d27');
      grad.addColorStop(1.0, '#141a16');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 256, 256);
    } else {
      ctx.fillStyle = '#3b4a40';
      ctx.beginPath();
      ctx.arc(128, 148, 92, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#5a6b5f';
      ctx.beginPath();
      ctx.arc(128, 148, 48, 0, Math.PI * 2);
      ctx.fill();
    }
    for (let i = 0; i < 16; i++) {
      ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.045)' : 'rgba(0,0,0,0.07)';
      ctx.fillRect(0, i * 16, 256, 6);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createWorldMapTexture(): THREE.CanvasTexture | undefined {
  const created = createSafeCanvas(512, 320);
  if (!created) return undefined;
  const { canvas: c, ctx } = created;
  if (ctx) {
    // Ocean background
    ctx.fillStyle = '#6fb6e6';
    ctx.fillRect(0, 0, 512, 320);

    // Subtle graticule grid
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
    ctx.lineWidth = 1;
    for (let x = 32; x < 512; x += 48) {
      ctx.beginPath();
      ctx.moveTo(x, 12);
      ctx.lineTo(x, 268);
      ctx.stroke();
    }
    for (let y = 40; y < 268; y += 38) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(512, y);
      ctx.stroke();
    }

    const drawPoly = (pts: ReadonlyArray<readonly [number, number]>, fill: string): void => {
      if (pts.length === 0) return;
      ctx.fillStyle = fill;
      ctx.strokeStyle = 'rgba(42, 66, 86, 0.35)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i++) {
        ctx.lineTo(pts[i][0], pts[i][1]);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    };

    // North America
    drawPoly(
      [[28, 52], [95, 36], [148, 58], [156, 88], [128, 122], [116, 148], [98, 142], [74, 118], [58, 92]],
      '#8fb89e'
    );
    // Canada / Northern highlight
    drawPoly([[56, 44], [134, 42], [142, 72], [72, 76]], '#9ec4aa');
    // Greenland
    drawPoly([[156, 26], [198, 22], [206, 52], [176, 62], [158, 46]], '#cfe2c8');
    // South America
    drawPoly(
      [[118, 150], [154, 162], [172, 192], [154, 232], [138, 256], [126, 240], [122, 196]],
      '#c8cf82'
    );
    drawPoly([[128, 168], [164, 184], [156, 214], [126, 198]], '#b6c26e');
    // Europe
    drawPoly(
      [[228, 56], [272, 46], [286, 78], [268, 98], [234, 102], [220, 86]],
      '#e6d0a4'
    );
    // Russia / Northern Eurasia (distinct pink block matching photo)
    drawPoly(
      [[274, 40], [386, 36], [462, 52], [448, 86], [372, 96], [292, 92], [276, 72]],
      '#df9eb0'
    );
    // Africa
    drawPoly(
      [[224, 108], [278, 106], [306, 134], [298, 174], [280, 222], [254, 220], [238, 174], [214, 142]],
      '#d8bd8c'
    );
    // Madagascar
    drawPoly([[308, 188], [316, 188], [312, 212], [304, 206]], '#d0a874');
    // Middle East / Central Asia
    drawPoly([[286, 94], [352, 94], [362, 128], [312, 136], [286, 118]], '#e4cb90');
    // India & South-East Asia
    drawPoly([[340, 124], [398, 118], [412, 154], [386, 172], [358, 166], [344, 144]], '#e2a38a');
    // East Asia / China
    drawPoly([[358, 92], [428, 92], [434, 134], [390, 142], [358, 124]], '#d6c57a');
    // Indonesia / Oceania islands
    drawPoly([[392, 178], [438, 176], [444, 190], [398, 192]], '#92b886');
    // Australia
    drawPoly(
      [[404, 202], [456, 198], [472, 224], [454, 246], [412, 240], [398, 222]],
      '#d69c78'
    );
    // New Zealand
    drawPoly([[482, 238], [492, 236], [486, 256], [478, 252]], '#9ec4aa');
    // Antarctica strip
    ctx.fillStyle = '#f1f5f9';
    ctx.fillRect(0, 260, 512, 10);

    // Subtle ocean label
    if (typeof ctx.fillText === 'function') {
      ctx.fillStyle = '#1b476e';
      ctx.font = 'bold 16px sans-serif';
      ctx.fillText('LE MONDE', 38, 226);
    }

    // Top & bottom navy borders
    ctx.fillStyle = '#1f5c99';
    ctx.fillRect(0, 0, 512, 11);
    ctx.fillRect(0, 268, 512, 6);

    // Bottom white strip with 3 rows of miniature flags
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(0, 274, 512, 46);
    const flagColors = [
      '#1e40af', '#dc2626', '#16a34a', '#eab308', '#0284c7',
      '#0f172a', '#f97316', '#7c3aed', '#0d9488', '#be123c',
    ];
    for (let row = 0; row < 3; row++) {
      for (let col = 0; col < 24; col++) {
        const fx = 10 + col * 20.5;
        const fy = 278 + row * 13;
        const c1 = flagColors[(row * 7 + col * 3) % flagColors.length];
        const c2 = flagColors[(row * 5 + col * 4 + 2) % flagColors.length];
        ctx.fillStyle = c1;
        ctx.fillRect(fx, fy, 16, 10);
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(fx + 5, fy, 6, 10);
        ctx.fillStyle = c2;
        ctx.fillRect(fx + 11, fy, 5, 10);
        ctx.strokeStyle = 'rgba(15, 23, 42, 0.25)';
        ctx.lineWidth = 0.6;
        ctx.strokeRect(fx, fy, 16, 10);
      }
    }
    ctx.fillStyle = '#1f5c99';
    ctx.fillRect(0, 315, 512, 5);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createWorktopSlateTexture(): THREE.CanvasTexture | undefined {
  const created = createSafeCanvas(256, 256);
  if (!created) return undefined;
  const { canvas: c, ctx } = created;
  if (ctx) {
    // Medium slate-gray stone worktop matching the kitchen photo
    ctx.fillStyle = '#555c65';
    ctx.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 420; i++) {
      const x = (i * 67) % 256;
      const y = (i * 139) % 256;
      const size = 4 + (i % 5) * 3;
      ctx.fillStyle = i % 3 === 0 ? 'rgba(215, 224, 234, 0.055)' : 'rgba(25, 30, 36, 0.055)';
      ctx.fillRect(x, y, size, size);
    }
    // Subtle lighter mineral veins
    ctx.strokeStyle = 'rgba(210, 218, 228, 0.14)';
    ctx.lineWidth = 2;
    for (let v = 0; v < 5; v++) {
      const sy = 26 + v * 48;
      ctx.beginPath();
      ctx.moveTo(0, sy);
      ctx.lineTo(82, sy + (v % 2 === 0 ? 12 : -10));
      ctx.lineTo(176, sy + (v % 2 === 0 ? -8 : 14));
      ctx.lineTo(256, sy + 4);
      ctx.stroke();
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 2);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createMirrorTexture(): THREE.CanvasTexture | undefined {
  const created = createSafeCanvas(256, 256);
  if (!created) return undefined;
  const { canvas: c, ctx } = created;
  if (ctx) {
    // Bright silvery reflective mirror base (no gradient required for test fakeCtx)
    ctx.fillStyle = '#e2e8ee';
    ctx.fillRect(0, 0, 256, 256);

    const drawBand = (pts: ReadonlyArray<readonly [number, number]>, fill: string): void => {
      ctx.fillStyle = fill;
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i++) {
        ctx.lineTo(pts[i][0], pts[i][1]);
      }
      ctx.closePath();
      ctx.fill();
    };

    drawBand([[0, 0], [92, 0], [0, 128]], '#f4f8fc');
    drawBand([[112, 0], [164, 0], [0, 212], [0, 152]], '#cfd8e2');
    drawBand([[182, 0], [236, 0], [42, 256], [0, 256]], '#eef3f8');
    drawBand([[256, 38], [256, 118], [134, 256], [76, 256]], '#d5dde6');
    drawBand([[256, 158], [256, 224], [218, 256], [174, 256]], '#f4f8fc');
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const plasterBumpMap = createPlasterBumpTexture();
const tileBumpMap = createTileBumpTexture();
const tileRoughnessMap = createTileRoughnessTexture();
const parquetBumpMap = createWoodPlankBumpTexture(8, 3, 3);
const deckBumpMap = createWoodPlankBumpTexture(12, 3, 2.5);
const lawnBumpMap = createLawnBumpTexture();
const poolWaterBumpMap = createPoolWaterBumpTexture();
let poolAnimTime = 0;

export const MAT = {
  wallInt: new THREE.MeshStandardMaterial(withDefinedMaps({
    color: 0xf3efe6,
    roughness: 0.86,
    bumpMap: plasterBumpMap,
    bumpScale: 0.004,
  })),
  wallExt: new THREE.MeshStandardMaterial(withDefinedMaps({
    color: 0xe6cfb5,
    roughness: 0.90,
    bumpMap: plasterBumpMap,
    bumpScale: 0.014,
  })),
  wallRear: new THREE.MeshStandardMaterial(withDefinedMaps({
    color: 0xe9e4da,
    roughness: 0.90,
    bumpMap: plasterBumpMap,
    bumpScale: 0.010,
  })),
  ceiling: new THREE.MeshStandardMaterial({ color: 0xfaf8f5, roughness: 0.92, side: THREE.DoubleSide }),
  floorTile: new THREE.MeshStandardMaterial(withDefinedMaps({
    map: createTileTexture(),
    bumpMap: tileBumpMap,
    bumpScale: 0.010,
    roughnessMap: tileRoughnessMap,
    roughness: 0.65,
    metalness: 0.05,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  })),
  floorParquet: new THREE.MeshStandardMaterial(withDefinedMaps({
    map: createParquetTexture(),
    bumpMap: parquetBumpMap,
    bumpScale: 0.009,
    roughness: 0.66,
    metalness: 0.03,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  })),
  floorRear: new THREE.MeshStandardMaterial({
    color: 0xd5d2cb,
    roughness: 0.8,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  }),
  floorGarage: new THREE.MeshStandardMaterial({
    color: 0xb8bcc2,
    roughness: 0.9,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  }),
  wcGeoBlue: new THREE.MeshStandardMaterial(withDefinedMaps({ map: createGeoTileBlueTexture(), roughness: 0.55 })),
  wcGeoGray: new THREE.MeshStandardMaterial(withDefinedMaps({ map: createGeoTileGrayTexture(), roughness: 0.55 })),
  wallPink: new THREE.MeshStandardMaterial({ color: 0xc83b84, roughness: 0.85 }),
  wallBlue: new THREE.MeshStandardMaterial({ color: 0x3f82ad, roughness: 0.85 }),
  curtainBath: new THREE.MeshStandardMaterial(withDefinedMaps({ map: createBathCurtainTexture(), roughness: 0.88, side: THREE.DoubleSide })),
  pineTree: new THREE.MeshStandardMaterial({ color: 0x1e5631, roughness: 0.9 }),
  ornamentRed: new THREE.MeshStandardMaterial({ color: 0xd62828, roughness: 0.25, metalness: 0.4 }),
  ornamentGold: new THREE.MeshStandardMaterial({ color: 0xf4c430, roughness: 0.25, metalness: 0.55 }),
  fabricLightGray: new THREE.MeshStandardMaterial({ color: 0xb8bcc4, roughness: 0.9 }),
  wardrobeGlossGray: new THREE.MeshStandardMaterial({ color: 0x8d959e, roughness: 0.25, metalness: 0.15 }),
  mirror: new THREE.MeshStandardMaterial(withDefinedMaps({
    map: createMirrorTexture(),
    color: 0xf4f7fa,
    roughness: 0.10,
    metalness: 0.38,
    emissive: 0x3b434c,
    emissiveIntensity: 0.25,
  })),
  worktopSlate: new THREE.MeshStandardMaterial(withDefinedMaps({
    map: createWorktopSlateTexture(),
    roughness: 0.48,
    metalness: 0.06,
  })),
  pinWood: new THREE.MeshStandardMaterial({ color: 0xd4a56a, roughness: 0.7 }),
  deckWood: new THREE.MeshStandardMaterial(withDefinedMaps({
    map: createDeckTexture(),
    bumpMap: deckBumpMap,
    bumpScale: 0.014,
    roughness: 0.76,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  })),
  lawn: new THREE.MeshStandardMaterial(withDefinedMaps({
    map: createLawnTexture(),
    bumpMap: lawnBumpMap,
    bumpScale: 0.018,
    roughness: 0.95,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  })),
  gravel: new THREE.MeshStandardMaterial({
    color: 0xd4cec2,
    roughness: 0.95,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  }),
  poolCoping: new THREE.MeshStandardMaterial({ color: 0xe6dfd3, roughness: 0.72 }),
  poolLiner: new THREE.MeshStandardMaterial({ color: 0x7ec8e3, roughness: 0.45 }),
  poolWater: new THREE.MeshPhysicalMaterial(withDefinedMaps({
    color: 0x22c3d6,
    transparent: true,
    opacity: 0.58,
    roughness: 0.10,
    metalness: 0.06,
    bumpMap: poolWaterBumpMap,
    bumpScale: 0.024,
  })),
  concreteBlock: new THREE.MeshStandardMaterial({ color: 0x9ea3a8, roughness: 0.92 }),
  terracotta: new THREE.MeshStandardMaterial({ color: 0xb85c3c, roughness: 0.75 }),
  burgundy: new THREE.MeshStandardMaterial({ color: 0x6e2430, roughness: 0.55 }),
  binYellow: new THREE.MeshStandardMaterial({ color: 0xe0b422, roughness: 0.55 }),
  whiteFrame: new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.35 }),
  ceramicWhite: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.18, metalness: 0.05 }),
  marbleLight: new THREE.MeshStandardMaterial({ color: 0xeae7e1, roughness: 0.28, metalness: 0.08 }),
  shutterWood: new THREE.MeshStandardMaterial({ color: 0x9a562d, roughness: 0.75 }),
  glass: new THREE.MeshPhysicalMaterial({ color: 0xdcf2ff, transparent: true, opacity: 0.34, roughness: 0.08, metalness: 0.1 }),
  tintedGlass: new THREE.MeshPhysicalMaterial({ color: 0x161c22, transparent: true, opacity: 0.90, roughness: 0.12, metalness: 0.25 }),
  carSlate: new THREE.MeshStandardMaterial({ color: 0x5c636b, roughness: 0.28, metalness: 0.45 }),
  guitarSunburst: new THREE.MeshStandardMaterial(withDefinedMaps({ map: createSunburstTexture(), roughness: 0.34, metalness: 0.06 })),
  guitarDarkGreen: new THREE.MeshStandardMaterial(withDefinedMaps({ map: createGuitarDarkGreenTexture(), roughness: 0.30, metalness: 0.08 })),
  blackMetal: new THREE.MeshStandardMaterial({ color: 0x1f1f22, roughness: 0.45, metalness: 0.6 }),
  charcoal: new THREE.MeshStandardMaterial({ color: 0x25272a, roughness: 0.5 }),
  lightOak: new THREE.MeshStandardMaterial({ color: 0xc49a6c, roughness: 0.65 }),
  mediumOak: new THREE.MeshStandardMaterial({ color: 0x9c6b3e, roughness: 0.62 }),
  woodWarm: new THREE.MeshStandardMaterial({ color: 0xb07d4f, roughness: 0.68 }),
  darkWood: new THREE.MeshStandardMaterial({ color: 0x5c3c24, roughness: 0.7 }),
  sofaGray: new THREE.MeshStandardMaterial({ color: 0x8a8f99, roughness: 0.88 }),
  fabricBeige: new THREE.MeshStandardMaterial({ color: 0xd8cbb8, roughness: 0.92 }),
  fabricBlue: new THREE.MeshStandardMaterial({ color: 0x3b6e8c, roughness: 0.88 }),
  teal: new THREE.MeshStandardMaterial({ color: 0x1e607a, roughness: 0.75 }),
  turquoise: new THREE.MeshStandardMaterial({ color: 0x22a6b3, roughness: 0.8 }),
  softYellow: new THREE.MeshStandardMaterial({ color: 0xf2d16b, roughness: 0.8 }),
  sageGreen: new THREE.MeshStandardMaterial({ color: 0x7eb598, roughness: 0.45, metalness: 0.25 }),
  aluBlue: new THREE.MeshStandardMaterial({ color: 0x2a7299, roughness: 0.4, metalness: 0.35 }),
  aluBlack: new THREE.MeshStandardMaterial({ color: 0x24282c, roughness: 0.4, metalness: 0.4 }),
  chrome: new THREE.MeshStandardMaterial({ color: 0xdce1e6, roughness: 0.18, metalness: 0.9 }),
  silver: new THREE.MeshStandardMaterial({ color: 0xb0b5ba, roughness: 0.3, metalness: 0.6 }),
  wicker: new THREE.MeshStandardMaterial({ color: 0xb68b58, roughness: 0.9 }),
  claustra: new THREE.MeshStandardMaterial({ color: 0xa87444, roughness: 0.82 }),
  parasolBlue: new THREE.MeshStandardMaterial({ color: 0x1f6fa8, roughness: 0.75 }),
  awning: new THREE.MeshStandardMaterial(withDefinedMaps({ map: createAwningTexture(), roughness: 0.8, side: THREE.DoubleSide })),
  foliageDark: new THREE.MeshStandardMaterial({ color: 0x3f6e33, roughness: 0.88 }),
  foliageLight: new THREE.MeshStandardMaterial({ color: 0x629444, roughness: 0.88 }),
  olive: new THREE.MeshStandardMaterial({ color: 0x6f8760, roughness: 0.9 }),
  fenceGreen: new THREE.MeshStandardMaterial({ color: 0x2d6b3f, roughness: 0.6, metalness: 0.3 }),
  pavingBeige: new THREE.MeshStandardMaterial({
    color: 0xd6c2ae,
    roughness: 0.82,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  }),
  hoopOrange: new THREE.MeshStandardMaterial({ color: 0xe85d26, roughness: 0.4 }),
  netMesh: new THREE.MeshStandardMaterial({
    color: 0x1e2328,
    roughness: 0.9,
    transparent: true,
    opacity: 0.28,
    side: THREE.DoubleSide,
  }),
  ledGlow: new THREE.MeshStandardMaterial({ color: 0xfff8dc, emissive: 0xffe8a3, emissiveIntensity: 1.5 }),
  warmBulb: new THREE.MeshStandardMaterial({ color: 0xfff5d6, emissive: 0xffd27d, emissiveIntensity: 1.15, roughness: 0.25 }),
  ledDiffuser: new THREE.MeshStandardMaterial({ color: 0xf7f8fa, emissive: 0xfff2d6, emissiveIntensity: 0.55, roughness: 0.35 }),
  brass: new THREE.MeshStandardMaterial({ color: 0xb88b3b, roughness: 0.32, metalness: 0.72 }),
  copperPipe: new THREE.MeshStandardMaterial({ color: 0xb56944, roughness: 0.38, metalness: 0.68 }),
  worldMapRadiator: new THREE.MeshStandardMaterial(withDefinedMaps({ map: createWorldMapTexture(), roughness: 0.42, metalness: 0.02 })),
  rearFurniture: new THREE.MeshStandardMaterial({ color: 0xc9c6bf, roughness: 0.8 }),
  clayNeutral: new THREE.MeshStandardMaterial({ color: 0xebe8e2, roughness: 0.92, metalness: 0.0 }),
} as const;

export type MaterialMap = typeof MAT;
export type MaterialKey = keyof MaterialMap;

export const BASE_EMISSIVE_LED_GLOW = 1.5;
export const BASE_EMISSIVE_WARM_BULB = 1.15;
export const BASE_EMISSIVE_LED_DIFFUSER = 0.55;

/**
 * Modulates shared emissive materials according to the active nightLightsFactor (0..1).
 * Stays balanced with UnrealBloomPass (threshold 0.86) without excessive haloing.
 */
export function setEmissiveNightFactor(factor: number): void {
  const t = Math.min(1, Math.max(0, factor));
  MAT.warmBulb.emissiveIntensity = 0.65 + (1.55 - 0.65) * t;
  MAT.ledGlow.emissiveIntensity = 0.75 + (1.75 - 0.75) * t;
  MAT.ledDiffuser.emissiveIntensity = 0.35 + (1.05 - 0.35) * t;
}

/**
 * Restores shared emissive materials to their exact base values (Zombie mode / dispose).
 */
export function resetEmissiveMaterials(): void {
  MAT.ledGlow.emissiveIntensity = BASE_EMISSIVE_LED_GLOW;
  MAT.warmBulb.emissiveIntensity = BASE_EMISSIVE_WARM_BULB;
  MAT.ledDiffuser.emissiveIntensity = BASE_EMISSIVE_LED_DIFFUSER;
}

/**
 * Animates subtle procedural pool water ripples in the render loop.
 */
export function updateAnimatedMaterials(dt: number): void {
  const safeDt = Math.min(Math.max(dt, 0), 0.05);
  if (safeDt <= 0 || !poolWaterBumpMap) return;
  poolAnimTime += safeDt;
  poolWaterBumpMap.offset.x = (poolWaterBumpMap.offset.x + safeDt * 0.032) % 1;
  poolWaterBumpMap.offset.y = (poolWaterBumpMap.offset.y + safeDt * 0.021) % 1;
  MAT.poolWater.bumpScale = 0.022 + Math.sin(poolAnimTime * 1.4) * 0.004;
}

export interface PaletteEntry {
  key: MaterialKey;
  label: string;
  hex: string;
}

export const COLOR_PALETTE: PaletteEntry[] = [
  { key: 'lightOak', label: 'Chêne clair', hex: '#c49a6c' },
  { key: 'mediumOak', label: 'Chêne moyen', hex: '#9c6b3e' },
  { key: 'darkWood', label: 'Bois foncé', hex: '#5c3c24' },
  { key: 'ceramicWhite', label: 'Blanc', hex: '#ffffff' },
  { key: 'wallInt', label: 'Crème', hex: '#f3efe6' },
  { key: 'wallExt', label: 'Beige façade', hex: '#e6cfb5' },
  { key: 'fabricBeige', label: 'Beige lin', hex: '#d8cbb8' },
  { key: 'rearFurniture', label: 'Gris clair', hex: '#c9c6bf' },
  { key: 'sofaGray', label: 'Gris tissu', hex: '#8a8f99' },
  { key: 'carSlate', label: 'Gris ardoise métal', hex: '#5c636b' },
  { key: 'silver', label: 'Inox / Gris', hex: '#b0b5ba' },
  { key: 'charcoal', label: 'Anthracite', hex: '#25272a' },
  { key: 'blackMetal', label: 'Noir métal', hex: '#1f1f22' },
  { key: 'sageGreen', label: 'Vert d\'eau', hex: '#7eb598' },
  { key: 'foliageLight', label: 'Vert feuillage', hex: '#629444' },
  { key: 'olive', label: 'Vert olive', hex: '#6f8760' },
  { key: 'teal', label: 'Bleu canard', hex: '#1e607a' },
  { key: 'aluBlue', label: 'Bleu alu', hex: '#2a7299' },
  { key: 'fabricBlue', label: 'Bleu ardoise', hex: '#3b6e8c' },
  { key: 'turquoise', label: 'Turquoise', hex: '#22a6b3' },
  { key: 'softYellow', label: 'Jaune doux', hex: '#f2d16b' },
  { key: 'binYellow', label: 'Jaune vif', hex: '#e0b422' },
  { key: 'terracotta', label: 'Terre cuite', hex: '#b85c3c' },
  { key: 'burgundy', label: 'Bordeaux', hex: '#6e2430' },
  { key: 'lawn', label: 'Pelouse', hex: '#5d8c46' },
  { key: 'gravel', label: 'Gravier clair', hex: '#d4cec2' },
  { key: 'pavingBeige', label: 'Dallage beige', hex: '#d6c2ae' },
  { key: 'deckWood', label: 'Bois terrasse', hex: '#9c7b5c' },
  { key: 'concreteBlock', label: 'Béton / Parpaing', hex: '#9ea3a8' },
  { key: 'floorGarage', label: 'Béton lisse', hex: '#b8bcc2' },
  { key: 'floorTile', label: 'Carrelage 60×60 gris', hex: '#706f6b' },
  { key: 'fenceGreen', label: 'Vert clôture', hex: '#2d6b3f' },
];

const MAT_RECORD: Record<string, THREE.Material> = MAT;

export function getMaterial(key: string): THREE.Material {
  return MAT_RECORD[key] ?? MAT.lightOak;
}

const EXTRA_COLOR_LABELS: Record<string, string> = {
  claustra: 'Bois claustra',
  parasolBlue: 'Bleu parasol',
  foliageDark: 'Vert feuillage foncé',
  aluBlack: 'Aluminium noir',
  chrome: 'Chromé',
  whiteFrame: 'Blanc',
  wallRear: 'Gris sable',
  wicker: 'Osier',
  shutterWood: 'Bois volet',
  deckWood: 'Bois terrasse',
  wcGeoBlue: 'Carrelage géométrique bleu',
  wcGeoGray: 'Carrelage triangles gris',
  wardrobeGlossGray: 'Gris brillant',
  pinWood: 'Bois pin',
  wallPink: 'Rose magenta',
  wallBlue: 'Bleu mur',
  curtainBath: 'Rideau géométrique vert d\'eau',
  pineTree: 'Sapin vert',
  fabricLightGray: 'Gris clair tissu',
  lawn: 'Pelouse verte',
  fenceGreen: 'Grillage vert',
  floorParquet: 'Parquet bois',
  mirror: 'Miroir',
  worktopSlate: 'Ardoise gris plan de travail',
  gravel: 'Dalle / Gravier clair',
  poolCoping: 'Margelle pierre claire',
  poolLiner: 'Bassin bleu clair',
  poolWater: 'Eau turquoise',
  concreteBlock: 'Parpaing / Béton gris brut',
  pavingBeige: 'Dallage beige',
  hoopOrange: 'Orange arceau',
  netMesh: 'Filet noir',
  tintedGlass: 'Vitrage teinté',
  guitarSunburst: 'Bois sunburst',
  guitarDarkGreen: 'Bois flammé vert sombre',
  awning: 'Toile rayée beige/écru',
  worldMapRadiator: 'Carte du monde',
  warmBulb: 'Ampoule chaude',
  ledDiffuser: 'Diffuseur LED',
  brass: 'Laiton doré',
  copperPipe: 'Tube cuivre',
};

export function getColorLabel(key: string): string {
  const entry = COLOR_PALETTE.find((c) => c.key === key);
  if (entry) return entry.label;
  return EXTRA_COLOR_LABELS[key] ?? (key || 'Standard');
}

export function getColorHex(key: string): string {
  const entry = COLOR_PALETTE.find((c) => c.key === key);
  if (entry) return entry.hex;
  const mat = MAT_RECORD[key];
  if (mat instanceof THREE.MeshStandardMaterial || mat instanceof THREE.MeshPhysicalMaterial) {
    return `#${mat.color.getHexString()}`;
  }
  return '#c49a6c';
}

import type maplibregl from 'maplibre-gl';
import type { TimeOfDay } from './types';

export type BuildingTier = 'low' | 'mid' | 'high' | 'tower';

export const FACADE_TIERS: BuildingTier[] = ['low', 'mid', 'high', 'tower'];

export function facadeImageId(mood: TimeOfDay, tier: BuildingTier): string {
  return `facade-${mood}-${tier}`;
}

interface TierPalette {
  wallTop: string;
  wallBot: string;
  slab: string;
  frame: string;
  glassTop: string;
  glassBot: string;
  glassReflect: string;
  litWarm: string;
  litCool: string;
  litChance: number;
  cols: number;
  rows: number;
  padX: number;
  padY: number;
  balconyBand?: boolean;
}

function getPalette(mood: TimeOfDay, tier: BuildingTier): TierPalette {
  if (mood === 'night') {
    if (tier === 'tower') {
      return {
        wallTop: '#16243a',
        wallBot: '#0f172a',
        slab: '#24354f',
        frame: '#0b1220',
        glassTop: '#1e3a5f',
        glassBot: '#132238',
        glassReflect: 'rgba(125,211,252,0.14)',
        litWarm: 'rgba(253,224,71,0.72)',
        litCool: 'rgba(224,242,254,0.62)',
        litChance: 0.34,
        cols: 8,
        rows: 8,
        padX: 1,
        padY: 2,
      };
    }
    if (tier === 'high') {
      return {
        wallTop: '#242f42',
        wallBot: '#192233',
        slab: '#334155',
        frame: '#0f172a',
        glassTop: '#1c2c42',
        glassBot: '#111a2a',
        glassReflect: 'rgba(148,163,184,0.1)',
        litWarm: 'rgba(252,211,77,0.78)',
        litCool: 'rgba(226,232,240,0.52)',
        litChance: 0.28,
        cols: 6,
        rows: 8,
        padX: 3,
        padY: 3,
        balconyBand: true,
      };
    }
    if (tier === 'mid') {
      return {
        wallTop: '#282d38',
        wallBot: '#1d222c',
        slab: '#373f4e',
        frame: '#11151d',
        glassTop: '#1a2433',
        glassBot: '#121926',
        glassReflect: 'rgba(148,163,184,0.08)',
        litWarm: 'rgba(251,191,36,0.76)',
        litCool: 'rgba(241,245,249,0.48)',
        litChance: 0.26,
        cols: 4,
        rows: 6,
        padX: 5,
        padY: 4,
        balconyBand: true,
      };
    }
    return {
      wallTop: '#2c2c34',
      wallBot: '#212128',
      slab: '#3c3c46',
      frame: '#16161b',
      glassTop: '#1e222b',
      glassBot: '#151820',
      glassReflect: 'rgba(148,163,184,0.06)',
      litWarm: 'rgba(253,186,116,0.68)',
      litCool: 'rgba(241,245,249,0.38)',
      litChance: 0.22,
      cols: 4,
      rows: 4,
      padX: 6,
      padY: 7,
    };
  }

  if (mood === 'sunset') {
    if (tier === 'tower') {
      return {
        wallTop: '#64748b',
        wallBot: '#475569',
        slab: '#94a3b8',
        frame: '#334155',
        glassTop: '#f59e0b',
        glassBot: '#4f6d8f',
        glassReflect: 'rgba(254,243,199,0.28)',
        litWarm: 'rgba(254,240,138,0.62)',
        litCool: 'rgba(255,251,235,0.42)',
        litChance: 0.16,
        cols: 8,
        rows: 8,
        padX: 1,
        padY: 2,
      };
    }
    if (tier === 'high') {
      return {
        wallTop: '#f3e7d8',
        wallBot: '#e2cfba',
        slab: '#cbb6a0',
        frame: '#8f7f70',
        glassTop: '#8ca0b8',
        glassBot: '#5c6f8a',
        glassReflect: 'rgba(254,215,170,0.3)',
        litWarm: 'rgba(253,224,71,0.52)',
        litCool: 'rgba(255,247,237,0.36)',
        litChance: 0.14,
        cols: 6,
        rows: 8,
        padX: 3,
        padY: 3,
        balconyBand: true,
      };
    }
    if (tier === 'mid') {
      return {
        wallTop: '#efe2d1',
        wallBot: '#ddcab5',
        slab: '#c7b29c',
        frame: '#8c7d6e',
        glassTop: '#7f93ab',
        glassBot: '#55687f',
        glassReflect: 'rgba(253,230,138,0.25)',
        litWarm: 'rgba(253,224,71,0.48)',
        litCool: 'rgba(255,247,237,0.32)',
        litChance: 0.12,
        cols: 4,
        rows: 6,
        padX: 5,
        padY: 4,
        balconyBand: true,
      };
    }
    return {
      wallTop: '#e7d7c6',
      wallBot: '#d3bfac',
      slab: '#bca691',
      frame: '#837364',
      glassTop: '#738297',
      glassBot: '#4e5d70',
      glassReflect: 'rgba(254,215,170,0.2)',
      litWarm: 'rgba(253,224,71,0.4)',
      litCool: 'rgba(255,247,237,0.28)',
      litChance: 0.1,
      cols: 4,
      rows: 4,
      padX: 6,
      padY: 7,
    };
  }

  // Day (realistic South Korean concrete/ceramic/glass architecture)
  if (tier === 'tower') {
    return {
      wallTop: '#8aa3be',
      wallBot: '#6b85a3',
      slab: '#b8cbe0',
      frame: '#516984',
      glassTop: '#9ec5e6',
      glassBot: '#5b82ab',
      glassReflect: 'rgba(255,255,255,0.28)',
      litWarm: '',
      litCool: '',
      litChance: 0,
      cols: 8,
      rows: 8,
      padX: 1,
      padY: 2,
    };
  }
  if (tier === 'high') {
    return {
      wallTop: '#f3f5f8',
      wallBot: '#e3e8ee',
      slab: '#cfd7e2',
      frame: '#a3b0bf',
      glassTop: '#87a8c7',
      glassBot: '#5d7fa0',
      glassReflect: 'rgba(255,255,255,0.26)',
      litWarm: '',
      litCool: '',
      litChance: 0,
      cols: 6,
      rows: 8,
      padX: 3,
      padY: 3,
      balconyBand: true,
    };
  }
  if (tier === 'mid') {
    // Classic Korean apartment warm ivory & pale concrete tone
    return {
      wallTop: '#f0ece4',
      wallBot: '#e2dcd2',
      slab: '#cec6b9',
      frame: '#a19b90',
      glassTop: '#86a2be',
      glassBot: '#5d7894',
      glassReflect: 'rgba(255,255,255,0.22)',
      litWarm: '',
      litCool: '',
      litChance: 0,
      cols: 4,
      rows: 6,
      padX: 5,
      padY: 4,
      balconyBand: true,
    };
  }
  return {
    wallTop: '#e8e2d8',
    wallBot: '#d9d1c5',
    slab: '#c5bcb0',
    frame: '#948d83',
    glassTop: '#7d91a5',
    glassBot: '#5a6c7f',
    glassReflect: 'rgba(255,255,255,0.18)',
    litWarm: '',
    litCool: '',
    litChance: 0,
    cols: 4,
    rows: 4,
    padX: 6,
    padY: 7,
  };
}

function seededRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function renderFacadeCanvas(mood: TimeOfDay, tier: BuildingTier): HTMLCanvasElement {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const p = getPalette(mood, tier);
  const rand = seededRand(
    (mood === 'day' ? 11 : mood === 'sunset' ? 29 : 53) * 997 +
      (tier === 'low' ? 1 : tier === 'mid' ? 2 : tier === 'high' ? 3 : 4) * 131
  );

  // Base wall vertical gradient
  const bg = ctx.createLinearGradient(0, 0, 0, size);
  bg.addColorStop(0, p.wallTop);
  bg.addColorStop(1, p.wallBot);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, size, size);

  const cellW = size / p.cols;
  const cellH = size / p.rows;

  for (let r = 0; r < p.rows; r++) {
    const y0 = r * cellH;

    // Subtle horizontal concrete slab / spandrel band between floors
    ctx.fillStyle = p.slab;
    ctx.fillRect(0, Math.round(y0), size, tier === 'tower' ? 1.5 : 2);

    if (p.balconyBand) {
      ctx.fillStyle = mood === 'night' ? 'rgba(15,23,42,0.28)' : 'rgba(100,116,139,0.14)';
      ctx.fillRect(0, Math.round(y0 + cellH - 3), size, 2);
    }

    for (let c = 0; c < p.cols; c++) {
      const x0 = c * cellW;
      const wx = Math.round(x0 + p.padX);
      const wy = Math.round(y0 + p.padY);
      const ww = Math.max(3, Math.round(cellW - p.padX * 2));
      const wh = Math.max(3, Math.round(cellH - p.padY * 2));

      // Outer frame / recess shadow
      ctx.fillStyle = p.frame;
      ctx.fillRect(wx - 1, wy - 1, ww + 2, wh + 2);

      // Lit window at sunset / night or realistic tinted glass
      const roll = rand();
      if (p.litChance > 0 && roll < p.litChance) {
        ctx.fillStyle = rand() < 0.72 ? p.litWarm : p.litCool;
        ctx.fillRect(wx, wy, ww, wh);
      } else {
        const wg = ctx.createLinearGradient(wx, wy, wx, wy + wh);
        wg.addColorStop(0, p.glassTop);
        wg.addColorStop(1, p.glassBot);
        ctx.fillStyle = wg;
        ctx.fillRect(wx, wy, ww, wh);

        // Diagonal subtle glass reflection
        ctx.fillStyle = p.glassReflect;
        ctx.beginPath();
        ctx.moveTo(wx, wy);
        ctx.lineTo(wx + ww * 0.55, wy);
        ctx.lineTo(wx + ww * 0.18, wy + wh);
        ctx.lineTo(wx, wy + wh);
        ctx.closePath();
        ctx.fill();
      }

      // Vertical center mullion for apartment double-pane windows
      if (ww >= 10 && tier !== 'tower') {
        ctx.fillStyle = p.frame;
        ctx.fillRect(Math.round(wx + ww / 2), wy, 1, wh);
      }
    }
  }

  return canvas;
}

export function installBuildingFacadeImages(map: maplibregl.Map, mood: TimeOfDay): void {
  for (const tier of FACADE_TIERS) {
    const id = facadeImageId(mood, tier);
    if (map.hasImage(id)) continue;
    const canvas = renderFacadeCanvas(mood, tier);
    const ctx = canvas.getContext('2d');
    if (!ctx) continue;
    const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    map.addImage(id, { width: canvas.width, height: canvas.height, data: imgData.data }, { pixelRatio: 2 });
  }
}

export function getFacadePatternExpression(mood: TimeOfDay): maplibregl.ExpressionSpecification {
  return [
    'step',
    ['coalesce', ['get', 'render_height'], 12],
    facadeImageId(mood, 'low'),
    18, facadeImageId(mood, 'mid'),
    48, facadeImageId(mood, 'high'),
    95, facadeImageId(mood, 'tower'),
  ];
}

export function getRoofColorExpression(mood: TimeOfDay): maplibregl.ExpressionSpecification {
  if (mood === 'night') {
    return [
      'coalesce',
      ['get', 'colour'],
      [
        'interpolate',
        ['linear'],
        ['coalesce', ['get', 'render_height'], 12],
        0, '#2a2e39',
        45, '#333b4c',
        95, '#1e293b',
      ],
    ];
  }
  if (mood === 'sunset') {
    return [
      'coalesce',
      ['get', 'colour'],
      [
        'interpolate',
        ['linear'],
        ['coalesce', ['get', 'render_height'], 12],
        0, '#cdbba9',
        45, '#cbb9a7',
        95, '#8e99a8',
      ],
    ];
  }
  return [
    'coalesce',
    ['get', 'colour'],
    [
      'interpolate',
      ['linear'],
      ['coalesce', ['get', 'render_height'], 12],
      0, '#d8d4cd',
      45, '#dce0e6',
      95, '#9fb0c4',
    ],
  ];
}

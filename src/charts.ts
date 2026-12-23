import {
  BarController,
  BarElement,
  CategoryScale,
  Chart,
  Filler,
  Legend,
  LinearScale,
  LineController,
  LineElement,
  PointElement,
  Tooltip,
} from 'chart.js';
import { FACTOR_MAX } from './constants';
import type { MonthlyStat, RawFactor } from './types';

Chart.register(
  LineController,
  LineElement,
  PointElement,
  BarController,
  BarElement,
  CategoryScale,
  LinearScale,
  Filler,
  Tooltip,
  Legend
);

let activePriceChart: Chart | null = null;

export function destroyPriceChart(): void {
  if (activePriceChart) {
    activePriceChart.destroy();
    activePriceChart = null;
  }
}

export function renderPriceTrendChart(
  canvas: HTMLCanvasElement,
  history: MonthlyStat[],
  accentHex: string,
  isDark: boolean
): void {
  destroyPriceChart();
  if (!history.length) return;

  const sorted = [...history].sort((a, b) => a.year_month.localeCompare(b.year_month));
  const labels = sorted.map((m) => m.year_month.slice(2));
  const prices = sorted.map((m) => m.avg_price);
  const volumes = sorted.map((m) => m.trade_count ?? 0);

  const textCol = isDark ? 'rgba(203,213,225,0.75)' : 'rgba(51,65,85,0.8)';
  const gridCol = isDark ? 'rgba(148,163,184,0.12)' : 'rgba(100,116,139,0.16)';

  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const grad = ctx.createLinearGradient(0, 0, 0, 170);
  grad.addColorStop(0, `${accentHex}55`);
  grad.addColorStop(1, `${accentHex}05`);

  activePriceChart = new Chart(ctx, {
    data: {
      labels,
      datasets: [
        {
          type: 'bar',
          label: '거래량(건)',
          data: volumes,
          yAxisID: 'yVol',
          backgroundColor: isDark ? 'rgba(148,163,184,0.22)' : 'rgba(100,116,139,0.20)',
          borderRadius: 3,
          barPercentage: 0.65,
        },
        {
          type: 'line',
          label: '평균 매매가(억)',
          data: prices,
          yAxisID: 'yPrice',
          borderColor: accentHex,
          backgroundColor: grad,
          borderWidth: 2.2,
          fill: true,
          tension: 0.35,
          pointRadius: 2.5,
          pointHoverRadius: 5,
          pointBackgroundColor: accentHex,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: isDark ? 'rgba(15,23,42,0.94)' : 'rgba(255,255,255,0.96)',
          titleColor: isDark ? '#f8fafc' : '#0f172a',
          bodyColor: isDark ? '#cbd5e1' : '#334155',
          borderColor: isDark ? 'rgba(148,163,184,0.25)' : 'rgba(100,116,139,0.25)',
          borderWidth: 1,
          padding: 10,
          callbacks: {
            label(item) {
              if (item.datasetIndex === 1) {
                const m = sorted[item.dataIndex];
                const jeonse = m.jeonse_rate != null ? ` (전세가율 ${m.jeonse_rate.toFixed(1)}%)` : '';
                return `매매가: ${Number(item.raw).toFixed(2)}억${jeonse}`;
              }
              return `거래량: ${Number(item.raw).toLocaleString('ko-KR')}건`;
            },
          },
        },
      },
      scales: {
        x: {
          grid: { display: false },
          ticks: { color: textCol, font: { size: 10 }, maxRotation: 0, autoSkipPadding: 8 },
        },
        yPrice: {
          position: 'left',
          grid: { color: gridCol },
          ticks: {
            color: textCol,
            font: { size: 10 },
            callback: (v) => `${Number(v).toFixed(1)}억`,
          },
        },
        yVol: {
          position: 'right',
          display: false,
          beginAtZero: true,
          suggestedMax: Math.max(...volumes, 10) * 2.4,
        },
      },
    },
  });
}

const RADAR_KEYS = [
  '가격모멘텀',
  'KB수급지수',
  '전세가율',
  '개발호재',
  '학군',
  '지역계층',
  '거래안정성',
];

export function renderFactorRadarSvg(
  factors: Record<string, RawFactor>,
  accentHex: string,
  isDark: boolean
): string {
  const size = 210;
  const cx = size / 2;
  const cy = size / 2 + 2;
  const rMax = 68;
  const n = RADAR_KEYS.length;

  const pt = (idx: number, ratio: number) => {
    const ang = (Math.PI * 2 * idx) / n - Math.PI / 2;
    return [cx + Math.cos(ang) * rMax * ratio, cy + Math.sin(ang) * rMax * ratio];
  };

  const gridLevels = [0.25, 0.5, 0.75, 1.0];
  const strokeCol = isDark ? 'rgba(148,163,184,0.22)' : 'rgba(71,85,105,0.20)';
  const labelCol = isDark ? 'rgba(226,232,240,0.88)' : 'rgba(30,41,59,0.88)';

  const rings = gridLevels
    .map((lvl) => {
      const d = RADAR_KEYS.map((_, i) => pt(i, lvl).join(',')).join(' ');
      return `<polygon points="${d}" fill="none" stroke="${strokeCol}" stroke-width="1"/>`;
    })
    .join('');

  const axes = RADAR_KEYS.map((_, i) => {
    const [x, y] = pt(i, 1);
    return `<line x1="${cx}" y1="${cy}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" stroke="${strokeCol}" stroke-width="1"/>`;
  }).join('');

  const dataPts = RADAR_KEYS.map((key, i) => {
    const score = Number(factors[key]?.score) || 0;
    const max = FACTOR_MAX[key] || 10;
    const ratio = Math.max(0.06, Math.min(1, score / max));
    return pt(i, ratio);
  });
  const poly = dataPts.map((p) => p.map((v) => v.toFixed(1)).join(',')).join(' ');

  const dots = dataPts
    .map(
      ([x, y]) =>
        `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="3.2" fill="${accentHex}" stroke="${isDark ? '#0f172a' : '#ffffff'}" stroke-width="1.4"/>`
    )
    .join('');

  const labels = RADAR_KEYS.map((key, i) => {
    const [x, y] = pt(i, 1.28);
    const short =
      key === 'KB수급지수'
        ? 'KB수급'
        : key === '가격모멘텀'
          ? '모멘텀'
          : key === '거래안정성'
            ? '거래량'
            : key === '지역계층'
              ? '급지'
              : key;
    return `<text x="${x.toFixed(1)}" y="${(y + 3.5).toFixed(1)}" text-anchor="middle" font-size="10.5" font-weight="600" fill="${labelCol}">${short}</text>`;
  }).join('');

  return `
    <svg viewBox="0 0 ${size} ${size}" class="radar-svg" aria-label="7대 핵심 팩터 레이더 차트">
      ${rings}
      ${axes}
      <polygon points="${poly}" fill="${accentHex}33" stroke="${accentHex}" stroke-width="2" stroke-linejoin="round"/>
      ${dots}
      ${labels}
    </svg>`;
}

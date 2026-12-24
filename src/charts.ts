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
import type { MonthlyStat } from './types';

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

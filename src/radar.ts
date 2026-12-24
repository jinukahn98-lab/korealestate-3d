import { FACTOR_MAX } from './constants';
import type { RawFactor } from './types';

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
    // 자료가 없는 항목은 가운데(0)에 두고 이름 뒤에 '없음'을 적는다.
    const known = factors[key]?.score != null;
    const score = known ? Number(factors[key].score) : 0;
    const max = FACTOR_MAX[key] || 10;
    const ratio = Math.max(known ? 0.06 : 0, Math.min(1, score / max));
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
    return `<text x="${x.toFixed(1)}" y="${(y + 3.5).toFixed(1)}" text-anchor="middle" font-size="10.5" font-weight="600" fill="${labelCol}">${short}${factors[key]?.score == null ? ' 없음' : ''}</text>`;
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

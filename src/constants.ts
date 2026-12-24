import type { CameraPreset, CorridorDef, GradeKey, MetricKey, TimeOfDay } from './types';

export const LIVE_API_BASE = 'https://kr-realestate.joark-stock.workers.dev';

/**
 * OpenFreeMap vector tile styles hosted on Cloudflare (free, no API key).
 * Both include the `openmaptiles` `building` layer with real `render_height`
 * and `render_min_height` across South Korea!
 */
export const BASEMAPS = {
  night: 'https://tiles.openfreemap.org/styles/dark',
  day: 'https://tiles.openfreemap.org/styles/liberty',
  sunset: 'https://tiles.openfreemap.org/styles/bright',
} as const;

export const LIGHTING_MOODS: Record<
  TimeOfDay,
  {
    label: string;
    icon: string;
    basemap: string;
    lightColor: string;
    lightIntensity: number;
    polar: number;
    defaultAzimuth: number;
    fogColor: string;
    highColor: string;
    horizonBlend: number;
  }
> = {
  day: {
    label: '주간',
    icon: '☀',
    basemap: BASEMAPS.day,
    lightColor: '#ffffff',
    lightIntensity: 0.24,
    polar: 48,
    defaultAzimuth: 145,
    fogColor: 'rgba(219, 234, 254, 0.72)',
    highColor: '#60a5fa',
    horizonBlend: 0.14,
  },
  sunset: {
    label: '노을',
    icon: '◐',
    basemap: BASEMAPS.sunset,
    lightColor: '#ffd9bd',
    lightIntensity: 0.28,
    polar: 72,
    defaultAzimuth: 252,
    fogColor: 'rgba(253, 186, 116, 0.45)',
    highColor: '#6366f1',
    horizonBlend: 0.18,
  },
  night: {
    label: '야경',
    icon: '☾',
    basemap: BASEMAPS.night,
    lightColor: '#dbe7f3',
    lightIntensity: 0.25,
    polar: 42,
    defaultAzimuth: 205,
    fogColor: 'rgba(11, 18, 36, 0.78)',
    highColor: '#0f172a',
    horizonBlend: 0.16,
  },
};

export const GRADE_STYLES: Record<
  GradeKey,
  { label: string; short: string; color: string; glow: string; bg: string; border: string; emoji: string }
> = {
  strong_buy: {
    label: '강력매수',
    short: '강력매수',
    color: '#ff4d6d',
    glow: '#ff758f',
    bg: 'rgba(255, 77, 109, 0.16)',
    border: 'rgba(255, 77, 109, 0.45)',
    emoji: '🔥',
  },
  buy: {
    label: '매수',
    short: '매수',
    color: '#10e8a5',
    glow: '#5effcd',
    bg: 'rgba(16, 232, 165, 0.14)',
    border: 'rgba(16, 232, 165, 0.42)',
    emoji: '✅',
  },
  watch: {
    label: '관망',
    short: '관망',
    color: '#38bdf8',
    glow: '#7dd3fc',
    bg: 'rgba(56, 189, 248, 0.14)',
    border: 'rgba(56, 189, 248, 0.40)',
    emoji: '➡️',
  },
  sell: {
    label: '매도',
    short: '매도',
    color: '#a78bfa',
    glow: '#c4b5fd',
    bg: 'rgba(167, 139, 250, 0.14)',
    border: 'rgba(167, 139, 250, 0.40)',
    emoji: '⚠️',
  },
  hold: {
    label: '판단 보류',
    short: '보류',
    color: '#7c8797',
    glow: '#a3adba',
    bg: 'rgba(124, 135, 151, 0.14)',
    border: 'rgba(124, 135, 151, 0.40)',
    emoji: '',
  },
};

export const METRIC_META: Record<
  MetricKey,
  { label: string; unit: string; description: string; palette: [string, string, string] }
> = {
  score: {
    label: '종합점수',
    unit: '점',
    description: '13개 팩터 통합 ScorerV3 점수 (등급 컬러)',
    palette: ['#a78bfa', '#38bdf8', '#ff4d6d'],
  },
  price: {
    label: '매매가',
    unit: '억',
    description: '최근 월 평균 매매 실거래가',
    palette: ['#3b82f6', '#f59e0b', '#ff3b5c'],
  },
  jeonse: {
    label: '전세가율',
    unit: '%',
    description: '전세가 대비 매매가 비율 (갭투자 지표)',
    palette: ['#38bdf8', '#10b981', '#facc15'],
  },
  momentum: {
    label: '가격모멘텀',
    unit: '%',
    description: '단기 매매가 상승률 모멘텀',
    palette: ['#6366f1', '#22d3ee', '#fb7185'],
  },
  volume: {
    label: '거래량',
    unit: '건',
    description: '월별 실거래 건수 (유동성)',
    palette: ['#475569', '#06b6d4', '#34d399'],
  },
  development: {
    label: '개발호재',
    unit: '점',
    description: 'GTX·재건축·신도시 호재 영향도 합산',
    palette: ['#334155', '#f59e0b', '#fde047'],
  },
};

export const FACTOR_MAX: Record<string, number> = {
  가격모멘텀: 15,
  중기추세: 8,
  전세가율: 8,
  거래안정성: 8,
  갭매력도: 5,
  리버전: 5,
  KB수급지수: 8.5,
  개발호재: 8,
  공급리스크: 6,
  학군: 8,
  거시환경: 7,
  지역계층: 8,
  뉴스감성: 5,
};

export const SIMULATOR_FACTORS = [
  { key: '가격모멘텀', label: '가격모멘텀', desc: '단기 가격 상승 추세', defaultWeight: 15 },
  { key: 'KB수급지수', label: 'KB수급지수', desc: '매수우위·수급 탄탄함', defaultWeight: 10 },
  { key: '전세가율', label: '전세가율', desc: '하방경직성·갭투자 매력', defaultWeight: 8 },
  { key: '개발호재', label: '개발호재', desc: 'GTX·재건축·도시개발', defaultWeight: 8 },
  { key: '학군', label: '학군', desc: '주요 학군 선호도', defaultWeight: 8 },
  { key: '지역계층', label: '지역계층', desc: '입지 급지 프리미엄', defaultWeight: 8 },
] as const;

export const COMPLEX_ZOOM_THRESHOLD = 12.35;

export const CAMERA_PRESETS: CameraPreset[] = [
  { id: 'banpo', label: '반포·압구정', center: [127.011, 37.515], zoom: 13.75, pitch: 60, bearing: -16 },
  { id: 'jamsil', label: '잠실·헬리오', center: [127.099, 37.512], zoom: 14.05, pitch: 62, bearing: -18 },
  { id: 'daechi', label: '대치·도곡', center: [127.060, 37.492], zoom: 14.55, pitch: 60, bearing: -28 },
  { id: 'hannam', label: '한남·성수', center: [127.024, 37.539], zoom: 14.1, pitch: 61, bearing: 20 },
  { id: 'haeundae', label: '해운대', center: [129.166, 35.161], zoom: 14.7, pitch: 64, bearing: -38 },
  { id: 'metro', label: '수도권 광역', center: [127.03, 37.49], zoom: 9.8, pitch: 56, bearing: -16 },
  { id: 'korea', label: '전국', center: [127.65, 36.25], zoom: 6.75, pitch: 45, bearing: -10 },
];

export const GTX_CORRIDORS: CorridorDef[] = [
  {
    id: 'gtx-a',
    name: 'GTX-A',
    color: '#22d3ee',
    status: '2027 전 구간 연결 예정',
    stops: [
      { name: '파주 운정', lng: 126.727, lat: 37.716 },
      { name: '고양 킨텍스', lng: 126.745, lat: 37.669 },
      { name: '연신내', lng: 126.921, lat: 37.619 },
      { name: '서울역', lng: 126.972, lat: 37.555 },
      { name: '강남 삼성', lng: 127.063, lat: 37.509 },
      { name: '수서', lng: 127.101, lat: 37.487 },
      { name: '성남', lng: 127.121, lat: 37.394 },
      { name: '구성·용인', lng: 127.105, lat: 37.299 },
      { name: '동탄·화성', lng: 127.096, lat: 37.200 },
    ],
  },
  {
    id: 'gtx-b',
    name: 'GTX-B',
    color: '#34d399',
    status: '착공 · 2030 목표',
    stops: [
      { name: '인천 송도', lng: 126.647, lat: 37.386 },
      { name: '인천시청', lng: 126.705, lat: 37.456 },
      { name: '부평', lng: 126.724, lat: 37.489 },
      { name: '신도림', lng: 126.891, lat: 37.509 },
      { name: '여의도', lng: 126.924, lat: 37.522 },
      { name: '용산', lng: 126.964, lat: 37.530 },
      { name: '서울역', lng: 126.972, lat: 37.555 },
      { name: '청량리', lng: 127.048, lat: 37.580 },
      { name: '구리', lng: 127.143, lat: 37.603 },
      { name: '마석', lng: 127.311, lat: 37.652 },
    ],
  },
  {
    id: 'gtx-c',
    name: 'GTX-C',
    color: '#e879f9',
    status: '2031 개통 전망',
    stops: [
      { name: '양주 덕정', lng: 127.061, lat: 37.843 },
      { name: '의정부', lng: 127.046, lat: 37.738 },
      { name: '창동', lng: 127.047, lat: 37.653 },
      { name: '광운대', lng: 127.061, lat: 37.624 },
      { name: '청량리', lng: 127.048, lat: 37.580 },
      { name: '강남 삼성', lng: 127.063, lat: 37.509 },
      { name: '양재', lng: 127.034, lat: 37.484 },
      { name: '과천', lng: 126.989, lat: 37.428 },
      { name: '금정', lng: 126.943, lat: 37.372 },
      { name: '수원', lng: 127.000, lat: 37.266 },
    ],
  },
];

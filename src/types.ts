import type { AreaDeal } from './areaDeals';
import type { JeonsePair } from './jeonse';
export interface RawFactor {
  score: number;
  value: string | number;
}

export interface RawRegion {
  region: string;
  total_score: number | null;
  grade: string;
  factors: string | Record<string, RawFactor>;
  version: string;
  scored_at: string;
  overrides?: Record<string, string>;
}

export interface MonthlyStat {
  year_month: string;
  avg_price: number | null;
  trade_count: number | null;
  avg_jeonse_deposit: number | null;
  jeonse_rate: number | null;
}

export interface RegionMonthlyBundle {
  latest: MonthlyStat;
  history: MonthlyStat[];
  /** 이 달부터는 수집이 멈춰 거래가 덜 모였다 (YYYY-MM) */
  partialFrom?: string;
}

export interface DevelopmentProject {
  id: number;
  region: string;
  project_name: string;
  project_type: string;
  status: string;
  expected_completion: string;
  impact_score: number;
}

export interface CheongyakItem {
  id: number;
  region: string;
  pblanc_name: string;
  total_supply: number;
  total_competition: number;
  score_cutoff: number;
  supply_price: number | null;
  market_price: number | null;
  pblanc_start: string;
  pblanc_end: string;
  total_score: number | null;
  grade: string | null;
}

export interface WeightRow {
  factor_name: string;
  default_weight: number;
  optimized_weight: number;
  updated_at: string;
}

export interface DongReportRow {
  dong: string;
  avgPrice: string;
  trades: string;
  avgArea: string;
}

export interface TopJeonseAptRow {
  apt: string;
  /** 다시 계산한 지역에만 있다: 단지가 있는 동과, 단지 상세(benchmarks.json)와 똑같은 매매·전세 합계 */
  dong?: string;
  pair?: JeonsePair;
  /** 옛 집계에만 남은 값. 화면에 쓰지 않는다 */
  jeonseRate?: string;
  price?: string;
  deposit?: string;
}

export interface DistrictReport {
  dongs: DongReportRow[];
  topJeonseApts: TopJeonseAptRow[];
  reportDate: string;
  /** 모든 동·단지·매매·전세에 똑같이 쓴 계약일 구간. 없으면 2026-07 에 멈춘 옛 집계다 */
  period?: { from: string; to: string };
  /** 전세가율을 견줄 수 있던 단지 수와 그 지역의 앱 단지 수 */
  compared?: number;
  total?: number;
}

/** 단지마다 [면적별 매매 [전용㎡, 건수, 평균가(억)][], 전세가율에 쓰는 면적의 만원 합계(없으면 null), 실제 전용면적마다의 합계] */
export type ComplexMarks = [[number, number, number][], (JeonsePair | null)?, AreaDeal[]?];
export interface Benchmarks {
  /** 자료 형식 판. 2 부터 실제 전용면적 합계가 있다 */
  schema?: number;
  asof: string;
  period: { from: string; to: string };
  min: number;
  regions: Record<string, Record<string, Record<string, ComplexMarks>>>;
  /** 단지 줄의 모든 면적 평균 가운데, 같은 거래를 정수로 다시 세어 0.01억 바로잡은 값. 줄 자료는 고치지 않는다 */
  averages?: Record<string, Record<string, Record<string, number>>>;
}

export interface FlagshipComplex {
  id: string;
  name: string;
  region: string;
  dong: string;
  lng: number;
  lat: number;
  /** 공식 자료와 대조할 때만 쓴다. 화면에 사실로 적지 않는다 */
  builtYear: number;
  category: 'landmark' | 'reconstruct' | 'mega' | 'luxury' | 'sky';
  tag: string;
  radiusMeters: number;
  cameraBearing: number;
  cameraZoom: number;
}

/** 서울 월간 시세를 계산한 공식 파일. partialMonth 는 신고 기한이 남아 건수가 늘 수 있는 달 */
export interface MonthlySource {
  name: string;
  url: string;
  rentUrl: string;
  license: string;
  date: string;
  partialMonth: string | null;
}

/** 한국부동산원 통계. 실거래 평균과 조사 방법이 달라 섞지 않는다. 배열은 months 와 같은 순서이고 억 단위다. */
export interface OfficialSurvey {
  name: string;
  url: string;
  tradesName: string;
  tradesUrl: string;
  license: string;
  date: string;
  months: string[];
  tradesMonth: string;
  regions: Record<string, { price: (number | null)[]; jeonse: (number | null)[]; rate: number | null; trades: (number | null)[] }>;
}

/** 단지 거래를 어느 날까지 모았는지 */
export interface TradeCoverage {
  /** 지역별 마지막 계약일 */
  through: Record<string, string>;
  /** 공식 파일로 새로 계산한 지역의 출처와 받은 날 */
  official: Record<string, { name: string; url: string; date: string }>;
  /** 위치 근거 집계. 단지 줄과 맞지 않으면 없다 */
  locations?: LocationMetrics;
}

/** 단지 위치의 근거를 따로 센 값. 뜻은 scripts/location-metrics.mjs 에 있다. 주소 확인이 곧 한 단지의 위치 확인은 아니다 */
export interface LocationMetrics {
  total: number; address: number; individual: number; officialPoint: number; lookup: number;
  shared: number; campus: number; campusPoint: number; indistinct: number;
  unresolved: number; sameName: number; mixed: number; notListed: number;
  sources: { name: string; url: string; date: string }[];
}

export interface SnapshotPayload {
  fetchedAt: string;
  source: string;
  regions: RawRegion[];
  monthly: Record<string, RegionMonthlyBundle>;
  monthlySource?: MonthlySource;
  /** 원본 서버가 다른 지역의 거래를 모은 곳 { 원본이 붙인 이름: 실제 지역 } */
  miscoded?: Record<string, string>;
  survey?: OfficialSurvey;
  development: DevelopmentProject[];
  cheongyak: CheongyakItem[];
  weights: WeightRow[];
}

/** hold: 점수가 오래됐거나 잘못 집계돼 의견을 내지 않는다 */
export type GradeKey = 'strong_buy' | 'buy' | 'watch' | 'sell' | 'hold';

export interface RegionQuality {
  /** 원본 점수와 의견을 지금 써도 되는지 */
  reliable: boolean;
  reasons: string[];
  scoreDate: string;
  /** 점수 계산 때 센 개발호재 건수 (없으면 null) */
  devCounted: number | null;
  /** 중복을 합친 고유 사업 수 */
  devUnique: number;
  devInflated: boolean;
  /** 점수에 들어간 거래가 실제로는 어느 지역 것이었는지. 제대로 모았으면 null */
  tradesFrom: string | null;
  /** 월간 시세의 마지막 달 (YYYY-MM) */
  month: string;
  monthlyStale: boolean;
}

export type MetricKey =
  | 'score'
  | 'price'
  | 'jeonse'
  | 'momentum'
  | 'volume'
  | 'development';

export type BuildingColorMode = 'architectural' | 'heatmap';
export type TimeOfDay = 'day' | 'sunset' | 'night';

export interface EnrichedRegion {
  region: string;
  shortName: string;
  province: string;
  code: string;
  lng: number;
  lat: number;
  baseScore: number | null;
  score: number | null;
  quality: RegionQuality;
  scoreDelta: number;
  /** 모든 지역 점수를 믿을 수 있을 때만 있다 */
  rank: number | null;
  gradeRaw: string;
  gradeKey: GradeKey;
  gradeLabel: string;
  factors: Record<string, RawFactor>;
  version: string;
  scoredAt: string;
  monthlyLatest: MonthlyStat | null;
  monthlyHistory: MonthlyStat[];
  /** 마지막 달의 거래가 덜 모였는지 */
  monthlyPartial: boolean;
  priceChange6m: number | null;
  devProjects: DevelopmentProject[];
  devCount: number;
  devImpactSum: number;
  cheongyakItems: CheongyakItem[];
  /** 아래 값은 자료에 없으면 null 이다. 0 이나 평균으로 채우지 않는다. */
  avgPrice: number | null;
  jeonseRate: number | null;
  tradeCount: number | null;
  momentumPct: number | null;
}

export interface CameraPreset {
  id: string;
  label: string;
  center: [number, number];
  zoom: number;
  pitch: number;
  bearing: number;
}

export interface CorridorDef {
  id: string;
  name: string;
  color: string;
  status: string;
  stops: { name: string; lng: number; lat: number }[];
}

export interface RealAptComplex {
  id: string;
  name: string;
  region: string;
  dong: string;
  lng: number;
  lat: number;
  buildYear: number;
  latestPrice: number;
  latestArea: number | null;
  latestDate: string;
  avgPrice: number;
  tradeCount: number;
  /** 공식 파일로 새로 계산했는지. 아니면 앞 집계 그대로다 */
  fresh: boolean;
  /** 앞 집계를 둔 채 최근 거래만 공식 파일에서 옮겼는지 */
  latestMoved: boolean;
  /** 새로 계산하지 않은 이유. 공식 파일이 아직 없는 지역은 빈칸 */
  keptWhy: string;
  /** 같은 동·같은 이름의 여러 단지 거래가 이 한 줄에 섞여 있으면 그 단지 수, 아니면 0 */
  mixedCount: number;
  /** 주소록에서 개별 단지로 확인됐는지. shared 는 다른 단지와 주소를 함께 쓰는 곳 */
  standing: 'individual' | 'shared' | 'unresolved';
  /** 같은 동·같은 이름의 공식 단지 수. 겹치지 않으면 0 */
  sameName: number;
  /** 전세 거래는 원자료에 없으면 null (원자료는 0 으로 적혀 있다) */
  jeonse: number | null;
  /** 동 단위 추정 좌표로라도 지도에 찍을 수 있는지. 단지의 확정 위치라는 뜻은 아니다. */
  coordUsable: boolean;
}

export interface LayerToggles {
  buildings3d: boolean;
  allApts: boolean;
  towers: boolean;
  boundaries: boolean;
  gtxArcs: boolean;
  complexPins: boolean;
  schools: boolean;
  transit: boolean;
  parks: boolean;
  retail: boolean;
  hospitals: boolean;
  culture: boolean;
  jobHubs: boolean;
  satellite: boolean;
  orbit: boolean;
}

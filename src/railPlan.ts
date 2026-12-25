/**
 * 제1차 철도지하화통합개발 종합계획의 12곳. 광역교통시행계획(planProjects.ts)과는 근거 법도 단계도 다른 계획이라 따로 두고 수를 섞지 않는다.
 * 원문 5~7쪽 표의 값을 그대로 옮겼다. 4쪽 위치도와 표 옆 그림은 개략도라 노선·점·좌표로 옮기지 않는다.
 * 원문의 글은 tests/fixtures/rail1-p1-2-5-7.txt.
 */
import type { PlanZone } from './planProjects';

export const RAIL_PLAN = {
  title: '제1차 철도지하화통합개발 종합계획',
  announcedOn: '2026-12-22', checkedOn: '2026-12-25',
  /** 원문 1쪽: '12월 23일 고시한다'. 고시문 원문은 열리지 않아 실제 고시는 확인하지 못했다 */
  noticePlannedOn: '2026-12-23',
  url: 'https://eiec.kdi.re.kr/policy/materialView.do?num=291812&pg=&pp=&topic=L', urlLabel: 'KDI 경제정책자료 (국토교통부 보도자료 첨부)',
  pages: 7, sha256: '6d05793b39a089ca47c1b06bba12b91268465eb3e7d16bc239172dd4d92959e5',
  /** 원문 1쪽이 적은 합계. 아래 줄을 더한 값이 아니다 */
  stated: { page: 1, sites: 12, km: 122.4, area: 792, cost: 53.6 },
} as const;

export type RailStage = 'basic' | 'prestudy' | 'conditional';
export interface RailSite {
  id: string;
  /** basic 선도사업, 기본계획 수립 중 / prestudy 신규, 사전타당성조사 전 / conditional 조건부 선정 */
  stage: RailStage;
  zone: PlanZone;
  /** 원문 제목의 지역 / 노선 / 이름 */
  where: string; line: string; name: string;
  /** 원문 '구간' */
  section: string; spots: number;
  method: '지하화' | '데크화';
  /** km · 만㎡ · 조원(추정) */
  km: number; area: number; cost: number;
  note: string | null;
  page: 5 | 6 | 7;
  /** 원문에 적힌 시. 역 이름으로 구를 짐작하지 않는다 */
  areas: readonly string[];
}

const S = (id: string, stage: RailStage, zone: PlanZone, page: RailSite['page'], [where, line, name]: [string, string, string], section: string, spots: number, km: number, method: RailSite['method'], area: number, cost: number, areas: readonly string[], note: string | null = null): RailSite =>
  ({ id: `rail1:${id}`, stage, zone, page, where, line, name, section, spots, km, method, area, cost, areas, note });

export const RAIL_SITES: readonly RailSite[] = [
  S('busan-stn', 'basic', '부산·울산권', 5, ['부산', '경부선', '부산역~부산진역'], '부산역~부산진역', 2, 2.8, '데크화', 37.0, 1.8, ['부산광역시'], '부산진CY는 부산신항으로 이전, 부산역 일반철도 기능은 부전역으로 이전 등 시설 재배치'),
  S('daejeon-yard', 'basic', '대전권', 5, ['대전', '경부선', '대전조차장'], '대전조차장', 1, 2.4, '데크화', 37.8, 1.5, ['대전광역시'], '대전조차장을 대전차량기술단 인근으로 이전 등 시설 재배치'),
  S('ansan', 'basic', '수도권', 5, ['경기 안산', '안산선', '초지역~중앙역'], '초지역~중앙역', 3, 5.1, '지하화', 71.2, 1.8, ['경기도 안산시'], '3개 역사를 도로(광덕4로) 하부로 지하화'),
  S('seoul-geumcheon', 'prestudy', '수도권', 6, ['서울', '경부선', '서울역~금천구청역'], '서울역~금천구청역', 18, 34.7, '지하화', 185.9, 17.2, ['서울특별시']),
  S('seobinggo-dobongsan', 'prestudy', '수도권', 6, ['서울', '경원선', '서빙고역~도봉산역'], '서빙고역~도봉산역', 21, 32.9, '지하화', 107.8, 11.9, ['서울특별시']),
  S('gwangju-stn', 'prestudy', '광주권', 6, ['전남광주', '광주선', '광주역'], '광주역', 1, 2.1, '지하화', 16.2, 1.2, ['전남광주']),
  S('gupo-gaya', 'prestudy', '부산·울산권', 6, ['부산', '경부선', '구포~가야차량기지'], '구포역~가야차량기지', 1, 8.9, '지하화', 56.6, 1.5, ['부산광역시']),
  S('onsu-incheon', 'prestudy', '수도권', 7, ['인천·경기 부천', '경인선', '온수역~인천역'], '온수역~인천역', 17, 22.8, '지하화', 169.7, 10.8, ['인천광역시', '경기도 부천시']),
  S('daejeon-stn', 'prestudy', '대전권', 7, ['대전', '경부선', '대전역'], '대전역', 1, 0.4, '데크화', 11.5, 0.5, ['대전광역시']),
  S('seojeongni', 'prestudy', '수도권', 7, ['경기 평택', '경부선', '서정리역'], '서정리역', 1, 0.3, '데크화', 3.3, 0.1, ['경기도 평택시']),
  S('seoksu-myeonghak', 'conditional', '수도권', 7, ['경기 안양', '경부선', '석수역~명학역'], '석수역~명학역', 3, 7.5, '지하화', 48.4, 3.1, ['경기도 안양시']),
  S('unjeong', 'conditional', '수도권', 7, ['경기 파주', '경의선', '운정역'], '운정역', 1, 2.5, '지하화', 46.6, 2.2, ['경기도 파주시']),
];

/** 광역교통계획의 '대전역 환승센터' 같은 줄과 헷갈리지 않게 노선과 방식을 이름에 붙인다 */
export const railTitle = (s: RailSite): string => `${s.name} ${s.method} (${s.line})`;

/** 카드·상세에 적는 단계와 다음 절차. 원문 2쪽의 말만 쓴다 */
export const RAIL_STAGES: Record<RailStage, { label: string; kind: string; now: string; next: string; meaning: string }> = {
  basic: { label: '기본계획 수립 중', kind: '선도사업', now: '기본계획 수립 중', next: '2027년 공공기관 예비타당성조사 착수 계획', meaning: '철도 지하화 선도사업. 기본계획을 세우는 중이고 착공한 것이 아닙니다' },
  prestudy: { label: '사전조사 전', kind: '신규사업', now: '종합계획에 신규 반영', next: '계획 보완과 사전타당성조사를 거쳐 기본계획 수립 예정. 날짜는 원문에 없음', meaning: '철도 지하화 신규사업. 사전타당성조사와 기본계획이 모두 남았습니다' },
  conditional: { label: '조건부 반영', kind: '신규사업 · 조건부', now: '조건부 선정', next: '고시 후 2년 안에 재무성 개선 등 사업계획을 조정한 뒤 사전타당성조사 착수 계획', meaning: '철도 지하화 신규사업 중 조건부. 사업계획을 먼저 고쳐야 사전타당성조사로 갑니다' },
};

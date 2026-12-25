/**
 * 자료 출처와 이용 조건. 공식 페이지에 적힌 말을 옮긴 것이며 법률 검토가 아니다.
 * listed 는 페이지에 적힌 조건, rights 는 이 프로젝트가 확인한 정도다. 어느 것도 판매 가능하다는 뜻이 아니다.
 */
export const REGISTRY_VERSION = '1.4.0';
/** 아래 페이지를 직접 읽은 날 */
export const CHECKED_ON = '2026-12-25';
export const SOURCE = Object.freeze({ sale: 'seoul:OA-21275', rent: 'seoul:OA-21276', official: 'data.go.kr:15106861' } as const);
/** 분석이 받아들이는 자료의 판. 자료를 새로 받으면 여기도 함께 바꾼다(다르면 단위 시험이 막는다) */
export const EDITION = Object.freeze({ window: Object.freeze({ from: '2025-11-01', to: '2026-10-31' }), dealsAsof: '2026-12-24', officialAsof: '2026-08-31' });

/** listed-open 페이지에 '제한 없음'으로 적힘(제3자 권리는 따로 확인해야 함) / conditional 지켜야 할 조건이 있음 / unverified 확인하지 못함 */
export type Rights = 'listed-open' | 'conditional' | 'unverified';
export interface SourceEntry {
  id: string; name: string; publisher: string; url: string;
  /** 이 앱이 쓰는 판의 기준일. 쓰지 않으면 null */
  asof: string | null;
  /** engine 분석 모듈의 값 / app 화면에만 / candidate 아직 쓰지 않음 */
  use: 'engine' | 'app' | 'candidate';
  scope: string; listed: string; licenseUrl: string | null; /** 기계가 읽는 공식 목록 */ catalogUrl?: string; rights: Rights; note: string;
}

const OPEN = '이용허락범위 제한 없음', POLICY = 'https://www.data.go.kr/ugs/selectPortalPolicyView.do';
const THIRD = '저작권 등 제3자 권리가 든 자료는 권리자의 허락이 따로 필요하다고 포털 정책에 적혀 있음';
const go = (id: string, name: string, publisher: string, kind: 'fileData' | 'openapi', asof: string | null, use: SourceEntry['use'], scope: string, note = THIRD): SourceEntry =>
  ({ id: `data.go.kr:${id}`, name, publisher, url: `https://www.data.go.kr/data/${id}/${kind}.do`, asof, use, scope, listed: OPEN, licenseUrl: POLICY, catalogUrl: `https://www.data.go.kr/catalog/${id}/${kind}.json`, rights: 'listed-open', note });
const seoul = (id: string, name: string, asof: string, use: SourceEntry['use'], scope: string): SourceEntry =>
  ({ id: `seoul:${id}`, name, publisher: '서울특별시', url: `https://data.seoul.go.kr/dataList/${id}/S/1/datasetView.do`, asof, use, scope, listed: `${OPEN} · 제3저작권자 없음`, licenseUrl: null, rights: 'listed-open', note: '페이지에 적힌 조건만 옮김' });

export const SOURCES: readonly Readonly<SourceEntry>[] = Object.freeze([
  seoul('OA-21275', '서울시 부동산 실거래가 정보', EDITION.dealsAsof, 'engine', '서울 아파트 매매. 면적별 건수와 합계'),
  seoul('OA-21276', '서울시 부동산 전월세가 정보', EDITION.dealsAsof, 'engine', '서울 아파트 전세. 면적별 건수와 합계'),
  go('15106861', '한국부동산원 공동주택 단지 식별정보 기본정보', '한국부동산원', 'fileData', EDITION.officialAsof, 'engine', '단지고유번호, 세대수, 동수, 사용승인일, 주소'),
  go('15106867', '한국부동산원 공동주택 단지 식별정보 단지명 이력정보', '한국부동산원', 'fileData', EDITION.officialAsof, 'engine', '바뀐 단지명을 공식 번호에 잇는 데'),
  seoul('OA-15818', '서울시 공동주택 아파트 정보', '2026-12-24', 'app', '서울 단지 개별 좌표와 일부 주소'),
  go('15126469', '국토교통부 아파트 매매 실거래가 자료', '국토교통부', 'openapi', null, 'candidate', '전국 매매. 경기·인천을 새로 받을 때의 후보', `지금 값에 쓰지 않음. ${THIRD}`),
  go('15126474', '국토교통부 아파트 전월세 실거래가 자료', '국토교통부', 'openapi', null, 'candidate', '전국 전월세. 경기·인천을 새로 받을 때의 후보', `지금 값에 쓰지 않음. ${THIRD}`),
  go('3050988', '국토교통부 실거래가 정보(내려받는 파일)', '국토교통부', 'fileData', null, 'candidate', '전국 매매·전월세 묶음 파일', `지금 값에 쓰지 않음. ${THIRD}`),
  { id: 'molit:plan5', name: "제5차 대도시권 광역교통시행계획('26~'30) 보도자료", publisher: '국토교통부 대도시권광역교통위원회', url: 'https://eiec.kdi.re.kr/policy/materialView.do?num=291871&pg=&pp=40&topic=P', asof: '2026-12-22', use: 'app', scope: '여섯 권역 신규·추가검토 사업의 이름과 구간(5~8쪽). 계속사업 없음. 분석 모듈에 넣지 않음', listed: '확인하지 않음', licenseUrl: null, rights: 'unverified', note: '이름·구간·주석만 옮기고 계획도 그림은 싣지 않음' },
  { id: 'molit:rail1', name: '제1차 철도지하화통합개발 종합계획 보도자료', publisher: '국토교통부 철도건설과', url: 'https://eiec.kdi.re.kr/policy/materialView.do?num=291812&pg=&pp=&topic=L', asof: '2026-12-22', use: 'app', scope: '12곳의 구간·방식·연장·면적·추정 사업비. 분석 모듈에 넣지 않음', listed: '확인하지 않음', licenseUrl: null, rights: 'unverified', note: '표의 글만 옮기고 위치도 그림은 싣지 않음. 고시문 원문은 확인하지 못함' },
  { id: 'osm', name: 'OpenStreetMap', publisher: 'OpenStreetMap 기여자', url: 'https://www.openstreetmap.org/copyright', asof: null, use: 'app', scope: '지도와 주변 시설. 분석 모듈과 섞지 않는 별도 층', listed: 'ODbL 1.0', licenseUrl: 'https://opendatacommons.org/licenses/odbl/', rights: 'conditional', note: '출처 표시 필요. 고치거나 덧붙인 데이터베이스를 공개하면 같은 조건으로 나눠야 함' },
  { id: 'openfreemap', name: 'OpenFreeMap 타일', publisher: 'OpenFreeMap', url: 'https://openfreemap.org/', asof: null, use: 'app', scope: '지도 타일 전송', listed: '확인하지 않음', licenseUrl: null, rights: 'unverified', note: '자료(ODbL)와 별개로 타일 서비스 약관이 있음' },
  { id: 'local-gov', name: '부평·서해·고양·성남·수원·의왕 공동주택 현황', publisher: '각 시·구', url: 'https://www.data.go.kr/', asof: null, use: 'app', scope: '경기·인천 일부 주소. 파일마다 기준일이 다름', listed: '확인하지 않음', licenseUrl: null, rights: 'unverified', note: '파일마다 따로 확인해야 함' },
  { id: 'legacy-snapshot', name: '원본 앱의 멈춘 집계', publisher: '개인 프로젝트', url: 'https://kr-realestate-3d.joark-stock.workers.dev/', asof: null, use: 'app', scope: '경기·인천 과거 거래, 지역 지표. 분석 모듈에서는 stale 로 막음', listed: '확인하지 않음', licenseUrl: null, rights: 'unverified', note: '원자료별 권리를 다시 확인해야 함' },
  { id: 'kakao', name: '카카오맵 로드뷰·장소 검색', publisher: '카카오', url: 'https://apis.map.kakao.com/', asof: null, use: 'app', scope: '외관 사진, 위치 확인', listed: '확인하지 않음', licenseUrl: null, rights: 'unverified', note: '약관 검토 필요. 분석 모듈에 넣지 않음' },
].map((s) => Object.freeze(s as SourceEntry)));
export const sourceOf = (id: string): Readonly<SourceEntry> | undefined => SOURCES.find((s) => s.id === id);

/**
 * 제5차 대도시권 광역교통시행계획('26~'30) 최종본 5~8쪽의 신규사업과 추가검토사업만 옮긴 것. 계속사업은 없다.
 * 이름·노선·주석은 원문 그대로다(물결표 모양만 ~ 로 통일). 원문에 없는 일정·역 위치·노선 모양·거리·효과는 적지 않는다.
 * 12월 8일 공청회안이 아니라 12월 22일 의결된 19쪽 첨부를 옮겼다. 원문의 표는 tests/fixtures/plan5-*.txt.
 */
import type { Development } from './developments';
import { regionBelongs } from './developments';
import { RAIL_STAGES, type RailStage } from './railPlan';

export const PLAN = {
  title: "제5차 대도시권 광역교통시행계획('26~'30)",
  adoptedOn: '2026-12-22', checkedOn: '2026-12-25',
  /** 원문 4쪽: 고시 '예정'일. 고시됐는지는 확인하지 않았다 */
  gazettePlannedOn: '2026-12-29',
  url: 'https://eiec.kdi.re.kr/policy/materialView.do?num=291871&pg=&pp=40&topic=P', urlLabel: 'KDI 경제정책자료 (국토교통부 보도자료 첨부)',
  pages: 19, sha256: '12460760bdacf14266bf1d5f0abbc2418e6c5402494dbed000fd82c586191f04',
  /** 원문 3쪽의 전국 합계. 아래 목록을 센 수가 아니다 */
  nation: { page: 3, total: 178, byKind: { 광역철도: 65, 광역도로: 28, 광역BRT: 12, 환승센터: 50, 환승주차장: 11, 공영차고지: 12 }, cost: '149.1조원', treasury: '55.4조원', treasuryTo2030: '10.3조원' },
} as const;

export type PlanKind = '광역철도' | '광역도로' | '광역BRT' | '환승센터' | '환승주차장' | '공영차고지';
/** 원문의 여섯 권역 */
export const PLAN_ZONES = ['수도권', '부산·울산권', '대구권', '광주권', '대전권', '전주권'] as const;
export type PlanZone = (typeof PLAN_ZONES)[number];
export interface PlanProject {
  id: string;
  /** adopted 시행계획의 신규사업 / review 추가검토사업(확정된 사업이 아님) */
  stage: 'adopted' | 'review';
  zone: PlanZone; kind: PlanKind; name: string;
  /** 원문 괄호 안의 구간. 없으면 null */
  route: string | null;
  page: 5 | 6 | 7 | 8;
  /** 원문 주석 */
  note: string | null;
  /** 이름이나 구간에 시·군·구 이름이 그대로 적힌 곳만. 역 이름으로 짐작하지 않는다 */
  areas: readonly string[];
  /** 이름이 비슷해 헷갈리는 기존 항목 (developmentFacts 의 id) */
  unlike?: string;
}

const P = (id: string, stage: PlanProject['stage'], kind: PlanKind, page: PlanProject['page'], name: string, route: string | null = null, areas: readonly string[] = [], note: string | null = null, unlike?: string): PlanProject =>
  ({ id: `plan5:${id}`, zone: '수도권', stage, kind, name, route, page, note, areas, ...(unlike && { unlike }) });
const G = '경기도 ', GTX = '수도권 광역급행철도';

const CAPITAL: readonly PlanProject[] = [
  P('gyeonggi-south', 'adopted', '광역철도', 5, '경기남부광역철도', '서울~화성', ['서울특별시', `${G}화성시`]),
  P('gtx-t2-gyosan-janggi-wonju', 'adopted', '광역철도', 5, GTX, '인천국제공항T2~교산, 장기~원주'),
  P('goyang-eunpyeong-ilsan', 'adopted', '광역철도', 5, '고양은평선 일산 연장', '고양시청~식사', [`${G}고양시`]),
  P('gtx-t2-deokso', 'adopted', '광역철도', 5, GTX, '인천국제공항T2~덕소'),
  P('gwangmyeong-siheung', 'adopted', '광역철도', 5, '광명시흥선', '광명~서울', [`${G}광명시`, '서울특별시'], '국비 투입 없이 광명시흥 공공주택지구 광역교통개선대책 사업비로 시행하며, 광역교통개선대책에서 서울시 종점부, 사업 유형 등 시행방식, 사업 시행주체 등 구체적인 사업계획을 확정 후 추진'),
  P('gtx-gyosan-wangsuk2', 'adopted', '광역철도', 5, GTX, '교산~왕숙2'),
  P('byeollae-uijeongbu', 'adopted', '광역철도', 5, '별내선 의정부 연장', '별내별가람역~의정부역', [`${G}의정부시`]),
  P('wirye-gwacheon-uiwang', 'adopted', '광역철도', 5, '위례~과천선 의왕 연장', '과천~의왕', [`${G}과천시`, `${G}의왕시`]),
  P('line2-sinjeong-gimpo', 'adopted', '광역철도', 5, '서울2호선 신정지선 김포 연장', '양천~김포', ['서울특별시 양천구', `${G}김포시`], '구체적인 노선안 및 차량기지 이전 위치에 대해 지방정부 등 관계기관 간 협의를 완료한 이후 타당성 분석 등 관련 절차를 거쳐 추진'),
  P('wirye-sinsa-hanam', 'adopted', '광역철도', 5, '위례신사선 하남 연장', '위례~감일', [`${G}하남시`]),
  P('line6-namyangju', 'adopted', '광역철도', 5, '서울6호선 남양주 연장', '신내~와부', [`${G}남양주시`]),
  P('road-nowon-namyangju', 'adopted', '광역도로', 5, '노원~남양주', '서울특별시 노원구 하계동 ~ 경기도 남양주시 별내동', ['서울특별시 노원구', `${G}남양주시`]),
  ...([['guil', '구일역 환승센터'], ['uiwang-stn', '의왕역 환승센터'], ['daewang-pangyo', '대왕판교IC 복합환승센터'], ['jukjeon', '죽전휴게소 복합환승센터'], ['seongnam-stn', '성남역 복합환승센터'], ['pyeongtaek', '평택역 환승센터'], ['songsan', '송산그린시티 환승센터'], ['hanam-dream', '하남드림 환승센터'], ['yongsan-stn', '용산역 환승센터', 'yongsan-ibd']] as const)
    .map(([id, name, unlike]) => P(`hub-${id}`, 'adopted', '환승센터', 6, name, null, [], null, unlike)),
  ...([['gyeonggi-gwangju', '경기광주역 환승주차장'], ['eocheon', '어천역 환승주차장'], ['seryu', '세류역 환승주차장'], ['choji', '초지역 환승주차장'], ['sejong-tomb', '세종대왕릉역 환승주차장'], ['hyangnam', '향남역 환승주차장'], ['soheul', '소흘역 환승주차장'], ['hwaseong-hall', '화성시청역 환승주차장'], ['yangju', '양주역 환승주차장']] as const)
    .map(([id, name]) => P(`park-${id}`, 'adopted', '환승주차장', 6, name)),
  P('r-guro-pyeongchang', 'review', '광역철도', 5, '경인구로선 평창동 연장'),
  P('r-sinansan-daebudo', 'review', '광역철도', 5, '신안산선 대부도 연장', null, [], null, 'sinansan-line'),
  P('r-daejang-cheongna', 'review', '광역철도', 5, '대장홍대선 청라 연장', null, [], '대장홍대선 사업과의 연계성을 고려하여 관계 지방정부 및 민간사업자 등과 협의를 거쳐 최적 대안으로 추진'),
  P('r-sincheon-sillim', 'review', '광역철도', 5, '신천신림선'),
  P('r-seobu-anyang', 'review', '광역철도', 5, '서울 서부선 안양 연장', null, [`${G}안양시`]),
  P('r-wirye-gwacheon-songpa', 'review', '광역철도', 5, '위례과천선 송파 연장', null, ['서울특별시 송파구']),
  P('r-line3-yangju', 'review', '광역철도', 5, '서울3호선 양주 연장', null, [`${G}양주시`]),
  P('r-wirye-gwacheon-anyang', 'review', '광역철도', 5, '위례과천선 안양 연장', null, [`${G}안양시`]),
  P('r-songpa-hanam-namyangju', 'review', '광역철도', 5, '송파하남선 남양주 연장', null, [`${G}남양주시`]),
  P('r-wirye-munsan', 'review', '광역철도', 5, '위례문산선'),
  P('r-sungui-songu', 'review', '광역철도', 5, '숭의송우선'),
  P('r-tongil', 'review', '광역철도', 5, '통일로선'),
  P('r-sinbundang-gunpo', 'review', '광역철도', 5, '신분당선 군포안산의왕 연장', null, [`${G}군포시`, `${G}안산시`, `${G}의왕시`]),
  P('r-hub-gwacheon-gov', 'review', '환승센터', 6, '정부과천청사역 환승센터'),
];

/** 6~8쪽 비수도권. 광역시는 이름만 적고 구 단위로 넓혀 붙이지 않는다 */
const BU = '부산·울산권', DG = '대구권', GJ = '광주권', DJ = '대전권', JJ = '전주권';
const CW = '경남 창원시', JH = '경남 창원시 진해구', WJ = '전북 완주군', WS = '전북 전주시 완산구';
const R = (zone: PlanZone, id: string, stage: PlanProject['stage'], kind: PlanKind, page: 6 | 7 | 8, name: string, route: string | null = null, areas: readonly string[] = [], note: string | null = null): PlanProject =>
  ({ ...P(id, stage, kind, page, name, route, areas, note), zone });

const REGIONAL: readonly PlanProject[] = [
  R(BU, 'gadeok-taehwagang', 'adopted', '광역철도', 6, '가덕도신공항~태화강 광역철도', '가덕도신공항~태화강', [], '사업 시행주체, 운영계획 등에 대해 관계기관과 협의하여 확정 후 추진'),
  R(BU, 'noksan-jinhae', 'adopted', '광역철도', 6, '녹산진해선', '녹산~진해', [JH]),
  R(BU, 'ulsan-ahwa', 'adopted', '광역철도', 6, '울산권 광역철도', '북울산~아화'),
  R(BU, 'road-geumgok-yangsan', 'adopted', '광역도로', 6, '금곡~양산시계', '부산 금곡동~양산 동면', ['부산광역시', '경남 양산시']),
  R(BU, 'brt-jinhae-sinho', 'adopted', '광역BRT', 6, '진해~신호 BRT', '창원 용원삼거리~부산 신호대교', [JH, '부산광역시']),
  R(BU, 'brt-changwon-jinhae', 'adopted', '광역BRT', 6, '창원~진해 BRT', '창원 가음정사거리~부산 신항입구교차로', [CW, JH, '부산광역시']),
  R(BU, 'hub-geoje-stn', 'adopted', '환승센터', 6, '거제역 복합환승센터'),
  R(BU, 'hub-taehwagang', 'adopted', '환승센터', 6, '태화강역 복합환승센터'),
  R(BU, 'hub-nopo', 'adopted', '환승센터', 6, '노포터미널 복합환승센터'),
  R(BU, 'hub-hadan', 'adopted', '환승센터', 6, '하단역 환승센터'),
  R(BU, 'hub-bujeon', 'adopted', '환승센터', 6, '부전역 복합환승센터'),
  R(BU, 'depot-donggimhae', 'adopted', '공영차고지', 6, '동김해IC 화물자동차 공영차고지'),
  R(BU, 'depot-buwon', 'adopted', '공영차고지', 6, '부원동 화물자동차 공영차고지'),
  R(BU, 'depot-miryang', 'adopted', '공영차고지', 6, '밀양시 화물자동차 공영차고지', null, ['경남 밀양시']),
  R(BU, 'depot-jinhae-east', 'adopted', '공영차고지', 6, '진해 동부권 화물자동차 공영차고지', null, [JH]),
  R(BU, 'r-ulsan-gyeongju', 'review', '광역철도', 7, '울산~경주 광역철도', null, ['울산광역시', '경북 경주시']),
  R(BU, 'r-hub-sinbok', 'review', '환승센터', 7, '신복교차로 복합환승센터'),
  R(DG, 'daegu-loop', 'adopted', '광역철도', 7, '대구1,2호선 순환선', '영남대~와촌'),
  { ...R(DG, 'daegu1-yeongcheon', 'adopted', '광역철도', 7, '대구1호선 영천(도심) 연장', '금호~동부', ['경북 영천시']), unlike: 'daegu-line1-ext' },
  R(DG, 'dgb-andong', 'adopted', '광역철도', 7, '대구경북 광역철도 안동 연장', '의성~안동', ['경북 의성군', '경북 안동시']),
  R(DG, 'new-airport-loop', 'adopted', '광역철도', 7, '통합신공항 순환 광역철도', '서대구~신공항~의성~서대구', ['경북 의성군']),
  R(DG, 'road-nobyeon-oksan', 'adopted', '광역도로', 7, '대구 노변~옥산', '대구 수성구 노변동~경산시 옥산동', ['대구광역시 수성구', '경북 경산시']),
  R(DG, 'hub-yeongcheon-stn', 'adopted', '환승센터', 7, '영천역 환승센터'),
  R(DG, 'r-daegu-pohang', 'review', '광역철도', 7, '대구권 광역철도 포항 연장', null, ['경북 포항시']),
  R(DG, 'r-daegu-cheongdo', 'review', '광역철도', 7, '대구권 광역철도 청도 연장', null, ['경북 청도군']),
  R(GJ, 'gwangju-hwasun', 'adopted', '광역철도', 7, '광주~화순 광역철도', '소태~화순', ['광주광역시', '전남 화순군'], '광주도시철도 1호선을 직결 연장하는 광역철도 사업으로 추진'),
  R(GJ, 'road-imgok-hwangnyong', 'adopted', '광역도로', 7, '광주 임곡~장성 황룡', '광산구 임곡동~장성군 황룡면', ['광주광역시 광산구', '전남 장성군']),
  R(DJ, 'cctx-seodaejeon', 'adopted', '광역철도', 8, '충청권 광역급행철도 서대전 연장', '대전(정부대전청사)~서대전역', ['대전광역시']),
  R(DJ, 'road-gyeryong', 'adopted', '광역도로', 8, '계룡대로~국도1호선', '계룡시 금암동~대전시 송정동', ['충남 계룡시', '대전광역시']),
  R(DJ, 'brt-sejong-osong', 'adopted', '광역BRT', 8, '세종~오송 BRT', '세종시외버스터미널~오송역', ['세종특별자치시']),
  R(DJ, 'brt-sejong-cheonan2', 'adopted', '광역BRT', 8, '세종~천안 BRT(2단계)', '홍익대입구~KTX천안아산역', ['세종특별자치시', '충남 천안시']),
  R(DJ, 'brt-cheongju-sejong', 'adopted', '광역BRT', 8, '청주 동남~세종 BRT', '청주 동부종점~세종터미널', ['충북 청주시', '세종특별자치시']),
  R(DJ, 'hub-daejeon-stn', 'adopted', '환승센터', 8, '대전역 환승센터'),
  R(DJ, 'hub-seodaejeon-stn', 'adopted', '환승센터', 8, '서대전역 복합환승센터'),
  R(DJ, 'r-cheongju-airport', 'review', '광역철도', 8, '청주공항~신탄진선'),
  R(DJ, 'r-chungcheong-yeongdong', 'review', '광역철도', 8, '충청권 광역철도 영동 연장', null, ['충북 영동군']),
  R(DJ, 'r-cctx-jeungpyeong', 'review', '광역철도', 8, '충청권 광역급행철도 증평 연장', null, ['충북 증평군']),
  R(DJ, 'r-hub-osong', 'review', '환승센터', 8, '오송역 복합환승센터'),
  R(DJ, 'r-hub-okcheon', 'review', '환승센터', 8, '옥천역 환승센터'),
  R(JJ, 'jeonbuk-rail', 'adopted', '광역철도', 8, '전북권 광역철도', '전주~새만금', ['전북 전주시']),
  R(JJ, 'road-samcheon-gui', 'adopted', '광역도로', 8, '전주 삼천~완주 구이', '전주시 완산구 삼천동~완주군 구이면', [WS, WJ]),
  R(JJ, 'road-ecocity-sambong', 'adopted', '광역도로', 8, '전주 에코시티~완주 삼봉지구', '전주시 덕진구 송천동~완주군 삼례읍', ['전북 전주시 덕진구', WJ]),
  R(JJ, 'road-pyeonghwa-gui', 'adopted', '광역도로', 8, '전주 평화~완주 구이', '전주시 완산구 평화동~완주군 구이면', [WS, WJ]),
  R(JJ, 'road-hyoja-iseo', 'adopted', '광역도로', 8, '전주 효자~완주 이서', '전주시 효자동~완주군 이서면', ['전북 전주시', WJ]),
  R(JJ, 'hub-mireuksaji', 'adopted', '환승센터', 8, '익산미륵사지휴게소 환승센터'),
  R(JJ, 'hub-iksan-stn', 'adopted', '환승센터', 8, '익산역 복합환승센터', null, [], "「제4차 환승센터 및 복합환승센터 구축 기본계획('26~'30)」 상 계속사업이나, 전주권의 대도시권 편입으로 인해 광역교통시설로 추가되어 신규사업으로 표기"),
  R(JJ, 'depot-wanju-bongdong', 'adopted', '공영차고지', 8, '완주 봉동 화물자동차 공영차고지', null, [WJ]),
  R(JJ, 'r-hub-namgunsan', 'review', '환승센터', 8, '남군산역 환승센터'),
];

export const PLAN_PROJECTS: readonly PlanProject[] = [...CAPITAL, ...REGIONAL];

/** 화면에 적는 지역 이름. 시·도는 빼고 원문에 있는 말만 남긴다 */
export const areaLabel = (a: string): string => { if (a === '전남광주') return a; const [head, ...rest] = a.split(' '), metro = /광역시|특별시|자치시$/.test(head); return [...(metro ? [head.replace(/(특별자치|특별|광역)시$/, '')] : []), ...rest].join(' '); };
/** 기존 사업 목록의 지역이 속한 권역 */
export const zoneOf = (region: string): PlanZone | null => (/^(서울|경기|인천)/.test(region) ? '수도권' : /^(부산|울산)/.test(region) ? BU : /^대구/.test(region) ? DG : /^광주/.test(region) ? GJ : /^대전/.test(region) ? DJ : null);

export const planTitle = (p: PlanProject): string => (p.route ? `${p.name} (${p.route})` : p.name);
const plain = (s: string) => s.replace(/[\s()·,.]/g, '').replace(/[～∼〜]/g, '~');

/** 같은 사업이 두 번 나오지 않게 한다: 이름과 구간이 모두 같은 줄은 하나로, 이미 사업 목록에 같은 이름이 있으면 뺀다. 이름만 같은 급행철도 세 줄은 구간이 달라 남는다 */
export function distinctPlans(plans: readonly PlanProject[], existing: readonly Pick<Development, 'id' | 'name'>[]): PlanProject[] {
  const seen = new Set(existing.flatMap((d) => [d.id, plain(d.name)]));
  return plans.filter((p) => {
    const k = plain(planTitle(p));
    if (seen.has(k) || seen.has(p.id)) return false;
    seen.add(k).add(p.id);
    return true;
  });
}

/** 시군구 상세에 이어 붙일 사업. 원문에 그 시·군·구 이름이 적힌 것만. 광역시 이름만 적힌 사업은 어느 구인지 몰라 붙이지 않는다(구가 없는 세종은 붙인다) */
export const plansIn = <T extends { areas: readonly string[] }>(plans: readonly T[], district: string): T[] => plans.filter((p) => p.areas.some((a) => (a.includes(' ') || a === '세종특별자치시') && regionBelongs(district, a)));

export type DevStage = 'underway' | 'adopted' | 'review' | RailStage | 'other';
/** 서로 다른 계획. 수를 섞지 않는다 */
export const PROGRAMS = [['metro', '광역교통계획'], ['rail', '철도 지하화'], ['legacy', '기존 항목']] as const;
export type Program = (typeof PROGRAMS)[number][0];
export const DEV_STAGES: readonly (readonly [DevStage, string, string])[] = [
  ['underway', '공사 중', '공사가 시작된 것이 공식 자료나 보도로 확인된 사업. 모든 구간이 공사 중이라는 뜻도, 개통이나 준공도 아닙니다'],
  ['adopted', '계획 확정', '광역교통시행계획에 신규로 들어간 사업. 착공이나 개통이 정해진 것이 아닙니다'],
  ['review', '추가검토', '여건이 바뀌면 추진을 검토할 사업. 확정된 사업이 아닙니다'],
  ...(['basic', 'prestudy', 'conditional'] as const).map((k) => [k, RAIL_STAGES[k].label, RAIL_STAGES[k].meaning] as const),
  ['other', '그 밖·미확인', '다른 단계이거나 어느 사업인지, 어떤 상태인지 확인하지 못한 항목'],
];

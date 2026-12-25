/**
 * 제5차 대도시권 광역교통시행계획('26~'30) 최종본에서 수도권 신규사업과 추가검토사업만 옮긴 것.
 * 이름·노선·주석은 원문 그대로다(물결표 모양만 ~ 로 통일). 원문에 없는 일정·역 위치·노선 모양·거리·효과는 적지 않는다.
 * 12월 8일 공청회안이 아니라 12월 22일 의결된 19쪽 첨부를 옮겼다. 원문의 표는 tests/fixtures/plan5-p5-6-capital.txt.
 */
import type { Development } from './developments';
import { regionBelongs } from './developments';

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

export type PlanKind = '광역철도' | '광역도로' | '환승센터' | '환승주차장';
export interface PlanProject {
  id: string;
  /** adopted 시행계획의 신규사업 / review 추가검토사업(확정된 사업이 아님) */
  stage: 'adopted' | 'review';
  kind: PlanKind; name: string;
  /** 원문 괄호 안의 구간. 없으면 null */
  route: string | null;
  page: 5 | 6;
  /** 원문 주석 */
  note: string | null;
  /** 이름이나 구간에 시·군·구 이름이 그대로 적힌 곳만. 역 이름으로 짐작하지 않는다 */
  areas: readonly string[];
  /** 이름이 비슷하지만 다른 사업 (developmentFacts 의 id) */
  unlike?: string;
}

const P = (id: string, stage: PlanProject['stage'], kind: PlanKind, page: 5 | 6, name: string, route: string | null = null, areas: readonly string[] = [], note: string | null = null, unlike?: string): PlanProject =>
  ({ id: `plan5:${id}`, stage, kind, name, route, page, note, areas, ...(unlike && { unlike }) });
const G = '경기도 ', GTX = '수도권 광역급행철도';

export const PLAN_PROJECTS: readonly PlanProject[] = [
  P('gyeonggi-south', 'adopted', '광역철도', 5, '경기남부광역철도', '서울~화성', [`${G}화성시`]),
  P('gtx-t2-gyosan-janggi-wonju', 'adopted', '광역철도', 5, GTX, '인천국제공항T2~교산, 장기~원주'),
  P('goyang-eunpyeong-ilsan', 'adopted', '광역철도', 5, '고양은평선 일산 연장', '고양시청~식사', [`${G}고양시`]),
  P('gtx-t2-deokso', 'adopted', '광역철도', 5, GTX, '인천국제공항T2~덕소'),
  P('gwangmyeong-siheung', 'adopted', '광역철도', 5, '광명시흥선', '광명~서울', [`${G}광명시`], '국비 투입 없이 광명시흥 공공주택지구 광역교통개선대책 사업비로 시행하며, 광역교통개선대책에서 서울시 종점부, 사업 유형 등 시행방식, 사업 시행주체 등 구체적인 사업계획을 확정 후 추진'),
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

/** 시군구 상세에 이어 붙일 사업. 원문에 그 시·군·구 이름이 적힌 것만 */
export const plansIn = (plans: readonly PlanProject[], district: string): PlanProject[] => plans.filter((p) => p.areas.some((a) => regionBelongs(district, a)));

export type DevStage = 'underway' | 'adopted' | 'review' | 'other';
export const DEV_STAGES: readonly (readonly [DevStage, string, string])[] = [
  ['underway', '공사 중', '공사가 시작된 것이 보도로 확인된 사업. 개통이나 준공이 아닙니다'],
  ['adopted', '계획 확정', '시행계획에 신규로 들어간 사업. 착공이나 개통이 정해진 것이 아닙니다'],
  ['review', '추가검토', '여건이 바뀌면 추진을 검토할 사업. 확정된 사업이 아닙니다'],
  ['other', '그 밖·미확인', '다른 단계이거나 어느 사업인지, 어떤 상태인지 확인하지 못한 항목'],
];

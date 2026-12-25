/**
 * 원자료(D1 development 표)에는 출처·갱신일이 없어, 공개 자료 원문과 대조한 내용만 따로 적는다.
 * 확인하지 못한 항목은 추정하지 않고 비워 둔다. 고칠 때는 CHECKED_AT 과 sources 를 함께 고친다.
 */
export const CHECKED_AT = '2026-12-25';

export interface DevelopmentFact {
  id: string;
  /** 원자료의 사업 이름 */
  rawName: string;
  name: string;
  /** confirmed: 상태를 원문으로 확인 · partial: 일부만 확인 · unverified: 확인 못 함 */
  level: 'confirmed' | 'partial' | 'unverified';
  status: string;
  schedule: string;
  summary: string;
  /** 상태·일정이 어느 날짜 기준인지 */
  asOf?: string;
  sources: { label: string; url: string; date: string }[];
  /** underway: 공사가 시작된 것을 출처로 확인함. 없으면 '그 밖·미확인' */
  stage?: 'underway';
  /** 노선 개략도 (constants 의 GTX_CORRIDORS id) */
  corridorId?: 'gtx-a' | 'gtx-b' | 'gtx-c';
  /** 원자료 지역 이름보다 좁게 확인된 시군구 */
  area?: string;
  /** 원문에 적힌 소재지 */
  address?: string;
}

export const DEVELOPMENT_FACTS: DevelopmentFact[] = [
  {
    id: 'gtx-a',
    rawName: 'GTX-A 개통',
    name: 'GTX-A',
    level: 'confirmed',
    stage: 'underway',
    status: '삼성역 구간 보강 공사 중 · 전 구간 미연결',
    schedule: '2027년 5~6월쯤 삼성역 무정차 통과로 전 구간 연결 예정. 완전 개통은 2028년 말로 늦어질 가능성이 큼',
    summary: '파주 운정과 화성 동탄을 잇는 수도권 광역급행철도입니다.',
    asOf: '2026-12-21',
    sources: [{ label: '경향신문', url: 'https://www.khan.co.kr/article/202612211724001/', date: '2026-12-21' }],
    corridorId: 'gtx-a',
  },
  {
    id: 'gtx-c',
    rawName: 'GTX-C 개통',
    name: 'GTX-C',
    level: 'confirmed',
    status: '민간투자사업 공사 착수 (2026년 9월 15일). 구간마다 공사가 시작됐는지는 확인되지 않음. 토지 보상계획 공고 (2026년 10월 26일)',
    stage: 'underway',
    schedule: '공사 기간은 착수일부터 60개월, 개통 목표 2031년. 보상은 2027년 5월쯤 마칠 계획',
    summary: '양주 덕정에서 청량리·삼성·양재를 거쳐 수원·상록수로 이어지는 수도권 광역급행철도입니다.',
    asOf: '2026-10-26',
    sources: [
      { label: '대한민국 정책브리핑', url: 'https://www.korea.kr/news/policyNewsView.do?newsId=148971823', date: '2026-09-14' },
      { label: '경기도 보도자료 (착수 뒤 발표, 별도 검토에서 확인)', url: 'https://gnews.gg.go.kr/briefing/brief_gongbo_view.do?BS_CODE=s017&number=71494', date: '2026-09-15' },
      { label: '동대문구 고시 제2026-158호', url: 'https://www.ddm.go.kr/www/selectEminwonWebView.do?key=3291&notAncmtMgtNo=22825&pageIndex=17&pageUnit=10&searchCnd=all', date: '2026-10-26' },
      { label: 'MTN 머니투데이방송', url: 'https://news.mtn.co.kr/article/2026102616115615731', date: '2026-10-26' },
      { label: '시사저널e', url: 'https://www.sisajournal-e.com/news/articleView.html?idxno=423713', date: '2026-09-15' },
    ],
    corridorId: 'gtx-c',
  },
  {
    id: 'yongsan-ibd',
    rawName: '용산국제업무지구',
    name: '용산국제업무지구',
    level: 'confirmed',
    stage: 'underway',
    status: '부지 조성 단계 (2025년 11월 기공 발표)',
    schedule: '2028년 말 부지 조성 완료 예정, 이르면 2030년 입주 시작',
    summary: '용산 철도정비창 일대에 업무·주거·상업 시설을 짓는 복합개발입니다.',
    asOf: '2025-11-17',
    sources: [{ label: '서울시 내 손안에 서울', url: 'https://mediahub.seoul.go.kr/archives/2016210', date: '2025-11-17' }],
    address: '용산구 한강로3가 40-1 일대',
  },
  {
    id: 'sinansan-line',
    rawName: '신안산선 복선전철',
    name: '신안산선 복선전철',
    level: 'confirmed',
    stage: 'underway',
    status: '공사 중 (2026년 9월 말 공정률 75.61%)',
    schedule: '확정된 개통일 없음. 보도는 2028년 개통도 불확실하다고 전함',
    summary: '안산에서 광명을 지나 서울 여의도 방면으로 이어지는 광역철도 사업입니다.',
    asOf: '2026-10-08',
    sources: [{ label: '머니투데이', url: 'https://www.mt.co.kr/estate/2026/10/08/2026100722544643761', date: '2026-10-08' }],
  },
  {
    id: 'bundang-reconstruction',
    rawName: '분당 재건축 선도지구',
    name: '분당 재건축 선도지구',
    level: 'confirmed',
    status: '특별정비구역 지정, 결합개발 3곳 사업시행자 지정',
    schedule: '준공 목표는 확인되지 않음. 보도는 착공까지 3~5년으로 전망',
    summary: '시범·샛별·목련마을 등 분당의 노후 단지를 묶어 다시 짓는 사업입니다. 대상 구역과 그 밖의 단지는 영향이 다릅니다.',
    asOf: '2026-06-29',
    sources: [
      { label: '서울신문', url: 'https://m.go.seoul.co.kr/news/2026/06/29/20260629500027', date: '2026-06-29' },
      { label: '한국경제', url: 'https://www.hankyung.com/amp/202601200340h', date: '2026-01-20' },
    ],
    area: '경기도 성남시 분당구',
  },
  {
    id: 'mapo-renewal',
    rawName: '마포 재정비촉진지구',
    name: '마포 재정비촉진지구',
    level: 'unverified',
    status: '확인되지 않음',
    schedule: '확인되지 않음',
    summary: '원자료 이름만으로는 마포구의 어느 구역인지 알 수 없습니다. 구역마다 진행 단계가 다릅니다.',
    sources: [],
  },
  {
    id: 'eunpyeong-newtown',
    rawName: '은평뉴타운 마무리',
    name: '은평뉴타운 마무리',
    level: 'unverified',
    status: '확인되지 않음',
    schedule: '확인되지 않음',
    summary: '원자료에는 2026년 완료로 적혀 있으나, 이를 뒷받침하는 공개 자료를 찾지 못했습니다.',
    sources: [],
  },
  {
    id: 'suwon-dangsu',
    rawName: '수원 당수지구 개발',
    name: '수원 당수지구',
    level: 'partial',
    status: '현재 진행 상태는 확인되지 않음',
    schedule: '당수2지구의 2023년 계획은 2026년 12월까지 (당시 계획 기준)',
    summary: '수원시 권선구 당수동 일대의 공공주택지구입니다. 원자료가 당수지구와 당수2지구 중 어느 쪽인지는 적혀 있지 않습니다.',
    asOf: '2023-06-20',
    sources: [{ label: '국토교통부 보도자료(KB의 생각)', url: 'https://kbthink.com/main/real-estate/government-policy/molit-press/molit-press-230620.html', date: '2023-06-20' }],
    area: '경기도 수원시 권선구',
    address: '수원시 권선구 당수동 일원',
  },
  {
    id: 'busan-gtx-b',
    rawName: '부산 GTX-B',
    name: '부산 GTX-B (원자료 이름)',
    level: 'unverified',
    status: '이 이름의 사업은 확인되지 않음',
    schedule: '확인되지 않음',
    summary:
      '인천 송도와 마석을 잇는 수도권 GTX-B와는 다른 항목입니다. 부산에서 추진하는 급행철도는 부산형 급행철도(BuTX)이며, 원자료가 이 사업을 뜻하는지는 알 수 없습니다.',
    sources: [
      { label: '세계일보 (BuTX 참고)', url: 'https://www.segye.com/newsView/20260628507674', date: '2026-06-28' },
      { label: '뉴시스 (BuTX 참고)', url: 'https://www.newsis.com/view/NISX20251001_0003352130', date: '2025-10-01' },
    ],
  },
  {
    id: 'daejeon-line2',
    rawName: '대전 도시철도 2호선',
    name: '대전 도시철도 2호선 (트램)',
    level: 'confirmed',
    stage: 'underway',
    status: '공사 중 (2026년 9월 말 공정률 10.53%)',
    schedule: '개통 목표가 2028년 말에서 2030년 하반기로 늦춰짐',
    summary: '대전 도심 38.8km를 순환하는 노면전차 사업입니다.',
    asOf: '2026-10-28',
    sources: [{ label: '경향신문', url: 'https://khan.co.kr/article/202610281625001', date: '2026-10-28' }],
  },
  {
    id: 'gwanak-housing',
    rawName: '관악구 주거환경개선',
    name: '관악구 주거환경개선',
    level: 'partial',
    status: '구역마다 다름 (단일 사업이 아님)',
    schedule: '확인되지 않음',
    summary: '관악구에는 주거환경개선 구역이 여러 곳 있습니다. 원자료가 어느 구역인지는 적혀 있지 않습니다.',
    asOf: '2025-06-05',
    sources: [{ label: '서울시 주택분야 누리집', url: 'https://news.seoul.go.kr/citybuild/archives/70543', date: '2025-06-05' }],
  },
  {
    id: 'daegu-line1-ext',
    rawName: '대구 도시철도 1호선 연장',
    name: '대구 도시철도 1호선 연장',
    level: 'partial',
    status: '안심~하양 구간은 2024년 12월 개통. 영천(도심) 연장(금호~동부)은 다른 구간이며 계획 사업으로 따로 실음',
    schedule: '영천 도심 연장의 개통 시점은 확인되지 않음',
    summary: '원자료가 어느 연장 구간인지는 적혀 있지 않습니다.',
    asOf: '2026-12-22',
    sources: [
      { label: '제5차 광역교통시행계획 7쪽 (KDI 경제정책자료)', url: 'https://eiec.kdi.re.kr/policy/materialView.do?num=291871&pg=&pp=40&topic=P', date: '2026-12-22' },
      { label: '매일신문', url: 'https://www.imaeil.com/page/view/2026122209481992059', date: '2026-12-22' },
      { label: '쿠키뉴스', url: 'https://www.kukinews.com/article/view/kuk202412200041', date: '2024-12-20' },
    ],
  },
];

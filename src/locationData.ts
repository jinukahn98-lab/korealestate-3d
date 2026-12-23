export interface JobHub {
  id: string;
  name: string;
  short: string;
  lng: number;
  lat: number;
  tier: 1 | 2;
  note: string;
}

/**
 * Major Korean employment centers (핵심 업무지구) for 직주근접 (job-proximity) scoring.
 */
export const JOB_HUBS: JobHub[] = [
  { id: 'gbd', name: '강남 업무지구 (GBD)', short: '강남·GBD', lng: 127.036, lat: 37.499, tier: 1, note: '테헤란로·삼성역 IT/금융/스타트업 허브' },
  { id: 'cbd', name: '광화문·종로 (CBD)', short: '광화문·CBD', lng: 126.979, lat: 37.569, tier: 1, note: '도심 대기업 본사·금융·행정 중심' },
  { id: 'ybd', name: '여의도 금융지구 (YBD)', short: '여의도·YBD', lng: 126.925, lat: 37.523, tier: 1, note: '증권·자산운용·방송·금융 허브' },
  { id: 'pangyo', name: '판교 테크노밸리', short: '판교TV', lng: 127.107, lat: 37.402, tier: 1, note: '국내 최대 IT·게임·플랫폼 클러스터' },
  { id: 'seongsu', name: '성수·서울숲 IT', short: '성수IT', lng: 127.055, lat: 37.544, tier: 2, note: '신흥 테크·패션·크리에이티브 업무권' },
  { id: 'magok', name: '마곡 R&D 밸리', short: '마곡R&D', lng: 126.832, lat: 37.560, tier: 2, note: '대기업 연구단지·바이오·항공 업무권' },
  { id: 'gvalley', name: '구로·가산 G밸리', short: 'G밸리', lng: 126.885, lat: 37.481, tier: 2, note: '디지털산업단지·소프트웨어/제조' },
  { id: 'jamsil', name: '잠실 비즈니스권', short: '잠실', lng: 127.101, lat: 37.513, tier: 2, note: '롯데타워·MICE(예정)·동남권 상업 허브' },
  { id: 'suwon-ds', name: '수원 삼성디지털시티', short: '삼성수원', lng: 127.057, lat: 37.258, tier: 2, note: '반도체/모바일 핵심 연구·생산 거점' },
  { id: 'songdo', name: '송도 국제업무지구', short: '송도IBD', lng: 126.642, lat: 37.389, tier: 2, note: '바이오·국제기구·인천 비즈니스 거점' },
  { id: 'centum', name: '부산 센텀시티', short: '센텀시티', lng: 129.131, lat: 35.169, tier: 2, note: '부산 해운대 IT·영상·상업 중심지' },
  { id: 'seomyeon', name: '부산 서면·문현 금융', short: '서면·문현', lng: 129.064, lat: 35.151, tier: 2, note: '부산 금융중심지·도심 상권' },
  { id: 'daedeok', name: '대전 대덕연구단지', short: '대덕R&D', lng: 127.367, lat: 36.382, tier: 2, note: '정부출연연·KAIST·과학기술 거점' },
  { id: 'sejong-gov', name: '세종 정부청사권', short: '세종청사', lng: 127.260, lat: 36.504, tier: 2, note: '중앙행정기관 집적 업무지구' },
  { id: 'sangmu', name: '광주 상무지구', short: '상무지구', lng: 126.851, lat: 35.152, tier: 2, note: '광주시청·금융·업무 중심지' },
];

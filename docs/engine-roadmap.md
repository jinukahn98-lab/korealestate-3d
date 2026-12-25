# 분석 엔진 단계

목표: 화면과 떨어져 어디서나 같은 답을 내는 계산 모듈. 값마다 출처·날짜·표본 수·단지 식별이 붙고, 낼 수 없으면 이유를 돌려준다.
지금은 개인 프로젝트다. 공식 페이지에 적힌 이용 조건은 옮겨 적었지만 법률 검토는 하지 않았고, 확인하지 못한 자료도 남아 있다. 판매나 이전이 가능한 상태가 아니다.

## 지금 있는 모듈 (화면 코드에 기대지 않음)

| 모듈 | 받는 것 | 내는 것 | 못 내면 |
|---|---|---|---|
| `src/areaDeals.ts` | 단지, `benchmarks.json`(schema 2) | 0.01㎡까지 같은 면적의 매매·전세 평균, 차이, 전세가율, 건수, 기간 | `blocked` `waiting` `failed` `none` 과 이유 |
| `src/currentJeonse.ts` `src/jeonse.ts` | 단지, 같은 자료 | 목록·정렬·상세가 함께 쓰는 전세가율(정수 합계에서 계산) | 이유 |
| `src/cohort.ts` | 단지 | 견줄 수 있는 단지인지 | 막힌 이유 |
| `src/officialFacts.ts` | 단지, `apt-facts.json` | 부동산원 동수·세대수·사용승인일 | 종류와 이유 |
| `src/amenities.ts` | 지도 타일의 시설 기록(분류·번호·자리) | 종류별 시설, 직선거리, 개수, 판 날짜(version 1). 지도 점·선과 목록이 같은 결과를 씀 | `none`(기록 없음) `unknown`(빈 조각·미수신) |
| `scripts/report-rules.mjs` | 거래 원자료 | 기간·취소·중복 규칙을 지킨 집계 | 3건 미만이면 싣지 않음 |

## 분석 형식 `kre.area-deals` 2.0.0 (`src/engine/`)

- `contract.ts` 입출력 형식과 오류 부호, `schema.ts` 입력 검사, `engine.ts` 계산(Node 만으로 실행), `fromApp.ts` 이 앱의 자료를 옮기는 곳, `sources.ts` 출처·이용 조건·받아들이는 판.
- 밖에서 부르는 것은 `validateRequest(input)` `runQuery(input)` `compare(input)` 이고 모두 `unknown` 을 받아 먼저 검사한다. 검사를 건너뛰는 계산은 내보내지 않는다. 어떤 값이 와도 던지지 않는다.
- 값은 만원 합계와 건수, 0.01㎡ 정수로만 둔다. 예산은 `합계 ≤ 예산 × 건수`로 견주고 반올림한 평균은 쓰지 않는다. 가격과 면적은 같은 거래 줄 하나에서 함께 맞아야 한다.
- 값이 없으면 `pending` `unknown` `missing` `stale` 가운데 하나와 까닭. 전세 0건은 센 값이고, 매매 줄은 3건부터만 있다. 모르는 값은 `undetermined` 로 따로 센다.
- 거래 값은 단지고유번호 하나로 확인된 단지에만 붙는다. 기간·신고일·출처는 `sources.ts` 의 `EDITION` `SOURCE` 와 같아야 한다. **자료를 새로 받으면 `EDITION` 도 함께 바꾼다.** 잊으면 단위 시험이 막는다.
- 1.0.0 과 다른 점: 인자 여러 개 대신 판 번호가 든 요청 하나를 받는다. 조건이 없으면 거절한다. 오류가 문장 배열이 아니라 `{ code, path, message }` 다. 비교의 `reasons` 는 `errors` 가 됐다. 올바른 입력의 답은 같다.

요청의 예 (`node scripts/analyze.mjs request=요청.json`):

```json
{
  "contract": { "name": "kre.area-deals", "version": "2.0.0" },
  "op": "query",
  "query": { "saleMan": { "max": 350000 }, "area100": { "min": 7679, "max": 7679 } },
  "records": [{
    "key": "서울특별시 강남구|대치동|은마", "region": "서울특별시 강남구", "dong": "대치동", "name": "은마",
    "identity": { "state": "exact", "id": "11680100001381", "officialName": "은마", "sourceId": "data.go.kr:15106861", "asof": "2026-08-31" },
    "deals": {
      "state": "known", "window": { "from": "2025-11-01", "to": "2026-10-31" }, "minSample": 3,
      "saleSourceId": "seoul:OA-21275", "rentSourceId": "seoul:OA-21276", "asof": "2026-12-24",
      "rows": [{ "area100": 7679, "sale": { "enough": true, "n": 3, "sumMan": 990000 }, "rent": { "enough": false, "n": 0 } }]
    },
    "households": { "state": "missing", "code": "invalid", "why": "예시라 비움" },
    "approved": { "state": "missing", "code": "invalid", "why": "예시라 비움" }
  }]
}
```

위 건수와 합계는 형식을 보이려는 예시이고 실제 거래가 아니다. 모두 고르려면 `"query": { "matchAll": true }`. 비교는 `"op": "compare"`, `query` 대신 `"area100": 8443`, `records` 2~3개.

틀린 요청의 답:

| 보낸 것 | `code` | `path` |
|---|---|---|
| `"query": {}` | `no-predicate` | `$.query` |
| `"query": { "priceMax": 35 }` | `unknown-key` | `$.query.priceMax` |
| 합계 `300000.5` | `not-integer` | `$.records[0].deals.rows[0].sale.sumMan` |
| 매매 0건 | `out-of-range` | `$.records[0].deals.rows[0].sale.n` |
| 신원이 `unknown` 인데 거래 값이 있음 | `identity-required` | `$.records[0].deals` |
| 다른 기간의 거래 | `edition-mismatch` | `$.records[0].deals.window.to` |
| 같은 번호의 단지 두 줄 | `duplicate-id` | `$.records[1].identity.id` |

부호 전체는 `contract.ts` 의 `ErrorCode`. 오류는 앞의 100개까지 적고 `errorCount` 가 전체 수다. 명령은 틀린 입력이면 같은 꼴의 답을 내고 2 로 끝난다.

화면 없이 실행: `node scripts/analyze.mjs priceMax=35 areaMin=76.79 areaMax=76.79 region=강남구`. 결과에 자료 파일의 sha256 이 붙고, 같은 자료와 조건이면 같은 글자가 나온다. 시험: `npm run test:engine`.

## 다음 단계

1. 관심 단지 저장, 출처가 붙은 월별 거래 흐름.
2. 경기·인천 최근 거래(국토부 자료를 새 키로 받은 뒤). 지금은 `stale` 이라 가격·면적 조건을 통과하지 못한다.
3. 개발 사업: 여섯 권역의 신규 광역교통 68개와 추가검토 24개는 실었다(`src/planProjects.ts`). 남은 것은 계속사업 110개, 사업별 조사·설계·착공 날짜, 확인된 노선 좌표.
4. 자금 계산: 소득·대출 규칙을 입력과 근거로 드러낸다. 규칙의 출처와 시행일이 없으면 계산하지 않는다.
5. 예측을 넣는다면 만들 때 쓰지 않은 기간으로 먼저 검증한다. 검증 전에는 점수나 순위를 내지 않는다.

## 자료 출처와 권한

목록의 원본은 `src/engine/sources.ts` 하나다(2026-12-25 에 공식 페이지를 직접 읽음). 여기에는 요점만 적는다.

- 분석 값에 쓰는 것: 서울시 매매 OA-21275, 전월세 OA-21276, 한국부동산원 15106861·15106867. 모두 페이지에 '이용허락범위 제한 없음'으로 적혀 있다. 제3자 권리가 든 자료는 허락이 따로 필요하다는 공공데이터포털 정책이 함께 적용된다.
- 아직 쓰지 않는 후보: 국토교통부 15126469, 15126474, 3050988. 지금 값의 출처로 적지 않는다.
- 지도와 시설: OpenStreetMap(ODbL). 출처를 표시하고, 고친 데이터베이스를 공개하면 같은 조건으로 나눠야 한다. 분석 자료와 섞지 않는다. 타일 서비스 약관은 따로 확인해야 한다.
- 확인하지 못한 것: OpenFreeMap 약관, 시·구별 주소 파일, 멈춘 과거 집계, 카카오 약관.

코드의 소유와 권리 관계도 확인하지 않았다. 회사 자료는 쓰지 않았고 앞으로도 넣지 않는다.

## 광역교통 계획 자료 (`src/planProjects.ts`)

- 원문: 제5차 대도시권 광역교통시행계획('26~'30) 최종본, 19쪽, sha256 `12460760bdacf14266bf1d5f0abbc2418e6c5402494dbed000fd82c586191f04`. 2026-12-22 의결. [KDI 경제정책자료](https://eiec.kdi.re.kr/policy/materialView.do?num=291871&pg=&pp=40&topic=P)는 직접 열어 확정 사실과 19쪽 첨부를 확인했다.
- 실은 것: 5~8쪽 신규 68개(수도권 30, 부산·울산권 15, 대구권 6, 광주권 2, 대전권 7, 전주권 8)와 추가검토 24개(14, 2, 2, 0, 5, 1). 3쪽의 전국 178개는 신규와 계속사업의 합계로만 적고, 추가검토는 거기에 더하지 않는다.
- 익산역 복합환승센터는 다른 계획의 계속사업이지만 원문이 신규로 적어 신규로 센다. 대구1호선 영천 연장(금호~동부)은 구간을 모르는 기존 항목 `daegu-line1-ext` 와 나눠 둔다.
- 싣지 않은 것: 9~12쪽 계획도의 계속사업과 노선 모양(개략 그림이라 좌표로 옮기지 않음), 원문에 없는 일정·효과.
- 지역은 이름이나 구간에 시·군·구 이름이 적힌 것만 붙인다. 역이나 지구 이름으로 짐작하지 않고, 광역시 이름만 있으면 구 상세에 붙이지 않는다.
- 관보 고시는 12월 29일 예정이라고만 적혀 있다. 고시를 확인하면 `PLAN` 과 화면 글을 고친다.
- 국토교통부 [보도자료](https://www.molit.go.kr/USR/NEWS/m_71/dtl.jsp?id=95092776)와 [사업 단계 안내](https://molit.go.kr/mta/USR/WPGE0201/m_37200/DTL.jsp)는 이 작업에서 열리지 않아 내용을 옮기지 않았다.
- GTX-C 공사 착수는 [정책브리핑](https://www.korea.kr/news/policyNewsView.do?newsId=148971823)(2026-09-14, 15일 착공 예고)과 착공 뒤 보도로, 보상계획은 [동대문구 고시 제2026-158호](https://www.ddm.go.kr/www/selectEminwonWebView.do?key=3291&notAncmtMgtNo=22825&pageIndex=17&pageUnit=10&searchCnd=all)로 확인했다. 경기도 공고 페이지(gnews.gg.go.kr)는 접속이 차단돼 쓰지 않았다.

## 철도 지하화 계획 자료 (`src/railPlan.ts`)

- 원문: 제1차 철도지하화통합개발 종합계획 보도자료, 7쪽, sha256 `6d05793b39a089ca47c1b06bba12b91268465eb3e7d16bc239172dd4d92959e5`. [KDI 경제정책자료](https://eiec.kdi.re.kr/policy/materialView.do?num=291812&pg=&pp=&topic=L)를 직접 열어 7쪽 첨부와 '12.23. 고시한다'는 예고를 확인했다.
- 광역교통시행계획과 근거 법·단계가 다른 별도 계획이다. 68·24·12 수에 더하지 않고 `PROGRAMS` 로 나눈다.
- 원문 1쪽의 합계(12곳, 122.4km, 792만㎡, 53.6조원)와 5~7쪽 줄을 더한 값은 같다. 사업비는 모두 추정치다.
- 고시문 원문과 국토교통부 [보도자료 페이지](https://www.molit.go.kr/USR/NEWS/m_71/dtl.jsp?id=95092777)는 이 작업에서 확인하지 못했다. 비공식 사본의 고시 번호는 쓰지 않는다. 고시문을 확인하면 `RAIL_PLAN` 과 화면 글을 고친다.
- 경기도가 따로 낸 수치([12월 22일 자료](https://gnews.gg.go.kr/briefing/brief_gongbo_view.do?BS_CODE=s017&number=72358))는 추정 범위가 다르다고 전달받았다. 접속이 차단돼 읽지 못했고, 전국 수치와 섞거나 바꾸지 않았다.
- 4쪽 위치도와 표 옆 그림은 개략도라 좌표로 옮기지 않는다.
- GTX-C: 경기도 보도자료(2026-09-15, number=71494)는 별도 검토자가 직접 읽어 확인한 것이고, 이 작업 환경에서는 접속이 차단됐다. 화면 출처에도 그렇게 적는다.

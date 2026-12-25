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
3. 개발 사업: 단계별 날짜와 출처. 영향은 확인된 범위만 적고 모르면 모른다고 적는다.
4. 자금 계산: 소득·대출 규칙을 입력과 근거로 드러낸다. 규칙의 출처와 시행일이 없으면 계산하지 않는다.
5. 예측을 넣는다면 만들 때 쓰지 않은 기간으로 먼저 검증한다. 검증 전에는 점수나 순위를 내지 않는다.

## 자료 출처와 권한

목록의 원본은 `src/engine/sources.ts` 하나다(2026-12-25 에 공식 페이지를 직접 읽음). 여기에는 요점만 적는다.

- 분석 값에 쓰는 것: 서울시 매매 OA-21275, 전월세 OA-21276, 한국부동산원 15106861·15106867. 모두 페이지에 '이용허락범위 제한 없음'으로 적혀 있다. 제3자 권리가 든 자료는 허락이 따로 필요하다는 공공데이터포털 정책이 함께 적용된다.
- 아직 쓰지 않는 후보: 국토교통부 15126469, 15126474, 3050988. 지금 값의 출처로 적지 않는다.
- 지도와 시설: OpenStreetMap(ODbL). 출처를 표시하고, 고친 데이터베이스를 공개하면 같은 조건으로 나눠야 한다. 분석 자료와 섞지 않는다. 타일 서비스 약관은 따로 확인해야 한다.
- 확인하지 못한 것: OpenFreeMap 약관, 시·구별 주소 파일, 멈춘 과거 집계, 카카오 약관.

코드의 소유와 권리 관계도 확인하지 않았다. 회사 자료는 쓰지 않았고 앞으로도 넣지 않는다.

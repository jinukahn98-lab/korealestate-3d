import { RAIL_STAGES, railTitle, type RailSite } from './railPlan';
import { areaLabel, planTitle, type PlanProject } from './planProjects';
import { fmt, positive } from './data';
import type { Development } from './developments';
import type {
  CheongyakItem,
  EnrichedRegion,
  FlagshipComplex,
  RealAptComplex,
} from './types';

export type SearchCategory = 'all' | 'apt' | 'region' | 'dong' | 'dev' | 'cyk';

export type UnifiedSearchItem =
  | {
      kind: 'region';
      key: string;
      title: string;
      subtitle: string;
      badge: string;
      meta: string;
      regionName: string;
      score: number;
      region?: EnrichedRegion;
      aptCount: number;
    }
  | {
      kind: 'dong';
      key: string;
      title: string;
      subtitle: string;
      badge: string;
      meta: string;
      regionName: string;
      dongName: string;
      score: number;
      aptCount: number;
      avgPrice: number;
    }
  | {
      kind: 'flagship';
      key: string;
      title: string;
      subtitle: string;
      badge: string;
      meta: string;
      complex: FlagshipComplex;
      score: number;
    }
  | {
      kind: 'apt';
      key: string;
      title: string;
      subtitle: string;
      badge: string;
      meta: string;
      apt: RealAptComplex;
      score: number;
    }
  | {
      kind: 'dev';
      key: string;
      title: string;
      subtitle: string;
      badge: string;
      meta: string;
      /** 셋 중 하나만 있다 */
      project?: Development;
      plan?: PlanProject;
      rail?: RailSite;
      score: number;
    }
  | {
      kind: 'cyk';
      key: string;
      title: string;
      subtitle: string;
      badge: string;
      meta: string;
      cyk: CheongyakItem;
      targetRegion: string | null;
      score: number;
    };

export interface SearchOutput {
  items: UnifiedSearchItem[];
  counts: Record<SearchCategory, number>;
}

const CHOSUNG = [
  'ㄱ', 'ㄲ', 'ㄴ', 'ㄷ', 'ㄸ', 'ㄹ', 'ㅁ', 'ㅂ', 'ㅃ',
  'ㅅ', 'ㅆ', 'ㅇ', 'ㅈ', 'ㅉ', 'ㅊ', 'ㅋ', 'ㅌ', 'ㅍ', 'ㅎ',
];
const CHOSUNG_RE = /^[ㄱ-ㅎ]+$/;

function toChosung(input: string): string {
  let out = '';
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    if (code >= 0xac00 && code <= 0xd7a3) {
      out += CHOSUNG[Math.floor((code - 0xac00) / 588)];
    } else if (input[i] !== ' ') {
      out += input[i].toLowerCase();
    }
  }
  return out;
}

function normText(s: string): string {
  return s.replace(/\s+/g, '').toLowerCase();
}

function shortRegion(regionName: string): string {
  return regionName.replace(/^(서울특별시|경기도|인천광역시)\s*/, '');
}

interface IndexedEntry {
  item: UnifiedSearchItem;
  primaryNorm: string;
  primaryCho: string;
  fullNorm: string;
  fullCho: string;
  boost: number;
}

export class UnifiedSearchEngine {
  private entries: IndexedEntry[] = [];

  constructor(params: {
    regions: EnrichedRegion[];
    complexes: FlagshipComplex[];
    sudogwonApts: RealAptComplex[];
    projects: Development[];
    plans?: readonly PlanProject[];
    rails?: readonly RailSite[];
    cheongyak: CheongyakItem[];
  }) {
    const { regions, complexes, sudogwonApts, projects, plans = [], rails = [], cheongyak } = params;
    const regionMap = new Map<string, EnrichedRegion>();
    regions.forEach((r) => regionMap.set(r.region, r));

    const aptCountByRegion = new Map<string, number>();
    const dongAgg = new Map<string, { region: string; dong: string; count: number; sumP: number; nP: number }>();

    for (const a of sudogwonApts) {
      aptCountByRegion.set(a.region, (aptCountByRegion.get(a.region) || 0) + 1);
      if (a.dong) {
        const dk = `${a.region}||${a.dong}`;
        const cur = dongAgg.get(dk) || { region: a.region, dong: a.dong, count: 0, sumP: 0, nP: 0 };
        cur.count += 1;
        const p = a.latestPrice > 0 ? a.latestPrice : a.avgPrice;
        if (p > 0) {
          cur.sumP += p;
          cur.nP += 1;
        }
        dongAgg.set(dk, cur);
      }
    }

    const resolveRegion = (raw: string): string | null => {
      if (!raw) return null;
      if (regionMap.has(raw) || aptCountByRegion.has(raw)) return raw;
      const rMatch = regions.find((r) => r.region.startsWith(raw));
      if (rMatch) return rMatch.region;
      for (const rName of aptCountByRegion.keys()) {
        if (rName.startsWith(raw)) return rName;
      }
      return null;
    };

    const pushEntry = (item: UnifiedSearchItem, primary: string, extra: string, boost: number) => {
      const pNorm = normText(primary);
      const fNorm = normText(`${primary} ${extra}`);
      this.entries.push({
        item,
        primaryNorm: pNorm,
        primaryCho: toChosung(primary),
        fullNorm: fNorm,
        fullCho: toChosung(`${primary} ${extra}`),
        boost,
      });
    };

    // 1. Regions (scored + unscored apt-only regions)
    for (const r of regions) {
      const cnt = aptCountByRegion.get(r.region) || 0;
      const avg = fmt(r.avgPrice, 1, '억');
      pushEntry(
        {
          kind: 'region',
          key: `reg:${r.region}`,
          title: r.shortName,
          subtitle: `${r.province}${cnt > 0 ? ` · ${cnt}단지` : ''}`,
          badge: '지역',
          meta: `평균 ${avg}`,
          regionName: r.region,
          score: 0,
          region: r,
          aptCount: cnt,
        },
        r.shortName,
        `${r.region} ${r.province}`,
        170
      );
    }
    for (const [rName, cnt] of aptCountByRegion.entries()) {
      if (regionMap.has(rName)) continue;
      const sName = shortRegion(rName);
      pushEntry(
        {
          kind: 'region',
          key: `reg:${rName}`,
          title: sName,
          subtitle: `${rName.split(' ')[0]} · ${cnt}단지`,
          badge: '지역',
          meta: `${cnt.toLocaleString('ko-KR')}단지`,
          regionName: rName,
          score: 0,
          aptCount: cnt,
        },
        sName,
        rName,
        125
      );
    }

    // 2. Dongs (aggregated from 13,474 real apartments)
    for (const d of dongAgg.values()) {
      const sReg = shortRegion(d.region);
      const avgP = d.nP > 0 ? d.sumP / d.nP : 0;
      pushEntry(
        {
          kind: 'dong',
          key: `dong:${d.region}:${d.dong}`,
          title: d.dong,
          subtitle: `${sReg} · ${d.count}단지`,
          badge: '동',
          meta: avgP > 0 ? `평균 ${avgP.toFixed(1)}억` : `${d.count}단지`,
          regionName: d.region,
          dongName: d.dong,
          score: 0,
          aptCount: d.count,
          avgPrice: avgP,
        },
        d.dong,
        `${d.region} ${sReg}`,
        95 + Math.min(35, d.count * 0.5)
      );
    }

    // 3. Flagship landmarks
    for (const c of complexes) {
      pushEntry(
        {
          kind: 'flagship',
          key: `flag:${c.id}`,
          title: c.name,
          subtitle: `${shortRegion(c.region)} ${c.dong}`,
          badge: '대표단지',
          meta: '',
          complex: c,
          score: 0,
        },
        c.name,
        `${c.region} ${shortRegion(c.region)} ${c.dong} ${c.tag}`,
        118
      );
    }

    // 4. All 수도권 real apartment complexes (13,474)
    for (const a of sudogwonApts) {
      const p = a.latestPrice > 0 ? a.latestPrice : a.avgPrice;
      const yr = a.buildYear > 1950 ? ` · ${a.buildYear}년` : '';
      const sReg = shortRegion(a.region);
      pushEntry(
        {
          kind: 'apt',
          key: `apt:${a.id}`,
          title: a.name,
          subtitle: `${sReg} ${a.dong}${yr} · ${a.tradeCount}건${a.mixedCount ? ` (같은 이름 ${a.mixedCount}곳 합산)` : ''}`,
          badge: '단지',
          meta: p > 0 ? `${p.toFixed(1)}억` : '—',
          apt: a,
          score: 0,
        },
        a.name,
        `${a.region} ${sReg} ${a.dong}`,
        40 + Math.min(55, Math.log1p(a.tradeCount) * 10)
      );
    }

    // 5. Development projects
    for (const d of projects) {
      pushEntry(
        {
          kind: 'dev',
          key: `dev:${d.id}`,
          title: d.name,
          subtitle: d.regions.map(shortRegion).join(', '),
          badge: '호재',
          meta: d.fact?.sources.length && d.fact.level !== 'unverified' ? '출처 있음' : '출처 미확인',
          project: d,
          score: 0,
        },
        d.name,
        `${d.regions.join(' ')} ${d.rows[0].project_name} ${d.type}`,
        65 + d.impact * 6
      );
    }

    for (const p of plans) {
      const title = planTitle(p), stage = p.stage === 'adopted' ? '계획 확정' : '추가검토';
      pushEntry(
        { kind: 'dev', key: `dev:${p.id}`, title, subtitle: `${p.kind} · ${p.areas.length ? p.areas.map(areaLabel).join(', ') : p.zone}`, badge: '호재', meta: stage, plan: p, score: 0 },
        title,
        `${p.zone} ${p.areas.join(' ')} ${p.kind} ${stage}`,
        65
      );
    }

    for (const s of rails) {
      const title = railTitle(s), stage = RAIL_STAGES[s.stage].label;
      pushEntry(
        { kind: 'dev', key: `dev:${s.id}`, title, subtitle: `철도 지하화 · ${s.where}`, badge: '호재', meta: stage, rail: s, score: 0 },
        title,
        `철도 지하화 ${s.where} ${s.areas.join(' ')} ${s.line} ${s.section} ${stage}`,
        65
      );
    }

    // 6. Cheongyak items
    for (const c of cheongyak) {
      pushEntry(
        {
          kind: 'cyk',
          key: `cyk:${c.id}:${c.pblanc_name}`,
          title: c.pblanc_name,
          subtitle: `${c.region} · ${c.pblanc_start || ''}`,
          badge: '청약',
          meta: fmt(positive(c.total_supply), 0, '세대'),
          cyk: c,
          targetRegion: resolveRegion(c.region),
          score: 0,
        },
        c.pblanc_name,
        `${c.region}`,
        58
      );
    }
  }

  private categoryOf(kind: UnifiedSearchItem['kind']): Exclude<SearchCategory, 'all'> {
    if (kind === 'flagship') return 'apt';
    return kind;
  }

  public search(rawQuery: string, category: SearchCategory = 'all', limit = 30): SearchOutput {
    const q = rawQuery.trim();
    const counts: Record<SearchCategory, number> = {
      all: 0,
      apt: 0,
      region: 0,
      dong: 0,
      dev: 0,
      cyk: 0,
    };
    if (!q) return { items: [], counts };

    const tokens = q.split(/\s+/).filter(Boolean).map((t) => ({
      norm: normText(t),
      isCho: CHOSUNG_RE.test(t),
    }));
    const fullQueryNorm = normText(q);

    const matched: { item: UnifiedSearchItem; score: number; cat: Exclude<SearchCategory, 'all'> }[] = [];

    for (const e of this.entries) {
      let score = 0;
      let ok = true;

      for (const tok of tokens) {
        if (tok.isCho) {
          if (e.primaryCho === tok.norm) score += 110;
          else if (e.primaryCho.startsWith(tok.norm)) score += 78;
          else if (e.primaryCho.includes(tok.norm)) score += 45;
          else if (e.fullCho.includes(tok.norm)) score += 26;
          else {
            ok = false;
            break;
          }
        } else {
          if (e.primaryNorm === tok.norm) score += 140;
          else if (e.primaryNorm.startsWith(tok.norm)) score += 92;
          else if (e.primaryNorm.includes(tok.norm)) score += 55;
          else if (e.fullNorm.includes(tok.norm)) score += 30;
          else {
            ok = false;
            break;
          }
        }
      }

      if (!ok) continue;

      if (e.primaryNorm === fullQueryNorm) score += 80;
      else if (e.primaryNorm.startsWith(fullQueryNorm)) score += 32;

      const cat = this.categoryOf(e.item.kind);
      counts.all += 1;
      counts[cat] += 1;

      if (category === 'all' || category === cat) {
        matched.push({ item: e.item, score: score + e.boost, cat });
      }
    }

    matched.sort((a, b) => b.score - a.score);

    // When showing 'all', keep a clean diversity cap only if needed? No, relevance + boost already balances well,
    // and top results always show exact region/flagship/popular apt matches!
    const items = matched.slice(0, limit).map((m) => ({ ...m.item, score: m.score }));
    return { items, counts };
  }
}

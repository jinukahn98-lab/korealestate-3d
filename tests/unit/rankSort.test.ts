import { describe, expect, it } from 'vitest';
import { aptMetric, orderNumeric, ordinalRanks } from '../../src/rankSort';
import { orderByJeonse, type CurrentJeonse } from '../../src/currentJeonse';
import type { RealAptComplex } from '../../src/types';
const apt = (id: string, price: number, patch: Partial<RealAptComplex> = {}): RealAptComplex => ({ id, name: id, region: '서울', dong: '동', lng: 0, lat: 0, buildYear: 2001, latestPrice: price, latestArea: 84, latestDate: '', avgPrice: 0, tradeCount: 5, fresh: true, latestMoved: false, keptWhy: '', mixedCount: 0, standing: 'individual', sameName: 0, jeonse: null, coordUsable: false, ...patch });
const ids = (a: RealAptComplex[]) => a.map(x=>x.id);
describe('rank sorting',()=>{
  it('numeric order reverses valid values, ties and unavailable rows stay in fixed order',()=>{
    const items=[apt('old',100,{fresh:false}),apt('z',5),apt('a',5),apt('hi',20),apt('mixed',50,{mixedCount:2}),apt('none',0),apt('shared',30,{standing:'shared'})];
    const value=(x:RealAptComplex)=>aptMetric(x,'price');
    expect(ids(orderNumeric(items,value,'desc'))).toEqual(['hi','a','z','mixed','none','old','shared']);
    expect(ids(orderNumeric(items,value,'asc'))).toEqual(['a','z','hi','mixed','none','old','shared']);
    expect([...ordinalRanks(orderNumeric(items,value,'desc'),x=>value(x)!=null,x=>x.id,(a,b)=>value(a)===value(b))]).toEqual([['hi',1],['a',2],['z',2]]);
  });
  it('year does not compare uncertain identity or missing year; valid positive historic price fallback is consistent',()=>{
    expect(aptMetric(apt('x',0,{avgPrice:8}),'price')).toBe(8);
    expect(aptMetric(apt('x',0,{buildYear:0}),'year')).toBeNull();
    expect(aptMetric(apt('x',0,{standing:'unresolved'}),'year')).toBeNull();
    expect(aptMetric(apt('x',0,{fresh:false}),'year')).toBe(2001);
  });
  it('jeonse compares exact ratios both ways and unrated/ties remain stable',()=>{
    const items=[apt('z',1),apt('a',1),apt('top',1),apt('missing',1)];
    const of=(x:RealAptComplex):CurrentJeonse=>x.id==='missing'?{ok:false,why:'missing',short:'missing'}:{ok:true,pair:[84,3,3,300000,x.id==='top'?180000:150000],view:{} as never};
    const hi=orderByJeonse(items,of,'desc'),lo=orderByJeonse(items,of,'asc');
    expect(ids([...hi.rated,...hi.unrated])).toEqual(['top','a','z','missing']);
    expect(ids([...lo.rated,...lo.unrated])).toEqual(['a','z','top','missing']);
  });
});

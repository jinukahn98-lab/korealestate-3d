# 원본 ScorerV3 의 거래 기반 요소를 과거 각 시점 t 에서 t 이전 자료만으로 계산하고, 이후 3·6개월 가격 변화와의 순위상관을 본다.
# 사용: python3 scripts/holdout-score.py seoul-2024.csv seoul-2025.csv seoul-2026.csv   (서울시 OA-21275, 접수연도별)
import csv,io,subprocess,collections,statistics as st,sys
D=[]
for path in sys.argv[1:]:
    t=subprocess.run(['iconv','-f','CP949','-t','UTF-8','-c',path],capture_output=True).stdout.decode()
    for r in csv.DictReader(io.StringIO(t)):
        if r['건물용도']!='아파트' or r['취소일'].strip(): continue
        p=float(r['물건금액(만원)'])
        if not 10000<=p<=300000: continue
        d=r['계약일']; D.append((r['자치구명'],int(d[:4])*12+int(d[4:6])-1,p/1e4,(r['법정동코드'],r['본번'],r['부번'],round(float(r['건물면적(㎡)'])))))
_c=collections.Counter(x[0] for x in D); print(_c.most_common()[-3:]); G=sorted(g for g in _c if _c[g]>200); by=collections.defaultdict(list); unit=collections.defaultdict(list)
for g,m,p,u in D: by[g,m].append(p); unit[g,m].append((u,p))
M0,M1=2024*12,2026*12+10; mean=lambda g,a,b:(lambda v:sum(v)/len(v) if v else None)([p for m in range(a,b) for p in by[g,m]])
n=lambda g,a,b:sum(len(by[g,m]) for m in range(a,b))
def same(g,a,b,c,d): # 같은 단지·면적끼리만 견준 변화 (면적·단지 구성 변화를 뺀 것)
    A,B=collections.defaultdict(list),collections.defaultdict(list)
    for m in range(a,b): [A[u].append(p) for u,p in unit[g,m]]
    for m in range(c,d): [B[u].append(p) for u,p in unit[g,m]]
    w=[(st.median(B[u])/st.median(A[u])-1,min(len(A[u]),len(B[u]))) for u in A if u in B]
    return sum(x*k for x,k in w)/sum(k for _,k in w) if w else None
def tier(v,cuts,pts):
    for c,p in zip(cuts,pts):
        if v>c: return p
    return pts[-1]
def f(g,t): # t = 다음 달 첫날. 재료는 모두 t 이전
    a,b,c=mean(g,t-3,t),mean(g,t-12,t-3),mean(g,t-6,t-3); mo=(a/b-1)*100; mi=(a/c-1)*100; v=n(g,t-6,t)
    s1=tier(mo,(5,2,0,-2,-5),(15,12,10,7,4,2)); s2=tier(mi,(3,0,-3),(8,6,4,2)); s4=8 if v>=800 else 6 if v>=400 else 4 if v>=200 else 2 if v>=80 else 1
    s6=1 if mo>15 else 2 if mo>8 else 4 if mo>2 else 5 if mo>-5 else 3
    return dict(가격모멘텀=s1,중기추세=s2,거래안정성=s4,리버전=s6,합=s1+s2+s4+s6,모멘텀값=mo,앱추세=mean(g,t-1,t)/mean(g,t-7,t-6)-1)
def rk(v):
    o=sorted(range(len(v)),key=lambda i:v[i]); r=[0]*len(v); i=0
    while i<len(o):
        j=i
        while j+1<len(o) and v[o[j+1]]==v[o[i]]: j+=1
        for k in range(i,j+1): r[o[k]]=(i+j)/2
        i=j+1
    return r
def corr(a,b):
    a,b=rk(a),rk(b); ma,mb=st.mean(a),st.mean(b); x=sum((p-ma)*(q-mb) for p,q in zip(a,b)); y=(sum((p-ma)**2 for p in a)*sum((q-mb)**2 for q in b))**.5
    return x/y if y else 0
print('구',len(G),'거래',len(D)); ym=lambda m:f'{m//12}-{m%12+1:02d}'
for h in (3,6):
    O=[t for t in range(M0+12,M1-h+2)]; cut=ym(O[len(O)*6//10]); print(f'\n앞으로 {h}개월, 시점 {len(O)}개 ({ym(O[0])}~{ym(O[-1])}), 겹치지 않는 창 {len(O)//h}개')
    F={t:{g:f(g,t) for g in G} for t in O}
    for lab,tgt in (('같은 단지·면적 변화',lambda g,t:same(g,t-3,t,t+h-3,t+h)),('평균가 변화',lambda g,t:mean(g,t+h-3,t+h)/mean(g,t-3,t)-1)):
        T={t:[tgt(g,t) for g in G] for t in O}; k=len(O)*6//10; tr=[t for t in O[:k] if t+h<=O[k]]; te=O[k:]
        for name in ('가격모멘텀','중기추세','거래안정성','리버전','합','앱추세'):
            ic=lambda S:[corr([F[t][g][name] for g in G],T[t]) for t in S]; a,b=ic(tr),ic(te)
            print(f'  {lab} {name}: 앞 {st.mean(a):+.2f} (n={len(a)}) 뒤 {st.mean(b):+.2f} (n={len(b)}) 뒤 범위 {min(b):+.2f}~{max(b):+.2f}')
t=O[-1]; same12=[corr([F[t][g]['모멘텀값'] for g in G],[mean(g,t-3,t)/mean(g,t-12,t-3) for g in G]) for t in O]; print('원본 백테스트 방식(재료=정답) 순위상관',round(st.mean(same12),3))

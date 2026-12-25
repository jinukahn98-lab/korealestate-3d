/** 올바른 JSON 글에서 한 객체 안에 두 번 나온 이름. 없으면 null. JSON.parse 가 통과한 글에만 쓴다 */
export function repeatedKey(text: string): string | null {
  const open: (Set<string> | null)[] = [];
  const token = /"(?:[^"\\]|\\.)*"|[{}[\]]/g;
  for (let m = token.exec(text); m; m = token.exec(text)) {
    const t = m[0], keys = open[open.length - 1];
    if (t === '{') open.push(new Set()); else if (t === '[') open.push(null); else if (t === '}' || t === ']') open.pop();
    else if (keys && isName(text, token.lastIndex)) {
      const k = JSON.parse(t) as string;
      if (keys.has(k)) return k;
      keys.add(k);
    }
  }
  return null;
}
function isName(text: string, from: number): boolean { const colon = /\s*:/y; colon.lastIndex = from; return colon.test(text); }

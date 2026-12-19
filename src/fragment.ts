import { groupEnd, rustTokens } from "./rust";

// Keep source offsets and comments intact. Only simple named functions can
// be omitted. Ambiguous names and changed upstream signatures fail closed.
export function functionFragment(source: string, omit: string[], declarations: string[]) {
  const wanted = new Set([...omit, ...declarations]);
  if (wanted.size !== omit.length + declarations.length) throw Error("重複選取函式");
  const offsets: number[] = [];
  const tokens = rustTokens(source, true, offsets);
  const found = new Set<string>();
  let start = 0, fragment = "";
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i] !== "fn" || !wanted.has(tokens[i + 1])) continue;
    const name = tokens[i + 1];
    if (found.has(name)) throw Error("函式名稱不唯一 " + name);
    found.add(name);
    const params = groupEnd(tokens, i + 2);
    const body = tokens.indexOf("{", params);
    if (body < 0 || tokens.slice(params, body).some(t => [";", "}", "where"].includes(t)))
      throw Error("不支援的函式簽名 " + name);
    const end = groupEnd(tokens, body);
    let first = tokens[i - 1] === "pub" ? i - 1 : i;
    while (first >= 2 && tokens[first - 1] === "]") {
      let j = first - 2;
      while (j > 0 && tokens[j] !== "#") j--;
      if (tokens[j] !== "#" || groupEnd(tokens, j + 1) !== first) break;
      first = j;
    }
    while (first > 0 && tokens[first - 1].startsWith("//")) first--;
    if (offsets[first] < start) throw Error("函式範圍重疊 " + name);
    if (declarations.includes(name)) fragment += source.slice(start, offsets[body]) + ";";
    else fragment += source.slice(start, offsets[first]);
    start = offsets[end - 1] + 1;
    i = end - 1;
  }
  for (const name of wanted) if (!found.has(name)) throw Error("找不到函式 " + name);
  return fragment + source.slice(start);
}

// Only search at the requested depth. Macro bodies, nested functions and
// string literals must never supply an item for a fragment.
export function groups(tokens: string[], keyword: string, name: string) {
  const matches: { head: string[]; body: string[]; tokens: string[] }[] = [];
  for (let i = 0; i < tokens.length; i++) {
    if (["(", "[", "{"].includes(tokens[i])) {
      i = groupEnd(tokens, i) - 1;
      continue;
    }
    if (tokens[i] !== keyword) continue;
    let j = i + 1;
    if (keyword === "impl" && tokens[j] === "<") {
      while (j < tokens.length && tokens[j] !== ">") j++;
      j++;
    }
    if (tokens[j] !== name) continue;
    while (j < tokens.length && !["{", ";"].includes(tokens[j])) {
      if (["(", "["].includes(tokens[j])) j = groupEnd(tokens, j);
      else j++;
    }
    if (tokens[j] !== "{") continue;
    const end = groupEnd(tokens, j);
    let start = i;
    if (tokens[start - 1] === "const") start--;
    if (tokens[start - 1] === "pub") start--;
    matches.push({head:tokens.slice(start,j), body:tokens.slice(j+1,end-1), tokens:tokens.slice(start,end)});
    i = end - 1;
  }
  return matches;
}

export function item(tokens: string[], keyword: string, name: string) {
  const matches = groups(tokens, keyword, name);
  if (matches.length !== 1) throw new SyntaxError(`預期唯一的 ${keyword} ${name}`);
  return matches[0];
}

export function top(tokens:string[],needle:string,start=0) {
  for (let i=start;i<tokens.length;i++) {
    if (tokens[i]===needle) return i;
    if (["(","[","{"].includes(tokens[i])) i=groupEnd(tokens,i)-1;
  }
  return tokens.length;
}

export function parts(tokens:string[],delimiter=",") {
  const result:string[][]=[];
  for (let i=0;i<tokens.length;) {
    const end=top(tokens,delimiter,i);
    result.push(tokens.slice(i,end));
    i=end+1;
  }
  return result;
}

// Match arms may omit the comma after a block. Skip complete nested token
// trees when finding the arrow, including record patterns and guard calls.
export function matchArms(body:string[]) {
  const arms:{pattern:string[];value:string[];tokens:string[]}[]=[];
  for (let i=0;i<body.length;) {
    const arrow=top(body,"=>",i);
    if (arrow===body.length || arrow===i) throw new SyntaxError("缺少 match 分支");
    const from=arrow+1;
    // A closure on the right of => can contain commas in its parameter
    // list. Only the comma after the closure expression ends this arm.
    let start=from;
    if(body[start]==="move")start++;
    if(body[start]==="|"){
      const close=top(body,"|",start+1);
      if(close===body.length)throw new SyntaxError("未結束的 closure 參數");
      start=close+1;
    }
    let end=body[from]==="{" ? groupEnd(body,from) : top(body,",",start);
    const value=body.slice(from,end);
    if (body[end]===",") end++;
    arms.push({pattern:body.slice(i,arrow),value,tokens:body.slice(i,end)});
    i=end;
  }
  return arms;
}

// Locate the impl by its self type, including impls with nested generic bounds.
export function implMethods(t:string[],name:string,anchor:string){
  const matches:string[][]=[];
  for(let i=0;i<t.length;i++){
    if(["{","(","["].includes(t[i])){i=groupEnd(t,i)-1;continue;}
    if(t[i]!=="impl")continue;
    const start=top(t,"{",i);
    if(!t.slice(i,start).includes(name))continue;
    const body=t.slice(start+1,groupEnd(t,start)-1);
    if(groups(body,"fn",anchor).length)matches.push(body);
  }
  if(matches.length!==1)throw SyntaxError("expected one "+name+"::"+anchor);
  return matches[0];
}

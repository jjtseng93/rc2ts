import {resolve} from "node:path";
import {item,parts,top} from "./fragment";
import {groupEnd,rustTokens} from "./rust";
import {moduleIndex,modulePath} from "./modules";
import {unitEnum} from "./unit-enum";
import {checkSimilarity} from "./similarity";

type Tokens=string[];
function verify(ok:unknown,t:Tokens):asserts ok {
  if(!ok) throw SyntaxError("不支援的 token_type 語法 "+t.slice(0,24).join(" "));
}

export function symbols(source:Tokens) {
  const body=item(source,"symbols","!").body;
  const table=new Map<string,string>();
  for(const [group,ns] of [["Keywords","kw"],["Symbols","sym"]]) {
    const start=top(body,group)+1;
    verify(body[start]==="{",[group]);
    for(const p of parts(body.slice(start+1,groupEnd(body,start)-1))) {
      if(p.length===1) table.set(ns+"."+p[0],JSON.stringify(p[0]));
      else if(p.length===3 && p[1]===":" && p[2].startsWith('"')) table.set(ns+"."+p[0],p[2]);
    }
  }
  return table;
}

// Resolve the fixed-token macro at translation time. A later arm for the same
// matcher is unreachable even if the two expansions use different helpers.
function expected(name:string,body:Tokens,names:Set<string>,values:Map<string,string>,kinds:Set<string>) {
  const helpers=new Set<string>(),seen=new Set<string>();
  const entries:string[]=[];
  for(const arm of parts(body,";")) {
    const sep=top(arm,"=>"),pattern=arm.slice(0,sep),rhs=arm.slice(sep+1);
    if(pattern[1]==="@") {
      const key=pattern[2],tok=key==="tok";
      verify(["kw","sym","tok"].includes(key) && !helpers.has(key),pattern);
      const args=tok?"$tok:ident":"$kw:ident,$token_type:ident";
      const path="$crate::parser::token_type::";
      const fields=tok?"tok:rustc_ast::token::$tok,token_type:"+path+"TokenType::$tok":
        "kw:rustc_span::symbol::"+key+"::$kw,token_type:"+path+"TokenType::$token_type,";
      verify(pattern.join("")==="(@"+key+","+args+")" &&
        rhs.join("")==="{"+path+(tok?"ExpTokenPair":"ExpKeywordPair")+"{"+fields+"}}",arm);
      helpers.add(key);
      continue;
    }
    const id=pattern[1];
    verify(pattern.join("")==="("+id+")" && /^\w+$/.test(id),arm);
    if(seen.has(id)) continue;
    seen.add(id);
    const key=rhs[5],value=rhs[7],type=key==="tok"?value:rhs[9];
    verify(helpers.has(key) && names.has(type) && rhs.join("")==="{"+name+"!(@"+key+","+
      value+(key==="tok"?"":","+type)+")}",arm);
    const symbol=key==="tok" && kinds.has(value)?JSON.stringify(value):values.get(key+"."+value);
    verify(symbol,arm);
    entries.push("    "+id+": exp("+key+", "+symbol+(key==="tok"?"":", T."+type)+"),");
  }
  return [`const T = TokenType;
const tok = 0, kw = 1, sym = 2;
const tokens = new Map(Object.entries(K));
const types = new Map(Object.entries(TokenType));
function exp(rule: typeof tok, name: string): ExpTokenPair;
function exp(rule: typeof kw | typeof sym, name: Symbol, token_type: TokenType): ExpKeywordPair;
function exp(rule: number, name: string, token_type?: TokenType): ExpTokenPair | ExpKeywordPair {
    if (rule === tok) {
        const kind = tokens.get(name), type = types.get(name);
        if (typeof kind !== "number" || typeof type !== "number") throw Error(name);
        return { tok: kind as TokenKind, kw: undefined, token_type: type };
    }
    if (token_type === undefined) throw Error(name);
    return { tok: undefined, kw: name, token_type };
}`,"",
    "const pairs = {",...entries,"};","export { pairs as "+name+" };"].join("\n");
}

// Arithmetic on TokenTypeSet is limited to non-negative u128 bit masks.
// Each shift count is an enum discriminant checked against the width below.
function mask(t:Tokens):string {
  for(const op of ["=","==","!=","|","&"]) {
    const i=top(t,op);
    if(i===t.length) continue;
    const lhs=mask(t.slice(0,i)),rhs=mask(t.slice(i+1));
    if(op==="==" || op==="!=")
      return (t.slice(0,i).some(s=>s==="&" || s==="|")?"("+lhs+")":lhs)+" "+op+"= "+rhs;
    return lhs+" "+op+" "+rhs;
  }
  if(t.join("")==="self.0") return "self._0";
  if(t.length===1 && /^\d+$/.test(t[0])) return t[0]+"n";
  if(t[0]==="TokenTypeSet" && t[1]==="(" && groupEnd(t,1)===t.length)
    return "new TokenTypeSet("+mask(t.slice(2,-1))+")";
  verify(t.length===8 && t[0]==="(" && /^\d+u128$/.test(t[1]) && t.slice(2,4).join("")==="<<" &&
    t.slice(5).join("")==="asu32)",t);
  return "("+t[1].slice(0,-4)+"n << BigInt("+t[4]+"))";
}

function bitSet(tokens:Tokens,source:string[]) {
  const i=tokens.findIndex((v,i)=>v==="struct" && tokens[i+1]==="TokenTypeSet");
  const def=tokens.slice(i-4,top(tokens,";",i)+1);
  verify(def.join("")==="pub(super)structTokenTypeSet(u128);",def);
  const impl=item(tokens,"impl","TokenTypeSet");
  source.push(def.join(" "),"impl TokenTypeSet {");
  const lines=["export class TokenTypeSet {","    constructor(private _0: bigint) {}"];
  for(const name of ["new","is_empty","insert","clear","contains"]) {
    const m=item(impl.body,"fn",name);
    const start=impl.body.findIndex((v,i)=>v==="fn" && impl.body[i+1]===name);
    verify(impl.body.slice(start-(name==="new"?5:4),start).join("")==="pub(super)"+(name==="new"?"const":""),m.head);
    source.push("pub(super) "+m.tokens.join(" "));
    const j=m.head.indexOf("("),end=groupEnd(m.head,j);
    const args=parts(m.head.slice(j+1,end-1));
    const receiver=args.length>0;
    if(receiver) verify(["&self","&mutself"].includes(args.shift()!.join("")),m.head);
    const params=args.map(a=>{verify(a.length===3 && a[1]===":",a);return a[0]+": "+a[2]});
    const result=m.head.slice(end+1).join("").replace("bool","boolean");
    const value=mask(m.body);
    lines.push("    public "+(receiver?"":"static ")+name+"("+params.join(", ")+")"+(result?": "+result:"")+" {",
      ...(receiver?["        let self = this;"]:[]),"        "+(result?"return ":"")+value+";","    }");
  }
  source.push("}");
  return [...lines,"}"].join("\n");
}

export async function tokenTypeFragment(input?:string) {
  const root=resolve(import.meta.dir,"../compiler"),output=resolve(import.meta.dir,"../output");
  const file=resolve(root,"rustc_parse/src/parser/token_type.rs"),target=resolve(output,"rustc_parse/src/parser/token_type.partial.ts");
  const index=moduleIndex(root,output),token=index.resolvePath(file,["TokenKind"]),symbol=index.resolvePath(file,["Symbol"]);
  verify(token?.file && symbol?.file && ["kw","sym"].every(n=>index.resolvePath(file,[n])?.file===symbol.file),["TokenKind","Symbol"]);
  const types=rustTokens(input??await Bun.file(file).text());
  const variants=item(types,"enum","TokenType");
  const names=parts(variants.body).map(p=>{verify(p.length===1,p);return p[0]});
  verify(names.length<=128,names);
  const source=["use rustc_ast::token::TokenKind;use rustc_span::symbol::{Symbol,kw,sym};",variants.tokens.join(" ")];
  const path=modulePath(target,index.target(token.file).replace(/\.ts$/,".partial.ts"));
  const out=['import { TokenKind as K, type TokenKindValue as TokenKind } from "'+path+'";',
    'import type { Symbol } from "'+modulePath(target,resolve(import.meta.dir,"parse-compat"))+'";',
    unitEnum("TokenType",names.map(name=>({name,docs:[]})))];
  for(const name of ["ExpTokenPair","ExpKeywordPair"]) {
    const def=item(types,"struct",name);
    source.push(def.tokens.join(" "));
    out.push(["export interface "+name+" {",...parts(def.body).map(p=>{
      verify(p[0]==="pub" && p[2]===":" && p.length===4,p);
      return "    "+p[1]+": "+p[3]+",";
    }),"}"].join("\n"));
  }
  const expIndex=types.findIndex((s,i)=>s==="exp" && types[i-2]==="macro_rules");
  verify(expIndex>=2 && types[expIndex+1]==="{",["exp"]);
  const end=groupEnd(types,expIndex+1);
  source.push(types.slice(expIndex-2,end).join(" "));
  const kinds=item(rustTokens(await Bun.file(token.file).text()),"enum","TokenKind");
  out.push(expected("exp",types.slice(expIndex+2,end-1),new Set(names),symbols(rustTokens(await Bun.file(symbol.file).text())),
    new Set(parts(kinds.body).filter(p=>p.length===1).map(p=>p[0]))));
  out.push(bitSet(types,source));
  const ts=out.join("\n\n")+"\n";
  const report=checkSimilarity("rustc_parse/src/parser/token_type.rs 片段",source.join("\n"),ts);
  return {ts,target,report};
}
if(import.meta.main) {
  const {ts,target,report}=await tokenTypeFragment();
  console.log(report);
  await Bun.write(target,ts);
}

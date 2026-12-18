import {resolve} from "node:path";
import {item,parts,top} from "./fragment";
import {rustTokens,groupEnd} from "./rust";
import {unitEnum} from "./unit-enum";
import {modulePath} from "./modules";
import {checkSimilarity} from "./similarity";

type Tokens=string[];
function check(ok:unknown,t:Tokens):asserts ok {
  if(!ok)throw SyntaxError("不支援的巨集宣告 "+t.slice(0,40).join(" "));
}

function fields(t:Tokens) {
  return parts(t).map(p=>{
    check(p[1]===":" && p.slice(2).every(v=>/^(?:\w+|[<>])$/.test(v)),p);
    return p[0]+": "+p.slice(2).join("");
  });
}

function constructor(t:Tokens) {
  const name=t[0];
  check(groupEnd(t,1)===t.length,t);
  const types=t[1]==="{"?["{ "+fields(t.slice(2,-1)).join(", ")+" }"]:
    parts(t.slice(2,-1)).map(p=>p.join(""));
  const factory=new Map([["Token","tok"],["Delimited","delim"],["Sequence","seq"],["MetaVar","ref"],["MetaVarDecl","decl"]]).get(name);
  check(factory,t);
  return "    "+name+": "+factory+"<"+types.join(", ")+">()("+JSON.stringify(name)+"),";
}

export function macroUses(t:Tokens,names:string[]) {
  const result:string[]=[],wanted=new Set(names);
  for(let i=0;i<t.length && wanted.size;i++) {
    if(["{","(","["].includes(t[i])) {i=groupEnd(t,i)-1;continue;}
    if(t[i]!=="use")continue;
    const end=top(t,";",i),open=top(t,"{",i);
    if(open<end) {
      const selected=parts(t.slice(open+1,end-1)).filter(p=>p.length===1 && wanted.delete(p[0]));
      if(selected.length)result.push(t.slice(i,open).join(" ")+" { "+selected.map(p=>p[0]).join(", ")+" };");
    } else if(wanted.delete(t[end-1]))result.push(t.slice(i,end+1).join(" "));
    i=end;
  }
  check(!wanted.size,[...wanted]);
  return result;
}

export async function mbeFragment(input?:string) {
  const path="rustc_expand/src/mbe",file=resolve(import.meta.dir,"../compiler",path+".rs"),target=resolve(import.meta.dir,"../output",path+".partial.ts");
  const t=rustTokens(input??await Bun.file(file).text());
  const source=macroUses(t,["Delimiter","NonterminalKind","Token","DelimSpacing","DelimSpan","Ident","Span"]);
  const out=['import { Delimiter, NonterminalKind, Token, DelimSpacing, DelimSpan, Ident, Span, Vec, Option, usize, Variant, tok, decl, seq, ref, delim } from "'+modulePath(target,resolve(import.meta.dir,"mbe"))+'";',""];
  for(const name of ["Delimited","SequenceRepetition","KleeneToken"]) {
    const def=item(t,"struct",name);
    source.push(def.tokens.join(" "));
    out.push("export interface "+name+" {",...fields(def.body).map(f=>"    "+f+","),"}","");
  }
  const impl=item(t,"impl","KleeneToken"),fn=item(impl.body,"fn","new");
  const open=top(fn.head,"("),end=groupEnd(fn.head,open);
  check(fn.body[0]==="KleeneToken" && fn.body[1]==="{" && fn.body.at(-1)==="}",fn.body);
  source.push(impl.tokens.join(" "));
  out.push("export const KleeneToken = {","    new("+fields(fn.head.slice(open+1,end-1)).join(", ")+"): KleeneToken {",
    "        return { "+parts(fn.body.slice(2,-1)).map(p=>p.join("")).join(", ")+" };","    }","};","");
  const op=item(t,"enum","KleeneOp");
  source.push(op.tokens.join(" "));
  out.push(unitEnum("KleeneOp",parts(op.body).map(p=>{
    check(p.length===1,p);
    return {name:p[0],docs:[]};
  })),"");
  const tree=item(t,"enum","TokenTree"),variants=parts(tree.body).filter(p=>p[0]!=="MetaVarExpr");
  source.push(tree.head.join(" ")+" { "+variants.map(p=>p.join(" ")).join(", ")+", }");
  out.push("export const TokenTree = {",...variants.map(constructor),"};","export type TokenTree = Variant<typeof TokenTree>;","");
  const ts=out.join("\n");
  const report=checkSimilarity(path+".rs 片段",source.join("\n"),ts);
  return {target,ts,report};
}
if(import.meta.main) {
  const {target,ts,report}=await mbeFragment();
  console.log(report);
  await Bun.write(target,ts);
}

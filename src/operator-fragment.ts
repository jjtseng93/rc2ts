import {resolve} from "node:path";
import {item,matchArms,parts,top} from "./fragment";
import {groupEnd,rustTokens} from "./rust";
import {unitEnum} from "./unit-enum";
import {checkSimilarity} from "./similarity";

type Tokens=string[];
function check(ok:unknown,t:Tokens):asserts ok {
  if(!ok)throw SyntaxError("unsupported operator rule "+t.slice(0,32).join(" "));
}
function enumeration(t:Tokens,name:string,source:string[],out:string[]){
  const def=item(t,"enum",name);
  source.push(def.tokens.join(" "));
  const members=parts(def.body).map(p=>{
    check(p.length===1,p);
    return {name:p[0],docs:[]};
  });
  out.push(unitEnum(name,members),"");
  return members.map(v=>v.name);
}

// Tables on unit enums are checked for exhaustiveness at generation time.
// Enum-valued matches read their results at call time (the two Rust modules
// refer to each other). No runtime dispatch by a computed string name.
export function astOperators(t:Tokens,source:string[],out:string[],bindingOnly=false){
  for(const name of ["BinOpKind","AssignOpKind"]){
    const keys=enumeration(t,name,source,out);
    if(bindingOnly&&name==="AssignOpKind")continue;
    const impl=item(t,"impl",name);
    source.push(impl.head.join(" ")+" {");
    for(const method of name==="BinOpKind"?["as_str","name","precedence","fixity","is_comparison"]:["as_str"]){
      if(bindingOnly&&(method==="as_str"||method==="name"))continue;
      const fn=item(impl.body,"fn",method),b=fn.body;
      source.push(fn.tokens.join(" "));
      const start=top(b,"{"),ret=fn.head.at(-1)!;
      check(b.slice(0,start).join("").replace("*self","self")==="use"+name+"::*;matchself",b);
      const arms=matchArms(b.slice(start+1,-1)),remaining=new Set(keys);
      const table=ret==="str" || ret==="bool";
      const func=(name==="AssignOpKind"?"assign_":"bin_")+method;
      if(!table)out.push("let "+method+": (self: "+name+") => "+ret+";");
      out.push("export const "+func+" = "+(table?"":"(self: "+name+") => ("+method+" ??= ")+(bindingOnly?"enumEntries(Object.entries("+name+")":"cases("+name)+", {");
      for(const a of arms){
        const patterns=parts(a.pattern,"|").map(p=>{
          check(p.length===1 && remaining.delete(p[0]),p);
          return p[0];
        });
        const v=a.value[0]==="{"?a.value.slice(1,-1):a.value;
        if(table){
          check(v.length===1 && /^(?:true|false|".*")$/.test(v[0]),v);
          out.push("    "+JSON.stringify(patterns.join("|"))+": "+v[0]+",");
        }else{
          check(v[0]===ret && v[1]==="::" && v.length===3,v);
          out.push("        "+JSON.stringify(patterns.join("|"))+": "+v.join("").replace("::",".")+",");
        }
      }
      check(!remaining.size,[...remaining]);
      out.push(table?"});":"}))(self);","");
    }
    source.push("}");
    if(bindingOnly)continue;
    const n=top(t,name==="BinOpKind"?"BinOp":"AssignOp");
    check(t[n-1]==="type" && t.slice(n+1,n+6).join("")==="=Spanned<"+name+">",t.slice(n-2,n+8));
    source.push(t.slice(n-2,n+7).join(" "));
    out.push("export type "+t[n]+" = Spanned<"+name+">;","");
  }
  if(bindingOnly)return;
  const i=t.findIndex((x,i)=>x==="impl" && t.slice(i+1,i+7).join("")==="From<AssignOpKind>forBinOpKind");
  check(i>=0,t);
  const def=t.slice(i,groupEnd(t,i+7));
  source.push(def.join(" "));
  const b=item(def.slice(8,-1),"fn","from").body;
  check(b.slice(0,3).join("")==="matchop{",b);
  out.push("export const from_assign = arms([");
  for(const a of matchArms(b.slice(3,-1))){
    check(a.pattern[0]==="AssignOpKind" && a.value[0]==="BinOpKind",a.tokens);
    out.push("    [["+a.pattern.join("").replace("::",".")+"], "+a.value.join("").replace("::",".")+"],");
  }
  out.push("]);","");
}

export async function operatorFragment(input?:string){
  const file="rustc_ast/src/util/parser",target=resolve(import.meta.dir,"../output/"+file+".partial.ts");
  const t=rustTokens(input??await Bun.file(resolve(import.meta.dir,"../compiler/"+file+".rs")).text());
  const source=["use crate::ast::{self, AssignOpKind, BinOpKind};use crate::token::{self,Token};"];
  const out=['import { BinOpKind, AssignOpKind, bin_precedence, bin_fixity, bin_is_comparison } from "../ast.partial";',
    'import { TokenKind as token, Token } from "../token.partial";',
    'import { Some, None, Option } from "../../../../src/compat";',""];
  const def=item(t,"enum","AssocOp");
  const variants=parts(def.body).filter(p=>["Binary","AssignOp","Assign"].includes(p[0]));
  check(variants.map(p=>p.join("")).join()==="Binary(BinOpKind),AssignOp(AssignOpKind),Assign",def.body);
  source.push(def.head.join(" ")+" { "+variants.map(p=>p.join(" ")).join(",")+" }");
  enumeration(t,"Fixity",source,out);
  const impl=item(t,"impl","AssocOp");
  const fn=item(impl.body,"fn","from_token"),start=top(fn.body,"{");
  source.push(impl.head.join(" ")+" {",fn.head.join(" ")+" { "+fn.body.slice(0,start+1).join(" "));
  out.push("export class AssocOp {",
    "    constructor(readonly bin_op: BinOpKind | null, readonly aop: AssignOpKind | null) {}",
    "    static from_token(t: Token): Option<AssocOp> {",
    "        if (typeof t.kind !== \"number\") return None;",
    "        operators ??= new Map([");
  const entries:string[]=[];
  for(const a of matchArms(fn.body.slice(start+1,-1))){
    if(a.pattern.includes("LArrow") || a.value.includes("Range") || a.value.includes("Cast"))continue;
    const pat=a.pattern.join(""),v=a.value.join("");
    check(pat==="_"?v==="None":/^token::\w+$/.test(pat) && /^Some\((Assign|Binary\(BinOpKind::\w+\)|AssignOp\(AssignOpKind::\w+\))\)$/.test(v),a.tokens);
    source.push(a.tokens.join(" "));
    if(pat!=="_")entries.push("            ["+pat.replace("::",".")+", "+v.replace("::",".")+"],");
  }
  source.push("} }");
  out.push(...entries,"        ]);","        return operators.get(t.kind) ?? None;","    }");

  for(const method of ["precedence","fixity","is_comparison"]){
    const f=item(impl.body,"fn",method),start=top(f.body,"{");
    source.push(f.head.join(" ")+" { "+f.body.slice(0,start+1).join(" "));
    const arms=matchArms(f.body.slice(start+1,-1));
    const binary=arms.find(a=>a.pattern[0]==="Binary"),assign=arms.find(a=>a.pattern[0]==="Assign");
    check(binary && assign && binary.value.join("")===binary.pattern[2]+"."+method+"()",f.body);
    const n=top(assign.pattern,"|",top(assign.pattern,"|")+1);
    source.push(binary.tokens.join(" "),assign.pattern.slice(0,n).join(" ")+" => "+assign.value.join(" ")+",","} }");
    out.push("    "+method+"() {","        return this.bin_op !== null ? bin_"+method+"(this.bin_op) : "+assign.value.join("").replace("::",".")+";","    }");
  }
  source.push("}");
  out.push("}","const Assign = new AssocOp(null, null);",
    "function Binary(op: BinOpKind) { return new AssocOp(op, null); }",
    "function AssignOp(op: AssignOpKind) { return new AssocOp(null, op); }",
    "let operators: Map<token, Option<AssocOp>>;","");
  enumeration(t,"ExprPrecedence",source,out);
  const ts=out.join("\n");
  return {target,ts,report:checkSimilarity(file+".rs 片段",source.join("\n"),ts)};
}
if(import.meta.main){
  const {target,ts,report}=await operatorFragment();
  console.log(report);
  await Bun.write(target,ts);
}

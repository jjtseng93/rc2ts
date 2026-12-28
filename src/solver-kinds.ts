// Lower contiguous trait predicates whose body tests tuple variants or
// alternatives thereof. The outer and nested enum names are resolved
// independently so that a similarly named variant cannot bind by accident.
import {bind,inside,read} from "./choice-head";
import {definition} from "./expansion-bridge";
import {parts,type Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {members} from "./receiver-types";
import {memberName,typeName} from "./record-fields";
import type {RecordIndex,RecordScope} from "./record-index";
import {ty} from "./solver-match";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";

export function kindPredicates(ctx:RecordIndex,s:RecordScope){
  const root=definition(s,"ty::TyKind","enum","rustc_type_ir::ty_kind");
  definition(s,"ty::InferTy","enum",root.id);
  signature(s,"pub trait IntoKind{type Kind; fn kind(self)->Self::Kind;}");
  signature(s,"IntoKind<Kind=ty::TyKind<I>>");
  const enums=new Map<string,Map<string,Row>>();
  for(const id of ["TyKind","InferTy"]){
    const row=root.source().items.get(id)!.row;
    const variants=parts(row.slice(row.indexOf("{")+1,-1),true);
    enums.set(id,new Map(variants.map(row=>[typeName(row[0]),row])));
  }
  const arities=new Map([["Infer",1],["Float",1],["Int",1],["Uint",1],["Error",1],["FnPtr",2],
    ["TyVar",1],["IntVar",1],["FloatVar",1]]);
  function pattern(row:Row,kind:string):string{
    const a=read(row,"ty::@name(@@@body)");
    const name=typeName(a.name[0]);
    const v=s.variant(["ty",name]),decl=enums.get(kind)?.get(name);
    need(v?.owner.id===root.id&&v.name===kind&&decl&&Object.hasOwn(ty,name),"unbound pattern "+name);
    const args=parts(inside(decl.slice(1),"("));
    need(args.length===arities.get(name),"changed arity of "+name);
    const sub=a.body;
    if(name==="Infer"){
      need(args[0].join("")==="InferTy","nested kind");
      return "ty."+name+"("+pattern(sub,"InferTy")+")";
    }
    need(sub.length===1&&sub[0]===(args.length===1?"_":".."),"wildcard pattern "+name);
    return "ty."+name+"(_)";
  }
  const decl=s.source().items.get("Ty")!;
  const methods=[...members(decl.row,decl.row.indexOf("{"))];
  const detached:string[]=[],rust:string[]=[];
  let started=false;
  for(const m of methods){
    const a=bind(m.row,"fn @name(self)->bool{matches!(self.kind(),@@@patterns)}");
    if(!a){if(started)break;continue;}
    started=true;
    const parts:string[]=[];let i=0;
    for(let j=0;j<=a.patterns.length;j++){
      if(j===a.patterns.length||a.patterns[j]==="|"){
        parts.push(pattern(a.patterns.slice(i,j),"TyKind"));i=j+1;
      }
    }
    rust.push(m.row.join(" "));
    detached.push("    "+memberName(a.name[0])+"(self: Ty) {\n        return matches(self.kind(), "+parts.join(", ")+")\n    },");
  }
  need(detached.some(x=>x.includes(" is_ty_var(")),"type variable predicate");
  const names=(kind:string,except?:string)=>[...enums.get(kind)!.keys()].filter(x=>x!==except).map(x=>JSON.stringify(x)).join("|");
  ctx.inputs(s,`type Kind = { tag: "Infer"; value: { tag: ${names("InferTy")} } } | { tag: ${names("TyKind","Infer")} };
export interface Ty { kind():Kind }
`);
  const code=`import { matches, _, ty } from "@rc2ts/snapshot";
import type { Ty } from "./@inherent";
export const impl = {
${detached.join("\n")}
}
`;
  const original="use crate::{self as ty};"+rust.join("\n");
  checkSimilarity(s.id+"::Ty::kind predicates",original,code);
  return ctx.provide(s,"kind",code);
}

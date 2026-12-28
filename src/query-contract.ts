// Resolve operands of external queries before describing callable inputs.
import {ensure} from "./body-inputs";
import {sameBinding} from "./input-shapes";
import {shape} from "./record-repetitions";
import {variants} from "./record-fields";
import type {RecordBinding,RecordScope} from "./record-index";
import {decl,formals,members} from "./receiver-types";

export function find(s:RecordScope,path:string){
  const b=s.find(path.split("::"));
  ensure(b?.owner.local,"unresolved type "+path);
  return b;
}
export function same(s:RecordScope,path:string,b:RecordBinding){
  ensure(sameBinding(s.find(path.split("::")),b),"unmatched type "+path);
}
export function operation(b:RecordBinding,owner:RecordScope,params:string,text:string){
  same(owner,b.name,b);
  const hit=owner.source().implementations.some(({row,start})=>{
    const i=row.indexOf("{",start);
    if(!shape(row.slice(start,i),"impl "+params+b.name+params))return false;
    return [...members(row,i)].some(d=>d.vis==="pub"&&shape(d.row.slice(d.start,d.row.indexOf("{",d.start)),text));
  });
  ensure(hit,"missing input operation "+text);
}
export function entries(b:RecordBinding){
  const {row}=decl(b);
  ensure(b.kind==="enum","expected input enum");
  return variants(row.slice(formals(b).end+1,-1));
}

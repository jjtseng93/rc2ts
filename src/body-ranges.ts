// ops::Range is a mutable, non-Copy iterator. The newer core::range::Range
// has different ownership semantics and must not share this representation.
import {ensure} from "./body-inputs";
import {ident,integer,big,term,value,type BodyValues,type Term,type Value} from "./body-values";
import {sameBinding} from "./input-shapes";
import type {Row} from "./item-syntax";
import type {RecordBinding,RecordScope} from "./record-index";
import {groupEnd} from "./rust-tokens";
import type {Use} from "./use";

const verified=new WeakSet<RecordScope>();
function isRange(b?:RecordBinding){
  return b?.kind==="struct"&&!b.owner.local&&b.name==="Range"&&/^(?:core|std)::ops::(?:range::)?Range$/.test(b.external??"");
}
function verify(b:RecordBinding){
  if(verified.has(b.owner))return;
  const row=b.owner.libraryTokens?.();
  ensure(row&&sameBinding(b.owner.find(["Range"]),b),"missing Range declaration");
  let hits=0;
  for(let i=0;i<row.length;i++){
    if(["(","[","{"].includes(row[i])){i=groupEnd(row,i)-1;continue;}
    if(row[i]!=="pub"||row[i+1]!=="struct"||row[i+2]!=="Range")continue;
    const p=row[i+4];
    ensure(row[i+3]==="<"&&/^[A-Za-z_]\w*$/.test(p)&&row[i+5]===">"&&row[i+6]==="{","expected Range<Idx>");
    const end=groupEnd(row,i+6)-1,fields:Row=[];
    for(let j=i+7;j<end;j++){
      if(row[j]==="#"&&row[j+1]==="["&&row[j+2]==="stable")j=groupEnd(row,j+1)-1;
      else fields.push(row[j]);
    }
    ensure(fields.join(" ").replace(/ ,$/,"")==="pub start : "+p+" , pub end : "+p,"invalid Range fields");
    hits++;
    i=end;
  }
  ensure(hits===1,"ambiguous Range declaration");
  verified.add(b.owner);
}
export const numericRange=(t:Term)=>t.args.length===1&&isRange(t.binding);

export class RangeValues{
  private local?:string;
  private decl?:RecordBinding;
  private used=false;
  private runtime=false;
  constructor(private space:BodyValues){}
  register(u:Use){
    if(u.vis||u.glob||u.extern||u.local==="_")return false;
    const s=this.space.ctx.scope,b=s.find(u.path);
    if(!b||!isRange(b))return false;
    ensure(!this.local&&!this.space.local.has(u.local)&&sameBinding(s.find([u.local]),b),"invalid Range import");
    this.decl=b;
    this.local=ident(u.local);
    return true;
  }
  external(b:RecordBinding,args:Term[]){
    if(!isRange(b))return;
    verify(b);
    const [item]=args;
    ensure(args.length===1&&integer(item.name)&&!big(item.name)&&!item.word&&!item.borrow&&
      !item.parameter&&!item.def&&!item.binding,"expected an integer range");
    return {...term("Range",item),binding:b};
  }
  private reference(t:Term,runtime:boolean){
    if(this.decl)ensure(sameBinding(this.decl,t.binding!),"inconsistent Range source");
    if(!this.local){
      ensure(!this.space.used.has("Range"),"shadowed Range");
      this.space.used.add("Range");
      this.local="Range";
    }
    this.used=true;
    this.runtime||=runtime;
    return this.local;
  }
  spelling(t:Term){
    if(numericRange(t))return this.reference(t,false)+"<"+this.space.spelling(t.args[0])+">";
  }
  projection(t:Term,args:Row){
    if(numericRange(t))return 'import("@rc2ts/std-iter").Range<'+args[0]+'>';
  }
  field(t:Term,name:string){
    if(numericRange(t)&&(name==="start"||name==="end"))return {type:t.args[0],name};
  }
  literal(first:Value,last:Value,want?:Term){
    const b=want&&numericRange(want)?want.binding:this.decl;
    if(!b)return;
    const t=this.external(b,[first.type])!;
    const ctor=this.reference(t,true)+"<"+this.space.spelling(first.type)+">";
    return value(t,"new "+ctor+"("+first.ts+", "+last.ts+")",true);
  }
  publish(){
    if(!this.local)return;
    ensure(this.used,"unused Range import "+this.local);
    const name=this.local==="Range"?"Range":"Range as "+this.local;
    return 'import { '+(this.runtime?"":"type ")+name+' } from "@rc2ts/std-iter";';
  }
}

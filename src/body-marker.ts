// PhantomData is a unit struct. It carries its argument in the type
// system only. Keep it distinct from null (None) and from user markers.
import {ensure} from "./body-inputs";
import {ident,term,value,type BodyValues,type Term,type Variables} from "./body-values";
import {sameBinding} from "./input-shapes";
import type {Row} from "./item-syntax";
import type {RecordBinding,RecordScope} from "./record-index";
import {groupEnd} from "./rust-tokens";
import type {Path} from "./body-syntax";
import type {Use} from "./use";

const verified=new WeakSet<RecordScope>();
function verifyUnit(b:RecordBinding){
  if(verified.has(b.owner))return;
  const row=b.owner.libraryTokens?.();
  ensure(row&&sameBinding(b.owner.find([b.name]),b),"missing marker declaration");
  let hits=0;
  for(let i=0;i<row.length;i++){
    if(["(","[","{"].includes(row[i])){i=groupEnd(row,i)-1;continue;}
    if(row[i]!=="pub"||row[i+1]!=="struct"||row[i+2]!==b.name)continue;
    const param=row[i+4],stop=row.indexOf(">",i+4);
    ensure(row[i+3]==="<"&&/^[A-Za-z_]\w*$/.test(param)&&stop>i+4&&row[stop+1]===";"&&
      ["",":PointeeSized",":?Sized"].includes(row.slice(i+5,stop).join("")),"expected a unit marker with one type argument");
    hits++;
  }
  ensure(hits===1,"ambiguous marker declaration");
  verified.add(b.owner);
}
function marker(b?:RecordBinding){
  return b?.kind==="struct"&&!b.owner.local&&b.name==="PhantomData"&&
    /^(?:core|std)::marker::PhantomData$/.test(b.external??"");
}
export const phantom=(t:Term)=>t.args.length===1&&marker(t.binding);

export class MarkerValues{
  private local?:string;
  private used=false;
  private runtime=false;
  constructor(private space:BodyValues){}
  register(u:Use){
    if(u.vis||u.glob||u.extern||u.local==="_")return false;
    const s=this.space.ctx.scope,b=s.find(u.path);
    if(!b||!marker(b))return false;
    ensure(!this.local&&!this.space.local.has(u.local)&&sameBinding(s.find([u.local]),b),"invalid marker import");
    this.local=ident(u.local);
    return true;
  }
  external(b:RecordBinding,args:Term[]){
    if(!marker(b))return;
    verifyUnit(b);
    ensure(args.length===1&&!args[0].region&&!/^\d+$/.test(args[0].name),"expected a PhantomData type argument");
    return {...term("PhantomData",args[0]),binding:b};
  }
  reference(runtime:boolean){
    if(!this.local){
      ensure(!this.space.used.has("PhantomData"),"shadowed native marker");
      this.space.used.add("PhantomData");
      this.local="PhantomData";
    }
    this.used=true;
    this.runtime||=runtime;
    return this.local;
  }
  spelling(t:Term){
    if(phantom(t))return this.reference(false)+"<"+this.space.spelling(t.args[0])+">";
  }
  projection(t:Term,args:Row){
    if(phantom(t))return 'import("@rc2ts/host").PhantomData<'+args[0]+'>';
  }
  constant(p:Path,vars:Variables,want?:Term){
    if(p.qualifier||vars.has(p.segments[0])||p.args.slice(0,-1).some(r=>r.length))return;
    if(p.segments.at(-1)!=="PhantomData"&&!(this.local&&p.segments.length===1&&ident(p.segments[0])===this.local))return;
    const b=this.space.ctx.scope.find(p.segments);
    if(!b||!marker(b))return;
    const fish=p.args.at(-1)!;
    ensure(fish.length<=1,"invalid marker arguments");
    const expected=want&&!want.borrow&&phantom(want)&&sameBinding(want.binding!,b)?want.args[0]:undefined;
    const arg=fish.length&&fish[0].join("")!=="_"?this.space.annotation(fish[0],vars):expected;
    ensure(arg,"cannot infer PhantomData type argument");
    return value(this.external(b,[arg])!,this.reference(true));
  }
  publish(){
    if(!this.local)return;
    ensure(this.used,"unused marker import "+this.local);
    const name=this.local==="PhantomData"?"PhantomData":"PhantomData as "+this.local;
    return 'import { '+(this.runtime?"":"type ")+name+' } from "@rc2ts/host";';
  }
}

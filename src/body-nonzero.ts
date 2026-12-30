// std-checked has exact u32 and u64 representations. Other integer widths
// need their own checked boundary before they can share this provider.
import {ensure} from "./body-inputs";
import {exact} from "./body-iter";
import {ident,term,value,type BodyValues,type Term,type Value,type Variables} from "./body-values";
import {sameBinding} from "./input-shapes";
import type {RecordBinding} from "./record-index";
import type {Expr,Path} from "./body-syntax";
import type {Row} from "./item-syntax";
import type {Use} from "./use";

type Evaluate=(x:Expr,out:Row,want?:Term)=>Value;
const standard=(b?:RecordBinding)=>b?.kind==="struct"&&b.name==="NonZero"&&
  /^(?:core|std)::num::(?:nonzero::)?NonZero$/.test(b.external??"");
const supported=(t:Term)=>!t.borrow&&!t.binding&&!t.def&&!t.word&&!t.parameter&&(t.name==="u32"||t.name==="u64");
export const nonZero=(t:Term)=>standard(t.binding)&&t.args.length===1&&supported(t.args[0]);

export class NonZeroValues{
  private local?:string;
  private runtime=false;
  constructor(readonly space:BodyValues){}
  register(u:Use){
    if(u.vis||u.glob||u.extern||u.local==="_")return false;
    const scope=this.space.ctx.scope,b=scope.find(u.path);
    if(!b||!standard(b))return false;
    ensure(!this.local&&!this.space.local.has(u.local)&&sameBinding(scope.find([u.local]),b),"invalid NonZero import");
    this.local=ident(u.local);
    return true;
  }
  external(b:RecordBinding,args:Term[]){
    if(!standard(b))return;
    ensure(args.length===1&&supported(args[0]),"unsupported NonZero argument");
    return {...term("NonZero",...args),binding:b};
  }
  private use(runtime=false){
    this.runtime||=runtime;
    return this.local??this.space.helper("NonZero",runtime);
  }
  spelling(t:Term){
    if(nonZero(t))return this.use()+"<"+this.space.spelling(t.args[0])+">";
  }
  projection(t:Term,args:Row){
    if(nonZero(t))return 'import("@rc2ts/compat").NonZero<'+args[0]+'>';
  }
  publish(){
    if(!this.local)return;
    const name=this.local==="NonZero"?"NonZero":"NonZero as "+this.local;
    return 'import { '+(this.runtime?"":"type ")+name+' } from "@rc2ts/compat";';
  }
  call(p:Path,vars:Variables,args:Expr[],out:Row,want:Term|undefined,emit:Evaluate){
    const path=p.segments.slice(0,-1);
    if(p.qualifier||!path.length||p.segments.at(-1)!=="new"||vars.has(path.join("::")))return;
    const b=this.space.ctx.scope.find(path);
    if(!b||!standard(b))return;
    const fish=p.args.at(-2)!;
    ensure(args.length===1&&fish.length<=1&&!p.args.at(-1)!.length&&!p.args.slice(0,-2).some(a=>a.length),"invalid NonZero::new");
    const explicit=fish[0]&&fish[0].join("")!=="_"?this.space.annotation(fish[0],vars):undefined;
    const target=want?.name==="Option"&&!want.binding&&!want.def?want.args[0]:undefined;
    const expected=target&&nonZero(target)?target.args[0]:undefined;
    const v=emit(args[0],out,explicit??expected);
    if(explicit)exact(v.type,explicit);
    if(expected)exact(v.type,expected);
    const t=this.external(b,[v.type])!;
    return value(term("Option",t),this.use(true)+".new("+v.ts+")");
  }
  method(input:Value,name:string,args:Expr[],fish:Row[]){
    if(!nonZero(input.type))return;
    ensure(!args.length&&!fish.length&&(name==="get"||name==="trailing_zeros"),"unsupported NonZero method "+name);
    const item=input.type.args[0];
    if(name==="get")return value(item,input.ts+".get_"+item.name+"()");
    return value(term("u32"),input.ts+".trailing_zeros()");
  }
}

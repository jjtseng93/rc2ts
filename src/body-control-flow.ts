// ControlFlow<B, ()> has the ABI already used by VisitorResult. Continue
// is undefined. Break(()) needs its own value (null), even in a callback.
import type {RecordBinding,RecordScope} from "./record-index";
import type {Use} from "./use";
import type {Row} from "./item-syntax";
import type {Expr,Path} from "./body-syntax";
import type {MatchPath} from "./body-match";
import type {StandardBindings} from "./body-standard-bindings";
import {borrowed,ident,plain,term,unit,value,type Term,type Value,type Variables} from "./body-values";
import {sameBinding} from "./input-shapes";
import {groupEnd} from "./rust-tokens";
import {ensure} from "./body-inputs";

const verified=new WeakSet<RecordScope>();
const isFlow=(b?:RecordBinding)=>b?.kind==="enum"&&!b.owner.local&&b.name==="ControlFlow"&&
  /^(?:core|std)::ops::(?:control_flow::)?ControlFlow$/.test(b.external??"");
export const flowType=(t:Term)=>t.args.length===1&&isFlow(t.binding);
function verify(b:RecordBinding){
  const owner=b.owner;
  if(verified.has(owner))return;
  const row=owner.libraryTokens?.();
  ensure(row&&sameBinding(owner.find(["ControlFlow"]),b),"missing ControlFlow declaration");
  let count=0;
  for(let i=0;i<row.length;i++){
    if(["(","[","{"].includes(row[i])){i=groupEnd(row,i)-1;continue;}
    if(row[i]!=="pub"||row[i+1]!=="enum"||row[i+2]!=="ControlFlow")continue;
    const B=row[i+4],C=row[i+6];
    ensure(B!==C&&row.slice(i+3,i+12).join(" ")==="< "+B+" , "+C+" = ( ) > {","ControlFlow parameters");
    const end=groupEnd(row,i+11)-1,cases:Row=[];
    for(let j=i+12;j<end;j++){
      if(row[j]==="#"&&row[j+1]==="["&&["stable","lang"].includes(row[j+2]))j=groupEnd(row,j+1)-1;
      else cases.push(row[j]);
    }
    ensure(cases.join(" ").replace(/ ,$/,"")==="Continue ( "+C+" ) , Break ( "+B+" )","ControlFlow variants");
    count++;i=end;
  }
  ensure(count===1,"ambiguous ControlFlow declaration");
  verified.add(owner);
}
function unitType(t:Term){return t.name==="()"&&!t.borrow&&!t.pointee;}
function checkPayload(t:Term){
  ensure(!t.parameter&&!t.projection&&t.def?.kind!=="type"&&!t.opaqueIterator&&
    !["_","ControlFlow"].includes(t.name)&&(!t.borrow||t.name!=="()"),"ambiguous ControlFlow payload "+t.name);
  if(t.name==="Box"){
    ensure(!unitType(t.args[0]),"boxed unit as ControlFlow payload");
    checkPayload(t.args[0]);
  }
}
export class FlowValues{
  private local?:string;
  private binding?:RecordBinding;
  private used=false;
  private runtime=false;
  constructor(private space:StandardBindings){}
  register(u:Use){
    if(u.vis||u.glob||u.extern||u.local==="_")return false;
    const s=this.space.ctx.scope,b=s.find(u.path);
    if(!b||!isFlow(b))return false;
    ensure(!this.local&&!this.space.local.has(u.local)&&sameBinding(s.find([u.local]),b),"invalid ControlFlow import");
    this.binding=b;
    this.local=ident(u.local);
    return true;
  }
  external(b:RecordBinding,args:Term[]){
    if(!isFlow(b))return;
    verify(b);
    ensure(args.length===1||args.length===2&&unitType(args[1]),"expected ControlFlow<B, ()>");
    checkPayload(args[0]);
    return {...term("ControlFlow",args[0]),binding:b};
  }
  private reference(t:Term,runtime:boolean){
    if(this.binding)ensure(sameBinding(this.binding,t.binding!),"conflicting ControlFlow types");
    if(!this.local){
      ensure(!this.space.used.has("ControlFlow"),"shadowed ControlFlow");
      this.space.used.add("ControlFlow");
      this.local="ControlFlow";
      this.binding=t.binding;
    }
    this.used=true;
    this.runtime||=runtime;
    return this.local;
  }
  spelling(t:Term){
    if(flowType(t))return this.reference(t,false)+"<"+(unitType(t.args[0])?"null":this.space.spelling(t.args[0]))+">";
  }
  projection(t:Term,args:Row){
    if(flowType(t))return 'import("@rc2ts/collections").ControlFlow<'+(unitType(t.args[0])?"null":args[0])+'>';
  }
  private variant(p:Path){
    const name=p.segments.at(-1);
    if((name!=="Break"&&name!=="Continue")||p.segments.length<2||p.qualifier)return;
    const b=this.space.ctx.scope.find(p.segments.slice(0,-1));
    if(b&&isFlow(b))return {name,b};
  }
  pattern(p:Path,t:Term):MatchPath|undefined{
    if(!flowType(t))return;
    const v=this.variant(p);
    if(!v)return;
    ensure(p.args.every(a=>!a.length)&&sameBinding(t.binding,v.b),"incorrect ControlFlow pattern");
    this.reference(t,false);
    return {kind:v.name==="Continue"?"flowContinue":unitType(t.args[0])?"flowBreakUnit":"flowBreak"};
  }
  field(t:Term,k:string|number,p?:Path){
    if(!p||!flowType(t)||!this.pattern(p,t))return;
    ensure(k===0||k==="0","ControlFlow payload index");
    const type=p.segments.at(-1)==="Continue"?unit:t.args[0];
    return {type:t.borrow?borrowed(type,t.borrow):type};
  }
  construct(p:Path,args:Expr[],vars:Variables,want:Term|undefined,emit:(x:Expr,t?:Term)=>Value){
    const v=this.variant(p);
    if(!v)return;
    ensure(args.length===1&&p.args.every((g,i)=>!g.length||i===p.args.length-2),"ControlFlow constructor arguments");
    const explicit=p.args.at(-2)!;
    let t=explicit.length?this.external(v.b,explicit.map(a=>this.space.annotation(a,vars))):want&&flowType(want)?plain(want):undefined;
    const next=v.name==="Continue";
    const input=emit(args[0],next?unit:t?.args[0]);
    if(!next)t??=this.external(v.b,[input.type]);
    ensure(t&&sameBinding(t.binding,v.b),"ambiguous ControlFlow constructor");
    const ctor=this.reference(t,true)+"."+v.name;
    if(next||unitType(t.args[0])){
      const call=ctor+(next?"()":"(null)");
      return value(t,input.ts==="undefined"?call:"("+input.ts+", "+call+")");
    }
    return value(t,ctor+"("+input.ts+")");
  }
  publish(){
    if(!this.local)return;
    ensure(this.used,"unused ControlFlow import");
    return 'import { '+(this.runtime?"":"type ")+"ControlFlow"+(this.local==="ControlFlow"?"":" as "+this.local)+' } from "@rc2ts/collections";';
  }
}

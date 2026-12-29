import {FunctionCx,Locals} from "../output/rustc_codegen_ssa/src/mir/locals";
import {Local,LocalRef,type OperandRef,type PlaceRef} from "../output/rustc_codegen_ssa/src/mir/locals.api";
import {with_no_trimmed_paths as printing} from "../output/rustc_middle/src/ty/print/pretty.thread_flags";
import {ExpectedFound,onTrace} from "../src/flow";

type T=OperandRef<string,number>["layout"]["ty"];
function ty(label:string){const t={} as T&{label:string};t.label=label;return t;}
function operand(t:T):OperandRef<string,number>{
  return {layout:layout(t),move_annotation:null,val:{} as OperandRef<string,number>["val"]};
}
function layout(ty:T){return {ty};}
const x=ty("型別🦀"),y=ty("型別🦀"),z=ty("substitution");
const place:PlaceRef<string,number>={layout:layout(z),val:{} as PlaceRef<string,number>["val"]};
const locals=Locals.empty<string,number>();
const calls:boolean[]=[];
const decls=new Map([[0,{ty:y}],[1,{ty:x}],[2,{ty:y}],[3,{ty:z}],[4,{ty:z}],[5,{ty:x}]]);
const fx=new FunctionCx<string,string,{Value:number}>(locals,
  {local_decls:i=>{const t=decls.get(i);if(!t)throw RangeError();return t;}},
  t=>{calls.push(t===z);return t===z?x:t;});
const events:string[]=[],guards:boolean[]=[],identity:boolean[]=[];
const stop=onTrace(event=>{
  events.push(event.fields?.level+" "+event.pattern);
  guards.push(printing.get());
  if(event.value instanceof ExpectedFound){const {expected,found}=event.value;identity.push(expected===x&&found===y);}
  else identity.push(event.value===undefined||event.value===(event.pattern==="local_ty"?x:y));
});
const initial=operand(y),kept=operand(x);
const before=locals.indices();
fx.initialize_locals([
  {tag:LocalRef.Place,op:null,place},
  {tag:LocalRef.UnsizedPlace,op:null,place},
  {tag:LocalRef.PendingOperand,op:null,place:null},
  LocalRef.operand(initial),
  {tag:LocalRef.PendingOperand,op:null,place:null},
  LocalRef.operand(kept)
]);
const iter=locals.indices(),ends=[iter.next(),iter.next_back()];
const copy=iter.clone();
const keys=[...iter];
const clone=[copy.next_back(),...copy,copy.next()];
const op=operand(y),unchanged=operand(y);
fx.define_local(Local.new(4),op);
fx.define_local(Local.new(2),unchanged);
const got=locals.index(Local.new(4)),old=locals.index(Local.new(3));
const tags:number[]=[];for(const i of locals.indices())tags.push(locals.index(i).tag);
stop();
console.log(JSON.stringify({
  before:before.next(),ends,keys,clone,exhausted:iter.next_back(),calls,events,guards,identity,
  after:printing.get(),tags,
  stored:got.tag===LocalRef.Operand&&got.op===op&&op.layout.ty===x,
  retained:old.tag===LocalRef.Operand&&old.op===initial&&initial.layout.ty===y&&unchanged.layout.ty===y
}));

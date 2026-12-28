// A trait used as a dictionary of associated functions. Instance functions
// take their Rust receiver explicitly. Default bodies live in the same
// class and can be overridden independently by a concrete implementation.
import {implementationItems} from "./associated-impl-syntax";
import {cacheState} from "./cache-state";
import {bind,inside,read} from "./choice-head";
import {binding} from "./flow-bindings";
import {sameBinding} from "./input-shapes";
import {close,functionHeader,parts,type Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {members} from "./receiver-types";
import {typeName,memberName} from "./record-fields";
import type {RecordIndex,RecordScope} from "./record-index";
import {need} from "./traversal-model";

const solve=["ComputeGoalFastPathOutcome","FetchEligibleAssocItemResponse","Goal","NoSolution","VisibleForLeakCheck"];
const ir=["CanonicalizerState","Const","InferCtxtLike","Interner","Region","TypeFoldable"];
const direct=["Debug","Deref",...solve,"Answer","ty",...ir];
const slots=["Predicate","Span","GenericArg","ParamEnv","Ty","Term","OpaqueTyId","GenericArgs","TraitAssocTermId","ImplId"];
// All types except the state are borrowed at the boundary. Keep nominal
// inputs distinct even when a particular method does not read their fields.
const inputTypes=`declare const input: unique symbol;
type Input<Name extends string, Args=[]>= { readonly [input]: [Name, Args] };
export type Debug = import("@rc2ts/linked").Debug;
export type Result<T,E> = {ok:true;value:T}|{ok:false;error:E};
export type Option<T> = T|null;
export type Vec<T> = import("@rc2ts/linked").Vec<T>;
export type Box<T> = T;
export interface Deref<T> { deref(): T }
export interface InferCtxtLike<I extends Interner> { cx(): I }
export interface Interner {
${slots.map(k=>"    readonly "+k+": unknown;").join("\n")}
}
export type AsInterner<I extends Interner> = I;
export interface Ctx {
    readonly Infcx: InferCtxtLike<this["Interner"]>;
    deref():this["Infcx"];
    readonly Interner: Interner;
}
export type TypeFoldable<I> = Input<"TypeFoldable", I>;
export type ComputeGoalFastPathOutcome = Input<"ComputeGoalFastPathOutcome">;
export type FetchEligibleAssocItemResponse<I> = Input<"FetchEligibleAssocItemResponse", I>;
export type Goal<I,T> = Input<"Goal",[I,T]>;
export type NoSolution = Input<"NoSolution">;
export type VisibleForLeakCheck = Input<"VisibleForLeakCheck">;
export type Answer<R,T> = Input<"Answer",[R,T]>;
export type Const<I> = Input<"Const", I>;
export type Region<I> = Input<"Region", I>;
export namespace ty {
    type UniverseIndex = Input<"UniverseIndex">;
    type CanonicalQueryInput<I,V> = Input<"CanonicalQueryInput", [I,V]>;
    type CanonicalVarValues<I> = Input<"CanonicalVarValues", I>;
    type AliasConst<I> = Input<"AliasConst", I>;
    type Unnormalized<I,T> = Input<"Unnormalized",[I,T]>;
    type RegionConstraint<I> = Input<"RegionConstraint", I>;
    type Canonicalized<V> = Input<"Canonicalized", V>;
    type Canonical<I,V> = Input<"Canonical", [I,V]>;
    type CanonicalVarKind<I> = Input<"CanonicalVarKind", I>;
    type TraitRef<I> = Input<"TraitRef", I>;
}
`;
const arities=new Map<string,number>([
  ["Debug",0],["ComputeGoalFastPathOutcome",0],["NoSolution",0],["VisibleForLeakCheck",0],["ty.UniverseIndex",0],
  ...["TypeFoldable","FetchEligibleAssocItemResponse","Const","Region","CanonicalizerState","Box","Option","Vec",
      "ty.CanonicalVarValues","ty.AliasConst","ty.RegionConstraint","ty.Canonicalized","ty.CanonicalVarKind","ty.TraitRef"].map(n=>[n,1] as const),
  ...["Answer","Result","Goal","ty.Unnormalized","ty.CanonicalQueryInput","ty.Canonical"].map(n=>[n,2] as const)
]);
function verify(s:RecordScope){
  const root=s.find(["ty"])?.owner;
  need(root?.local&&root.id==="rustc_type_ir"&&s.find(["Debug"])?.external==="core::fmt::Debug"&&
    s.find(["Deref"])?.external==="core::ops::deref::Deref","delegate imports");
  for(const name of [...solve,...ir,"Answer"]){
    const mod=solve.includes(name)?"solve":name==="Answer"?"transmute":null;
    const via=mod?root.child(mod):root;
    const b=binding(s,name);
    need(via&&sameBinding(via.find([name]),b),"verified delegate input "+name);
  }
  for(const key of arities.keys()){
    if(key.startsWith("ty.")){
      const b=s.find(key.split("."));
      need(b?.owner.local&&["type","struct","enum"].includes(b.kind)&&b.name===key.slice(3),key);
    }
  }
  for(const key of ["Fn","FnOnce","Box","Result","Option","Vec","Default","Sized"])need(s.prelude(key),"standard "+key);
  const infer=binding(s,"InferCtxtLike","trait"),interner=binding(s,"Interner","trait");
  signature(infer.owner,"pub trait InferCtxtLike:Sized{type Interner:Interner;fn cx(&self)->Self::Interner;");
  const row=interner.owner.source().items.get(interner.name)!.row;
  for(const name of slots)need(row.some((t,i)=>t==="type"&&row[i+1]===name&&row[i+2]===":"),"associated "+name);
  return interner;
}

function type(r:Row,g?:string):string{
  need(r.length,"expected type");
  if(r[0]==="&"){
    if(r[1]==="[")return "readonly "+type(inside(r.slice(1),"["),g)+"[]";
    return type(r.slice(r[1]==="mut"?2:1),g);
  }
  if(r[0]==="("){
    const fields=parts(inside(r,"("));
    return fields.length?"["+fields.map(t=>type(t,g)).join(", ")+"]":"void";
  }
  if(r[0]==="impl"){
    const f=read(r,"impl @fn @@args -> @@@ret");
    const args=parts(inside(f.args,"("));
    need(["Fn","FnOnce"].includes(f.fn[0])&&args.length===1,"single argument callback");
    return "(value: "+type(args[0],g)+") => "+type(f.ret,g);
  }
  if(r[0]==="<"){
    const slot=read(r,"<Self::Interner as Interner>::@slot").slot[0];
    need(slots.includes(slot),"associated Interner type");
    return 'AsInterner<Self["Interner"]>["'+slot+'"]';
  }
  if(bind(r,"Self::Interner"))return 'Self["Interner"]';
  if(r.length===1&&(r[0]===g||r[0]==="Self"))return r[0];
  const i=r.indexOf("<"),key=(i<0?r:r.slice(0,i)).join("").replaceAll("::",".");
  const args=i<0?[]:parts(r.slice(i+1,-1));
  need((i<0||close(r,i)===r.length-1)&&arities.get(key)===args.length,"unsupported type "+r.join(" "));
  return key+(args.length?"<"+args.map(t=>type(t,g)).join(", ")+">":"");
}

function method(r:Row){
  const h=functionHeader(r,0);
  need(h&&h.generics.length<=1&&h.predicates.length<=1,"delegate method");
  const generic=h.generics[0],g=generic?typeName(generic[0]):undefined;
  const bound=h.predicates[0]??generic;
  let suffix="";
  if(bound){
    need(g&&bound[0]===g&&bound[1]===":"&&(generic.length===1||generic===bound)&&!arities.has(g)&&g!=="Self","generic bound");
    suffix="<"+g+" extends "+type(bound.slice(2),g)+">";
  }
  const parameters=h.params.map((p,i)=>{
    if(!i&&bind(p,"&self"))return "self: Self";
    need(p[1]===":","named parameter");
    const name=p[0]==="_"?"_state":memberName(p[0]);
    return name+": "+type(p.slice(2),g);
  });
  const ret=h.result.length?type(h.result,g):"void";
  const signature=memberName(h.name)+suffix+"("+parameters.join(", ")+"): "+ret;
  const body=r.slice(h.body);
  if(bind(body,";"))return "    "+memberName(h.name)+"?"+signature.slice(memberName(h.name).length)+";";
  need(parameters[0]==="self: Self"&&!g,"default method receiver");
  if(bind(body,"{(**self).cx()}")&&ret==='Self["Interner"]'&&parameters.length===1)
    return "    "+signature+" { return self.deref().cx() }";
  if(bind(body,"{Default::default()}")&&ret==='Box<CanonicalizerState<Self["Interner"]>>'&&parameters.length===1)
    return "    "+signature+" { return new CanonicalizerState() }";
  need(bind(body,"{}")&&ret==="void","unsupported default method");
  return "    "+signature.slice(0,-6)+" {}";
}

export function delegateTrait(tokens:Row,index:()=>RecordIndex){
  if(!["trait","Deref","InferCtxtLike","CanonicalizerState","TypeFoldable"].every(t=>tokens.includes(t)))return;
  const plan=implementationItems(tokens,["trait"],false);
  if(!plan||plan.items.length!==1)return;
  const [{d,at}]=plan.items;
  const a=bind(d.row,`pub trait @trait:Deref<Target=Self::@context>+Sized @@body`);
  if(!a||a.context[0]!=="Infcx")return;
  const ctx=index(),s=ctx.scope;
  const imports=plan.groups.flat();
  need(imports.map(u=>u.local).join()===direct.join()&&imports.every(u=>!u.glob&&(u.local==="ty"?u.path.join("::")==="rustc_type_ir":sameBinding(s.find(u.path),s.find([u.local])!))),"delegate import bindings");
  const interner=verify(s);
  const [infcx,assoc,...methods]=members(d.row,d.row.indexOf("{"));
  read(infcx.row,"type @context:InferCtxtLike<Interner=Self::Interner>;",a);
  read(assoc.row,"type Interner:Interner;");
  const state=cacheState(ctx,binding(s,"CanonicalizerState","struct"),interner);
  const inputs=ctx.inputs(s,inputTypes);
  const lines=[...plan.notes(at),'import type { Ctx, AsInterner, Debug, Deref, Result, Option, Box, Vec,',
    "    "+[...solve,"Answer","ty",...ir.slice(1)].join(", ")+',',
    '} from "'+inputs+'";','import { CanonicalizerState } from "'+state.spec+'";',"",
    ...plan.notes(at+1),'export class '+typeName(a.trait[0])+'Defaults<Self extends Deref<Self["Infcx"]> & Ctx> {'];
  let pos=at+d.row.indexOf("{")+1+infcx.row.length+assoc.row.length;
  for(const m of methods){
    lines.push(...plan.notes(pos+1),method(m.row));
    pos+=m.row.length;
  }
  return [...lines,"}","export type "+typeName(a.trait[0])+"<S extends Ctx> = Required<"+typeName(a.trait[0])+"Defaults<S>>;",...plan.notes(Infinity),""].join("\n");
}

// Typeclass dictionaries are caller inputs, not fallback implementations.
// Verify each instantiated dispatch against the selected compiler sources.
import {inside,read} from "./choice-head";
import {top} from "./fragment";
import {parts,type Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {expandImports,importRules} from "./macro-imports";
import {find,same} from "./query-contract";
import type {RecordScope} from "./record-index";
import {groupEnd} from "./rust";
import {need} from "./traversal-model";
import type {Directives} from "./use";

function derive(s:RecordScope,path:string,attr:string){
  const b=find(s,path);
  need(b.owner.source().items.get(b.name)?.attrs.some(t=>t[0]==="derive"&&t.includes(attr)),attr+" for "+path);
}
function expansion(s:RecordScope,name:string){
  const t=s.source().tokens;
  const i=t.findIndex((v,j)=>v===name&&t[j-1]==="!"&&t[j-2]==="macro_rules")+1;
  need(i>0&&t[i]==="{",name+" definition");
  const end=groupEnd(t,i);
  const rules=importRules(t.slice(i+1,end-1),true);
  const start=t.indexOf(name,end)+2;
  need(start>end&&t[start-1]==="!"&&t[start]==="{",name+" invocation");
  const args=t.slice(start+1,groupEnd(t,start)-1);
  return {args:parts(args),expand:(entry:Row)=>{
    const rows=expandImports(rules,[...entry,","]);
    need(rows,name+" expansion");
    return rows;
  }};
}
export function verifyDecoder(s:RecordScope,d:Directives){
  const names=new Set(["PointeeSized","Decodable","TyDecoder","ty","Ty","mir","traits"]);
  for(const u of d.uses)need(!u.vis&&!u.extern&&!u.glob&&u.local===u.path.at(-1)&&names.delete(u.local),"decoder imports");
  for(const u of d.uses)if(u.local!=="PointeeSized")same(s,u.path.join("::"),find(s,u.local));
  const marker=d.uses.find(u=>u.local==="PointeeSized");
  need(marker&&s.find(marker.path)?.external==="core::marker::PointeeSized","marker path");
  need(!names.size&&!d.modules.length&&s.find(["PointeeSized"])?.external==="core::marker::PointeeSized","reference decoder");
  const codec=find(s,"TyDecoder").owner,ser=find(s,"Decodable").owner;
  const ir=find(codec,"rustc_type_ir::InternerDecoder").owner;
  same(codec,"Decodable",find(s,"Decodable"));same(codec,"Ty",find(s,"Ty"));
  same(s,"ty::Ty",find(s,"Ty"));
  signature(ser,"pub trait Decodable<D:Decoder>:Sized{fn decode(d:&mut D)->Self;}");
  signature(ser,"fn read_usize(&mut self)->usize;");
  signature(codec,"pub trait TyDecoder<'tcx>:SpanDecoder+rustc_type_ir::InternerDecoder<Interner=TyCtxt<'tcx>>{");
  signature(ir,"pub trait InternerDecoder:Decoder{type Interner:Interner;fn interner(&self)->Self::Interner;}");
  signature(find(s,"ty::List").owner,"pub type List<T>=RawList<(),T>;");
  const list=find(s,"ty::ListWithCachedTypeInfo").owner;
  signature(list,"pub type ListWithCachedTypeInfo<T>=RawList<TypeInfo,T>;");
  signature(list,"pub struct TypeInfo{flags:TypeFlags,outer_exclusive_binder:DebruijnIndex,}");
  signature(find(s,"ty::Clauses").owner,"pub type Clauses<'tcx>=&'tcx ListWithCachedTypeInfo<Clause<'tcx>>;");
  return find(s,"ty::TyCtxt").owner;
}
export function verifyElement(s:RecordScope,key:string){
  const codec=find(s,"TyDecoder").owner,ir=find(codec,"rustc_type_ir::InternerDecoder").owner;
  if(key==="PolyExistentialPredicate"){
    signature(find(s,"ty::"+key).owner,"pub type PolyExistentialPredicate<'tcx>=ty::Binder<'tcx,ExistentialPredicate<'tcx>>;");
    signature(find(s,"ty::Binder").owner,"pub type Binder<'tcx,T>=ir::Binder<TyCtxt<'tcx>,T>;");
    derive(ir,"ty::ExistentialPredicate","Decodable_NoContext");
    const rule=expansion(ir,"impl_binder_encode_decode"),arg=rule.args.find(r=>r.join("")==="ty::ExistentialPredicate<I>");
    need(arg,"existential binder");
    const impl=rule.expand(arg);
    read(impl.slice(top(impl,"impl",1)),`impl<I:Interner,D:rustc_serialize::Decoder>rustc_serialize::Decodable<D>
      for ty::Binder<I,ty::ExistentialPredicate<I>>
      where ty::ExistentialPredicate<I>:TypeVisitable<I>+rustc_serialize::Decodable<D>,
        I::BoundVarKinds:rustc_serialize::Decodable<D>,{
          fn decode(@decoder:&mut D)->Self@@body
        }`);
  }else if(key==="BoundVariableKind"||key==="Const"){
    signature(find(s,"ty::"+key).owner,"pub type "+key+"<'tcx>=ir::"+key+"<TyCtxt<'tcx>>;");
    if(key==="Const")signature(ir,"impl<I:Interner,D:InternerDecoder<Interner=I>>Decodable<D>for Const<I>where ConstKind<I>:Decodable<D>,{");
    else derive(ir,"ty::"+key,"Decodable_NoContext");
  }else{
    const path=key==="Ty"?key:"ty::"+key;
    same(codec,path,find(s,path));
    signature(codec,"impl<'tcx,D:TyDecoder<'tcx>>Decodable<D>for "+path+"<'tcx>{");
  }
}

export function arenaReferences(s:RecordScope,trait:string){
  const arena=find(s,"crate::arena::Arena").owner;
  same(arena,"RefDecodable",find(s,trait));
  same(arena,"TyDecoder",find(s,"TyDecoder"));
  const registrations=expansion(arena,"impl_ref_decodable_into_arena");
  const t=arena.source().tokens,index=top(t,"declare_arena")+2;
  need(t[index]==="{","arena declaration");
  const declared=parts(inside(t.slice(index,groupEnd(t,index)))).map(r=>r.slice(2).join(" "));
  signature(arena,`fn decode_arena_allocatable<'tcx,D,C,T>(decoder:&mut D)->&'tcx T
    where D:TyDecoder<'tcx>,T:ArenaAllocatable<'tcx,C>+Decodable<D>,{
      let value:T=Decodable::decode(decoder);
      decoder.interner().arena.alloc(value)
    }`);
  return (row:Row)=>{
    const path=row.slice(0,row.includes("<")?row.indexOf("<"):row.length).join("");
    derive(s,path,"TyDecodable");
    const ty=registrations.args.find(r=>r.slice(2).join(" ")===row.join(" ")&&r[0]===arena.id.split("::")[0]);
    need(ty&&declared.includes(ty.join(" ")),"typed arena allocation "+path);
    const impl=registrations.expand(ty);
    const a=read(impl.slice(0,groupEnd(impl,top(impl,"{"))),`impl<'tcx> RefDecodable<'tcx> for @@@ty {
      #[inline]fn decode(@decoder:&mut impl TyDecoder<'tcx>)->&'tcx Self{decode_arena_allocatable(@decoder)}
    }`);
    need(a.ty.join(" ")===ty.join(" "),"reference decoder registration");
  };
}

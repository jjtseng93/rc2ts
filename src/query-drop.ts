// Resolve a recursive predicate on borrowed type kinds. The wildcard
// alternatives are matched in order, including a nested inference tag
// that must be considered before the later catch-all.
import {bind,inside,print,read} from "./choice-head";
import {binding} from "./flow-bindings";
import {outside,type Row} from "./item-syntax";
import {signature,variantTags} from "./lint-handler";
import {entries,find,same} from "./query-contract";
import {typeName} from "./record-fields";
import type {RecordBinding,RecordIndex,RecordScope} from "./record-index";
import {projectionUses} from "./record-projection";
import {matchRows} from "./record-repetitions";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";

function imports(scope:RecordScope,names:Row){
  const uses=projectionUses(scope,new Map(names.map(id=>[id,{id,value:false}])));
  need(uses.order.length===names.length&&names.every(id=>uses.order.includes(id)),"provider imports");
  return uses.lines;
}

export function defaultVectorPair(ctx:RecordIndex,b:RecordBinding){
  const {owner,name}=b,d=owner.source().items.get(name);
  need(d?.vis==="pub"&&owner.prelude("Vec")&&owner.prelude("Default")&&!owner.macro(["Default"])&&
    d.attrs.length===1&&d.attrs[0][0]==="derive"&&d.attrs[0].includes("Default"),"derived vector defaults");
  const a=read(d.row.slice(d.start),"struct @name<'@l>{pub @first:Vec<@x<'@l>>,pub @second:Vec<@y<'@l>>,}",{name:[name]});
  const fields=[a.x[0],a.y[0]];
  const types=fields.map(id=>{
    const t=binding(owner,id,"struct");
    need(t.owner.source().items.get(id)?.vis==="pub","vector element");
    return "export type "+id+"<tcx> = { readonly [identity]: readonly ["+JSON.stringify(t.owner.id+"::"+id)+", tcx] };";
  });
  // Reuse a complete query module when available. A standalone caller
  // with no provider can still request the independently checked projection.
  const data=ctx.load(owner);
  if(data?.includes("export class "+name+"<$tcx> {")&&[a.first[0],a.second[0]].every(k=>data.includes(k+": Vec<")))
    return ctx.link(owner);
  const input=ctx.inputs(owner,["declare const identity: unique symbol;",...types,"export type Vec<T> = T[];",""].join("\n"));
  const source=[...imports(owner,fields),d.row.join(" ")].join("\n");
  const ts=print(a,'import { @x, @y, Vec } from ')+JSON.stringify(input)+print(a,`;
export class @name<@l> {
    @first: Vec<@x<@l>> = [];
    @second: Vec<@y<@l>> = [];
}
`);
  checkSimilarity(owner.id+"::"+name,source,ts);
  return ctx.provide(owner,name,ts);
}
function alternatives(row:Row){
  const list:Row[]=[];
  for(let pos=0;pos<row.length;){
    const end=outside(row,"|",pos);
    need(end>pos&&end!==row.length-1,"empty pattern");
    list.push(row.slice(pos,end));pos=end+1;
  }
  return list;
}
class Cases {
  readonly tags=new Set<string>();
  readonly nested=new Set<string>();
  readonly values=new Map<string,string>();
  readonly ir:RecordScope;
  readonly kinds:ReturnType<typeof entries>;
  readonly inner:ReturnType<typeof entries>;
  constructor(readonly scope:RecordScope){
    const alias=find(scope,"ty::TyKind"),ir=find(alias.owner,"ir::TyKind");
    need(alias.kind==="type"&&ir.owner.id==="rustc_type_ir::ty_kind","type kind alias");
    signature(alias.owner,"pub type TyKind<'tcx>=ir::TyKind<TyCtxt<'tcx>>;");
    this.ir=ir.owner;this.kinds=entries(ir);this.inner=entries(binding(this.ir,"InferTy","enum"));
  }
  tag(id:string,nested=false){
    const v=this.scope.variant(["ty",id]);
    const name=nested?"InferTy":"TyKind",fields=(nested?this.inner:this.kinds).get(id);
    if(!v){
      // A type alias or a braced struct may share the value variant's
      // spelling. In that case verify the actual public enum glob.
      const b=find(this.scope,"ty::"+id),d=b.owner.source().items.get(b.name);
      need(!nested&&d&&(b.kind==="type"||b.kind==="struct"&&d.row.at(-1)==="}"),"variant shadow "+id);
      signature(find(this.scope,"Ty").owner,"pub use rustc_type_ir::*;");
      signature(this.ir.parent?.(),"pub use TyKind::*;");
    }else need(v.owner===this.ir&&v.name===name&&v.variant===id,"wrong variant "+id);
    need(fields&&!fields.fields,"case "+id);
    return fields.tuple??[];
  }
  take(id:string,types?:string){
    const fields=this.tag(id);
    need(!this.tags.has(id)&&(!types||fields.map(f=>f.join("")).join(",")===types),"invalid pattern "+id);
    this.tags.add(id);return fields;
  }
  unit(id:string,types:string){
    this.take(id,types);
    this.values.set(id,"TyKind."+id);
  }
  group(row:Row,nested:boolean){
    const patterns=alternatives(row).map(r=>{
      const p=bind(r,"ty::Infer(ty::@nested(_))");
      if(p){
        const key=typeName(p.nested[0]);
        need(nested&&!this.nested.has(key)&&this.tag("Infer")[0]?.join("")==="InferTy"&&
          this.tag(key,true).length===1,"inference alternatives");
        this.nested.add(key);
        this.values.set(key,"(_: Wild) => InferTy."+key);
        return "ty.Infer(ty."+key+"(_))";
      }
      const b=bind(r,"ty::@id"),d=b??read(r,"ty::@id@@args");
      const id=typeName(d.id[0]),fields=this.take(id);
      if(!fields.length){
        need(b,"unit alternative");
        this.values.set(id,"TyKind."+id);return "ty."+id;
      }
      const args=inside(d.args,"("),count=args.join("")===".."?1:fields.length;
      need(args.join("")===".."||args.join("")===Array(count).fill("_").join(","),"wildcard payload");
      if(id!=="Infer")this.values.set(id,"("+Array.from({length:count},(_,i)=>"_"+i+": Wild").join(", ")+") => TyKind."+id);
      return "ty."+id+"("+Array(count).fill("_").join(", ")+")";
    });
    return patterns.join(", ");
  }
  inputs(tcx:string){
    need(this.tags.size===this.kinds.size&&this.nested.size&&this.tags.has("Infer"),"incomplete type match");
    const rest=[...this.kinds.keys()].filter(n=>!["Adt","Array","Pat","Slice","Tuple","Closure","CoroutineClosure","Infer"].includes(n));
    return `${variantTags(this.ir,"TyKind")}
${variantTags(this.ir,"InferTy")}
export const _ = -1;
type Wild = typeof _;
// Nonnegative patterns select a kind. A negative pattern selects the
// nested inference discriminant by its bitwise complement.
type Pattern = number;
export const ty = {
${[...this.values].map(([name,value])=>"    "+name+": "+value+",").join("\n")}
    Infer: (tag: Wild | InferTy): Pattern => tag === _ ? TyKind.Infer : ~tag,
} as const;
export type Kind<tcx> =
    | { tag: TyKind.Infer; data: { tag: InferTy } }
    | { tag: TyKind.Pat | TyKind.Slice; ty: Ty<tcx> }
    | { tag: TyKind.Array; ty: Ty<tcx>; size: { try_to_target_usize(tcx: TyCtxt<tcx>): bigint | null } }
    | { tag: TyKind.Tuple; tys: readonly Ty<tcx>[] }
    | { tag: TyKind.Closure; args: { as_closure(): { tupled_upvars_ty(): Ty<tcx> } } }
    | { tag: TyKind.CoroutineClosure; args: { as_coroutine_closure(): { tupled_upvars_ty(): Ty<tcx> } } }
    | { tag: TyKind.Adt; def: { is_manually_drop(): boolean } }
    | { tag: ${rest.map(n=>"TyKind."+n).join(" | ")} };
// Give every kind the same layout while preserving payload identities.
// Only read a slot after checking that its alternative supplies it.
export function kind<tcx>(k: Kind<tcx>) {
    return {
        tag: k.tag,
        data: "data" in k ? k.data : null,
        ty: "ty" in k ? k.ty : null,
        size: "size" in k ? k.size : null,
        tys: "tys" in k ? k.tys : null,
        args: "args" in k ? k.args : null,
        def: "def" in k ? k.def : null,
    } as Kind<tcx>;
}
export interface Ty<tcx> { kind(): Kind<tcx> }
declare const identity: unique symbol;
export type TyCtxt<tcx> = {readonly [identity]: readonly [${JSON.stringify(tcx)}, tcx]};
export function matches<tcx>(k: Kind<tcx>, ...patterns: Pattern[]) {
    for (const p of patterns) {
        if (p >= 0 ? k.tag === p : k.tag === TyKind.Infer && k.data.tag === ~p) return true;
    }
    return false;
}
export function unimplemented(): never { throw Error("not implemented"); }
`;
  }
}
export function recursiveDrop(ctx:RecordIndex,b:RecordBinding){
  const {owner,name}=b,d=owner.source().items.get(name);
  need(d?.vis==="pub"&&!d.attrs.length&&owner.prelude("Some")&&owner.prelude("unimplemented")&&
    !owner.macro(["unimplemented"]),"recursive predicate");
  const a=read(d.row.slice(d.start),`fn @name<'@l>(@tcx:TyCtxt<'@l>,@input:Ty<'@l>)->bool{
    match @input.kind() @@body}`,{name:[name]});
  const rows=matchRows(["match","subject",...a.body],2);
  need(rows?.length===9,"type alternatives");
  const model=new Cases(owner);
  const [yes,recur,array,tuple,closure,coroutine,adt,no,unknown]=rows;
  read(yes.expr,"true");read(no.expr,"false");
  const first=model.group(yes.pattern,true);
  const inner=read(recur.pattern,"ty::Pat(@elem,_)|ty::Slice(@elem)",a);
  read(recur.expr,"@name(@tcx,@elem)",inner);
  model.unit("Pat","I::Ty,I::Pat"); model.unit("Slice","I::Ty");
  const fixed=read(array.pattern,"ty::Array(@elem,@size)",inner);
  read(array.expr,"match @size.try_to_target_usize(@tcx){Some(0)=>true,_=>@name(@tcx,@elem),}",fixed);
  model.unit("Array","I::Ty,Const<I>");
  const list=read(tuple.pattern,"ty::Tuple(@tys)",a);
  const item=read(tuple.expr,"@tys.iter().all(|@t|@name(@tcx,@t))",list);
  model.unit("Tuple","I::Tys");
  const captures=[closure,coroutine].map(({pattern,expr})=>{
    const p=read(pattern,"ty::@kind(_,@args)",a);
    const q=read(expr,"@name(@tcx,@args.@convert().tupled_upvars_ty())",p);
    const kind=q.kind[0];
    need(kind==="Closure"&&q.convert[0]==="as_closure"||kind==="CoroutineClosure"&&q.convert[0]==="as_coroutine_closure","closure fields");
    model.unit(kind,"I::"+kind+"Id,I::GenericArgs");
    const ty=find(owner,"Ty").owner;
    signature(ty.child("generic_args"),print(q,"pub fn @convert(self)->@kindArgs<TyCtxt<'tcx>>{".replace("@kindArgs",kind+"Args")));
    return print(q,"case ty.@kind: return @name(@tcx, k.args.@convert().tupled_upvars_ty());");
  });
  const def=read(adt.pattern,"ty::Adt(@def,_)");
  read(adt.expr,"if @def.is_manually_drop(){true}else{false}",def);
  model.unit("Adt","I::AdtDef,I::GenericArgs");
  const last=model.group(no.pattern,false);
  const never=read(unknown.pattern,"ty::@case(..)");
  model.take(never.case[0]);read(unknown.expr,"unimplemented!()");
  const ty=find(owner,"Ty").owner;
  same(owner,"TyCtxt",binding(ctx.scope,"TyCtxt"));
  signature(ty.child("sty"),"pub fn kind(self)->TyKind<'tcx>{");
  signature(ty.child("adt"),"pub fn is_manually_drop(self)->bool{");
  signature(model.ir.child("closure"),"pub fn tupled_upvars_ty(self)->I::Ty{");
  signature(model.ir.parent?.()?.child("sty")?.child("consts"),"pub fn try_to_target_usize(self,interner:I)->Option<u64>{");
  const source=[...imports(owner,["ty","Ty","TyCtxt"]),d.row.join(" ")].join("\n");
  const input="./"+ctx.relative(owner,"ty").split("/").at(-1);
  const ts='import { ty, Ty, TyCtxt, matches, _, unimplemented } from '+JSON.stringify(input)+';\n\n'+
    print({...fixed,...item},`export function @name<@l>(@tcx: TyCtxt<@l>, value: Ty<@l>): boolean {
    const k = value.kind();
    if (matches(k, ${first})) return true;
    switch (k.tag) {
        case ty.Pat:
        case ty.Slice: return @name(@tcx, k.ty);
        case ty.Array: {
            const { ty, size } = k;
            const n = size.try_to_target_usize(@tcx);
            if (n !== null && !n) return true;
            return @name(@tcx, ty);
        }
        case ty.Tuple: return k.tys.every(@t => @name(@tcx, @t));
        ${captures.join("\n        ")}
        case ty.Adt: {
            const def = k.def;
            if (def.is_manually_drop()) {
                return true;
            } else {
                return false;
            }
        }
    }
    if (matches(k, ${last})) return false;
    return unimplemented();
}
`);
  const spec=owner.id+"::"+name;
  checkSimilarity(spec,source,ts);
  ctx.provide(owner,"ty",model.inputs(binding(owner,"TyCtxt").owner.id+"::TyCtxt"));
  return {module:ctx.provide(owner,name,ts,spec),input:ctx.relative(owner,"ty")};
}

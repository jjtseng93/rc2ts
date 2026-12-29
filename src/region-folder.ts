// TypeFolder with a mutable binder depth. The traversal is owned by the
// incoming TypeFoldable, not by the visitor. Instantiate its receiver once
// per fold and pass the callback a by-value copy of the current index.
import {basename} from "node:path";
import {print,read} from "./choice-head";
import {definition,distinct} from "./expansion-bridge";
import {signature,variantTags} from "./lint-handler";
import {verifyEvent} from "./linked-schema";
import {stringToken} from "./record-code";
import type {RecordIndex,RecordScope} from "./record-index";
import {itemEnd} from "./rust";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";

export function binderDepth(ctx:RecordIndex,root:RecordScope,checked:boolean){
  const id="DebruijnIndex",t=root.source().tokens;
  const i=t.findIndex((v,i)=>v==="impl"&&t[i+1]===id&&t[i+2]==="{");
  const idx=root.orderedIndex?.([id]);
  need(i>=0&&idx&&idx.name===id,"ordered binder index");
  signature(root,"pub struct DebruijnIndex{const INNERMOST=0;}");
  const row=t.slice(i,itemEnd(t,i));
  const ops=["in","out"];
  const a=read(row,`impl DebruijnIndex{
    ${ops.map((op,n)=>`
      #[inline] #[must_use] pub fn shifted_${op}(self,@arg${n}:u32)->DebruijnIndex{
        DebruijnIndex::from_u32(self.as_u32() ${n?"-":"+"} @arg${n})
      }
      #[inline] pub fn shift_${op}(&mut self,@rhs${n}:u32){*self=self.shifted_${op}(@rhs${n});}`).join("\n")}
    #[inline] pub fn shifted_out_to_binder(self,@to:DebruijnIndex)->Self{
      self.shifted_out(@to.as_u32()-INNERMOST.as_u32())
    }
  }`);
  const base=basename(root.file,".rs");
  const code=print(a,`import {Idx,u32,INNERMOST} from "./${base}.idx"
export class DebruijnIndex extends Idx {
${ops.map((op,n)=>`    shifted_${op}(@arg${n}:u32):DebruijnIndex {
        return DebruijnIndex.from_u32(${checked?"":"("}this.as_u32()${n?"-":"+"}@arg${n}${checked?"":")>>>0"})
    }
    shift_${op}(@rhs${n}:u32){
        this.value=this.shifted_${op}(@rhs${n}).value
    }`).join("\n")}
    shifted_out_to_binder(@to:DebruijnIndex):DebruijnIndex {
        return this.shifted_out(@to.as_u32()-INNERMOST.as_u32())
    }
}
`);
  checkSimilarity(root.id+"::"+id,row.join(" "),code);
  // The orderedIndex contract verifies the macro's constructor, bound,
  // storage, comparisons and conversions. Use a mutable slot only for
  // the &mut shift operations. The inner constant itself is never aliased.
  ctx.provide(root,"idx",`
export type u32=number;
export class Idx {
    constructor(protected value:number){
        if(!Number.isInteger(value)||value<0||value>${idx.max})throw Error("invalid index");
    }
    get i(){return this.value}
    index(){return this.value}
    static from_u32<T extends Idx>(this:new(value:number)=>T,value:number){return new this(value)}
    as_u32(){return this.value}
}
export const INNERMOST={as_u32(){return 0}}
`);
  return ctx.provide(root,"binder",code);
}

export function regionFolder(ctx:RecordIndex,checked:boolean){
  const scope=definition(ctx.scope,"fold_regions","fn","rustc_type_ir::fold");
  const root=definition(scope,"ty::DebruijnIndex","struct","rustc_type_ir");
  const binder=definition(scope,"ty::BoundVarIndexKind","enum","rustc_type_ir::binder");
  const variant=scope.variant(["ty","ReBound"])?.owner;
  need(variant?.id==="rustc_type_ir::region_kind","bound region variant");
  signature(variant,"ReBound(BoundVarIndexKind,BoundRegion<I>),");
  signature(binder,"pub enum BoundVarIndexKind{Bound(DebruijnIndex),Canonical,}");
  signature(root.child("visit"),"fn has_regions(&self)->bool{self.has_type_flags(TypeFlags::HAS_REGIONS)}");
  definition(scope,"Interner","trait",root.id+"::interner");
  definition(scope,"TypeFolder","trait",scope.id);
  definition(scope,"TypeFoldable","trait",scope.id);
  definition(scope,"ty::Binder","struct",binder.id);
  definition(scope,"Region","struct",root.id+"::sty");
  const tokens=scope.source().tokens;
  const i=tokens.findIndex((t,i)=>t==="pub"&&tokens[i+1]==="fn"&&tokens[i+2]==="fold_regions");
  need(i>=0,"free region fold");
  let end=i;
  for(let j=0;j<4;j++)end=itemEnd(tokens,end);
  const row=tokens.slice(i,end);
  const a=read(row,`pub fn fold_regions<I: Interner, T>(
    @cx: I,
    @value: T,
    @f: impl FnMut(Region<I>, ty::DebruijnIndex) -> Region<I>,
) -> T
where
    T: TypeFoldable<I>,
{
    @value.fold_with(&mut @RegionFolder::new(@cx, @f))
}

pub struct @RegionFolder<I, F> {
    @cx: I,

    @current_index: ty::DebruijnIndex,

    @fold_region_fn: F,
}

impl<I, F> @RegionFolder<I, F> {
    #[inline]
    pub fn new(@cx: I, @fold_region_fn: F) -> @RegionFolder<I, F> {
        @RegionFolder { @cx, @current_index: ty::INNERMOST, @fold_region_fn }
    }
}

impl<I, F> TypeFolder<I> for @RegionFolder<I, F>
where
    I: Interner,
    F: FnMut(Region<I>, ty::DebruijnIndex) -> Region<I>,
{
    fn @cx(&self) -> I {
        self.@cx
    }

    fn fold_binder<T: TypeFoldable<I>>(&mut self, @t: ty::Binder<I, T>) -> ty::Binder<I, T> {
        self.@current_index.shift_in(1);
        let @t = @t.super_fold_with(self);
        self.@current_index.shift_out(1);
        @t
    }

    #[instrument(skip(self), level = "debug", ret)]
    fn fold_region(&mut self, @r: Region<I>) -> Region<I> {
        match @r.kind() {
            ty::ReBound(ty::BoundVarIndexKind::Bound(@debruijn), _)
                if @debruijn < self.@current_index =>
            {
                debug!(?self.@current_index, @@msg0);
                @r
            }
            ty::ReBound(ty::BoundVarIndexKind::Canonical, _) => {
                debug!(?self.@current_index, @@msg1);
                @r
            }
            _ => {
                debug!(?self.@current_index, @@msg2);
                (self.@fold_region_fn)(@r, self.@current_index)
            }
        }
    }
    @@@rest
}`);
  const msgs=[a.msg0,a.msg1,a.msg2].map(m=>{
    verifyEvent(scope,"debug",["?","self",".",a.current_index[0],",",m[0]]);
    const message=stringToken(m[0]);
    need(message!==undefined&&!/[{}]/.test(message),"literal fold trace");
    return JSON.stringify(message);
  });
  distinct([a.cx[0],a.f[0],a.value[0],a.RegionFolder[0],"ty","self","debug"]);
  distinct([a.cx[0],a.current_index[0],a.fold_region_fn[0],"ty","self","debug"]);
  distinct([a.r[0],a.debruijn[0],"ty","self","debug"]);
  const base=basename(scope.file,".rs");
  const head=print(a,`import {ty,Region,TypeFoldable,Interner,debug} from "./${base}.regions"
export function fold_regions<I extends Interner,T extends TypeFoldable<I,T>>(@cx:I,@value:T,@f:(@r:Region<I>,d:ty.DebruijnIndex)=>Region<I>):T{
 return @value.fold_with(@RegionFolder.new(@cx,@f))
}
export type @RegionFolder<I,F>={
 @cx():I
 @current_index:ty.DebruijnIndex
 @fold_region_fn:F
}
export const @RegionFolder={
 new<I extends Interner,F extends ty.FnMut<I>>(@cx:I,@fold_region_fn:F):@RegionFolder<I,F>&ty.TypeFolder<I> {
 const self:@RegionFolder<I,F>&ty.TypeFolder<I>={@current_index:ty.INNERMOST,@fold_region_fn,
 @cx():I{return @cx},
 fold_binder<T extends TypeFoldable<I,T>>(@t:ty.Binder<I,T>):ty.Binder<I,T>{

 self.@current_index.shift_in(1)
 @t=@t.super_fold_with(self)
 self.@current_index.shift_out(1)
 return @t
 },
 fold_region(@r:Region<I>):Region<I>{

 return ty.match(@r.kind(),
 ty.ReBound(ty.BoundVarIndexKind.Bound,(@debruijn)=>@debruijn.i<self.@current_index.i),()=>{
 debug(self.@current_index,"__msg0__")
 return @r
 },
 ty.ReBound(ty.BoundVarIndexKind.Canonical),()=>{
 debug(self.@current_index,"__msg1__")
 return @r
 },
 ()=>{
 debug(self.@current_index,"__msg2__")
 return (self.@fold_region_fn)(@r,ty.copy(self.@current_index))
 })
 },`).replace(/"__msg(\d)__"/g,(_,n)=>msgs[Number(n)]);
  const fields=[
    ["ty","I::Ty",'I["Ty"]'],["const","Const<I>","ty.Const<I>"],
    ["predicate","P","P"],["clauses","I::Clauses",'I["Clauses"]']
  ];
  let at=0;
  const lines=fields.map(([n,rs,ts])=>{
    const end=itemEnd(a.rest,at);
    const l=n==="predicate"?"<P:PredicateProxy<I>>":"",g=l?"<P extends ty.PredicateProxy<I>>":"";
    const b=read(a.rest.slice(at,end),
      "fn fold_"+n+l+"(&mut self,@x:"+rs+")->"+rs+"{if @x.has_regions(){@x.super_fold_with(self)}else{@x}}");
    need(b.x[0]!=="self","folder argument");
    at=end;
    return print(b,`    fold_${n}${g}(@x:${ts}):${ts}{
        if(@x.has_regions()){return @x.super_fold_with(self)}else{return @x}
    }`);
  });
  need(at===a.rest.length,"unexpected folder methods");
  const code=head+"\n"+lines.join(",\n")+"\n  }\n  return self\n }\n}\n";
  checkSimilarity(scope.id+"::fold_regions",row.join(" "),code);
  binderDepth(ctx,root,checked);
  const inputs=ctx.provide(scope,"regions",`import {DebruijnIndex} from "./lib.binder";
import {debug as trace} from "@rc2ts/linked";
export function debug(value:DebruijnIndex,pattern:string){trace(pattern)?.(ty.copy(value));}
interface Slot<I extends Interner,K extends keyof I>{
 has_regions():boolean;
 super_fold_with(folder:ty.TypeFolder<I>):I[K];
}
export interface Interner {
 readonly Ty:Slot<this,"Ty">;
 readonly Const:Slot<this,"Const">;
 readonly Clauses:Slot<this,"Clauses">;
 readonly Region:{kind():Kind};
}
export type Region<I extends Interner>=I["Region"];
export interface TypeFoldable<I extends Interner,T>{
 fold_with(folder:ty.TypeFolder<I>):T;
}
${variantTags(binder,"BoundVarIndexKind")}
${variantTags(variant,"RegionKind")}
type Kind={tag:RegionKind.ReBound;index:BoundVarIndexKind;debruijn:DebruijnIndex}|{tag:Exclude<RegionKind,RegionKind.ReBound>};
export class ty {
 static copy(value:DebruijnIndex){return DebruijnIndex.from_u32(value.i)}
 static get INNERMOST(){return DebruijnIndex.from_u32(0)}
 static get BoundVarIndexKind(){return BoundVarIndexKind}
 static ReBound(index:BoundVarIndexKind,test?:(d:DebruijnIndex)=>boolean){
 return {index,test}
 }
 static match<T>(r:Kind,
 a:ReturnType<typeof ty.ReBound>,f:()=>T,
 b:ReturnType<typeof ty.ReBound>,g:()=>T,h:()=>T):T{
 if(r.tag===RegionKind.ReBound){
 if(r.index===a.index&&(!a.test||a.test(r.debruijn)))return f()
 if(r.index===b.index&&(!b.test||b.test(r.debruijn)))return g()
 }
 return h()
 }
}
export namespace ty {
 export type DebruijnIndex=import("./lib.binder").DebruijnIndex
 export type Const<I extends Interner>=I["Const"]
 export type FnMut<I extends Interner>=(r:Region<I>,depth:DebruijnIndex)=>Region<I>
 export interface Binder<I extends Interner,T>{skip_binder():T; super_fold_with(folder:TypeFolder<I>):Binder<I,T>}
 export interface PredicateProxy<I extends Interner>{has_regions():boolean; super_fold_with(folder:TypeFolder<I>):this}
 export interface TypeFolder<I extends Interner>{
 cx():I
 fold_ty(t:I["Ty"]):I["Ty"]
 fold_region(r:Region<I>):Region<I>
 fold_const(c:I["Const"]):I["Const"]
 fold_clauses(c:I["Clauses"]):I["Clauses"]
 fold_binder<T extends TypeFoldable<I,T>>(t:ty.Binder<I,T>):ty.Binder<I,T>
 fold_predicate<P extends ty.PredicateProxy<I>>(p:P):P
 }
}
`);
  return {folder:ctx.provide(scope,"region",code),inputs};
}

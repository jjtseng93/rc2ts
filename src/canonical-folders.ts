// Canonical extension methods, projection closures and type folders.
// Resolve the expansion and the shared visitor/folder traits independently.
import {basename} from "node:path";
import {implementationItems} from "./associated-impl-syntax";
import {definition,distinct} from "./expansion-bridge";
import {flagConstants} from "./folder-erasure";
import {folderMethods} from "./folder-methods";
import {sameBinding} from "./input-shapes";
import type {Row} from "./item-syntax";
import {signature,variantTags} from "./lint-handler";
import {members} from "./receiver-types";
import type {RecordIndex} from "./record-index";
import {requireShape,type Capture} from "./record-repetitions";
import {groupEnd} from "./rust";
import {need} from "./traversal-model";
import {typeVisitor} from "./type-visitation";
import type {ResolveUse} from "./use";
import {substitute} from "./visitor-walker";

const quote=(s:string)=>JSON.stringify(s);
function inputs(ctx:RecordIndex,a:Capture){
  const s=ctx.scope;
  const expand=definition(s,"extension","macro","rustc_macros");
  signature(expand,"#[proc_macro_attribute] pub fn extension(attr:TokenStream,input:TokenStream)->TokenStream{extension::extension(attr,input)}");
  signature(expand.child("extension"),`quote!{
    #(#attrs)* #vis trait #trait_ {#(#headers)*}
    impl #generics #trait_ for #self_ty #wc {#(#items)*}
  }.into()`);
  const fold=definition(s,"TypeFolder","trait","rustc_type_ir::fold");
  for(const n of ["TypeFoldable","TypeSuperFoldable","PredicateProxy"])definition(s,n,"trait",fold.id);
  const visit=definition(s,"TypeVisitor","trait","rustc_type_ir::visit");
  for(const n of ["TypeVisitable","TypeSuperVisitable","TypeVisitableExt"])definition(s,n,"trait",visit.id);
  signature(visit,"fn has_type_flags(&self,flags:TypeFlags)->bool;");
  const ty=definition(s,"Ty","struct","rustc_middle::ty");
  definition(s,"TypeFlags","struct","rustc_type_ir::flags");
  definition(s,"ty::Clauses","type",ty.id);
  const args=definition(s,"ty::GenericArgs","struct",ty.id+"::generic_args");
  for(const [read,type] of [["ty","Ty"],["const","ty::Const"],["region","ty::Region"]])
    signature(args,`pub fn expect_${read}(self)->${type}<'tcx>`);
  signature(args,"pub fn as_tcx_slice(&self)->&'tcx [GenericArg<'tcx>]");
  const tcx=definition(s,"TyCtxt","struct",ty.id+"::context");
  signature(tcx,"pub "+a.highestCache+":Lock<FxHashMap<ty::Clauses<'tcx>,usize>>,");
  signature(tcx,"pub "+a.clausesCache+":Lock<FxHashMap<(ty::Clauses<'tcx>,&'tcx [ty::GenericArg<'tcx>]),ty::Clauses<'tcx>>>,");
  const aliases=definition(s,"Canonical","type","rustc_middle::infer::canonical");
  definition(s,"CanonicalVarValues","type",aliases.id);
  signature(aliases,"pub type Canonical<'tcx,V>=ir::Canonical<TyCtxt<'tcx>,V>;");
  signature(aliases,"pub type CanonicalVarValues<'tcx>=ir::CanonicalVarValues<TyCtxt<'tcx>>;");
  const canonical=definition(aliases,"ir::Canonical","struct","rustc_type_ir::canonical");
  definition(aliases,"ir::CanonicalVarValues","struct",canonical.id);
  signature(canonical,"pub struct Canonical<I:Interner,V>{pub value:V,pub max_universe:UniverseIndex,pub var_kinds:I::CanonicalVarKinds,}");
  signature(canonical,"pub struct CanonicalVarValues<I:Interner>{pub var_values:I::GenericArgs,}");
  signature(canonical,"pub fn len(&self)->usize{self.var_values.len()}");
  const binder=definition(s,"ty::BoundVarIndexKind","enum","rustc_type_ir::binder");
  signature(binder,"pub enum BoundVarIndexKind{Bound(DebruijnIndex),Canonical,}");
  const tags:Row=[];
  for(const key of ["Ty","Const","Region"]){
    const r=key==="Region",name=key+"Kind",module=key==="Ty"?"sty":r?"region":"consts";
    const owner=definition(s,"ty::"+name,"type",ty.id+"::"+module);
    const path=r?"IrRegionKind":"ir::"+name;
    signature(owner,`pub type ${name}<'tcx>=${path}<TyCtxt<'tcx>>;`);
    const b=owner.find(path.split("::"));
    need(b?.kind==="enum"&&b.name===name&&b.owner.id==="rustc_type_ir::"+key.toLowerCase()+"_kind","bound kind "+key);
    const variant=r?"ReBound":"Bound";
    if(key!=="Const")need(s.variant(["ty",variant])?.owner.id===b.owner.id,"bound variant "+variant);
    signature(b.owner,variant+"(BoundVarIndexKind,"+(r?"":"ty::")+"Bound"+key+"<I>),");
    need(binder.source().items.get("Bound"+key)?.row.join("").includes("pubvar:ty::BoundVar,"),"bound variable index");
    tags.push(variantTags(b.owner,name));
  }
  const storage=definition(s,"DelayedMap","struct","rustc_type_ir::data_structures::delayed_map");
  const table=ctx.load(storage);
  need(table?.includes("export abstract class DelayedMap<")&&table.includes("static default<"),"translated delayed map");
  const flags=flagConstants(ctx,"TypeFlags",[a.flag]),folder=folderMethods(ctx,fold),visitor=typeVisitor(ctx,visit);
  return `import type { TypeSuperFoldable } from ${quote(folder.spec)};
import type { TypeSuperVisitable } from ${quote(visitor.spec)};
export { TypeFolder, type TypeFoldable, type TypeSuperFoldable } from ${quote(folder.spec)};
export { TypeVisitor, type TypeVisitable, type TypeSuperVisitable } from ${quote(visitor.spec)};
export type { PredicateProxy, TypeVisitable as TypeVisitableExt } from ${quote(folder.inputs)};
export { TypeFlags } from ${quote(flags.spec)};
export { DelayedMap } from ${quote(ctx.link(storage))};
export { assert, assert_eq, type usize } from "@rc2ts/linked";

export interface Canonical<I,V> { value:V; var_kinds:{len():number}; max_universe:unknown }
export interface CanonicalVarValues<I> { var_values:GenericArgs<I>; len():number }
export interface TyCtxt<I> {
    readonly Ty: Ty<I>;
    readonly Region: Region<I>;
    readonly Const: Const<I>;
    readonly Clauses: Clauses<I>;
    readonly ErrorGuaranteed: unknown;
    readonly caches: {
        ${a.highestCache}: {lock():{entry(c:Clauses<I>):{or_insert_with(f:()=>number):number}}};
        ${a.clausesCache}: {lock():{get(k:CacheKey<I>):Clauses<I>|null; insert(k:CacheKey<I>,v:Clauses<I>):unknown}};
    }
}
type CacheKey<I> = [Clauses<I>, readonly Arg<I>[]];
type Slot<I,T> = TypeSuperFoldable<TyCtxt<I>,T> & TypeSuperVisitable<TyCtxt<I>>;
type Bound<K> = {tag:K; bound:{var:{as_usize():number}}} &
    ({index:BoundVarIndexKind.Canonical}|{index:BoundVarIndexKind.Bound; debruijn:unknown});
${tags.join("\n")}
${variantTags(binder,"BoundVarIndexKind")}
export const { Bound } = TyKind;
export const { ReBound } = RegionKind;
export interface Ty<I> extends Slot<I,Ty<I>> {
    kind():Bound<typeof Bound>|{tag:Exclude<TyKind,typeof Bound>; bound:null; node:unknown}
}
export interface Const<I> extends Slot<I,Const<I>> {
    kind():Bound<ConstKind.Bound>|{tag:Exclude<ConstKind,ConstKind.Bound>; bound:null; node:unknown}
}
export interface Region<I> {
    kind():Bound<typeof ReBound>&{node:unknown}|{tag:RegionKind.ReError;guar:unknown}|{tag:Exclude<RegionKind,typeof ReBound|RegionKind.ReError>;node:unknown}
}
export interface Clauses<I> extends Slot<I,Clauses<I>> {}
export interface Arg<I> { expect_ty():Ty<I>; expect_region():Region<I>; expect_const():Const<I> }
export interface GenericArgs<I> {
    at(index:number):Arg<I>;
    is_empty():boolean;
    as_tcx_slice():{prefix(n:number):readonly Arg<I>[]}
}
`;
}

function override(row:Row,a:Capture,visit:boolean){
  const b={...a},name=row[1],prefix=visit?"visit_":"fold_";
  if(name==="cx"&&!visit){
    requireShape(row,"fn cx(&self)->TyCtxt<'@lt>{self.@tcx}",b);
    return substitute("cx(): TyCtxt<$@lt> { return this.@tcx }",b);
  }
  const test="@v.has_type_flags(TypeFlags::@flag)",check="@v.has_type_flags(TypeFlags.@flag)";
  if(name==="fold_predicate"&&!visit){
    requireShape(row,`fn fold_predicate<@P:PredicateProxy<TyCtxt<'@lt>>>(&mut self,@v:@P)->@P{
        if ${test}{@v.super_fold_with(self)}else{@v}}`,b);
    distinct([b.v,"TypeFlags"]);
    return substitute(`fold_predicate<@P extends PredicateProxy<TyCtxt<$@lt>>>(this: this, @v: @P): @P {
        if (${check}) { return @v.super_fold_with(this) } else { return @v }
    }`,b);
  }
  if(name==="fold_clauses"&&!visit){
    requireShape(row,`fn fold_clauses(&mut self,@v:ty::Clauses<'@lt>)->ty::Clauses<'@lt>{
      if !${test}{return @v;}
      let @index=*self.@tcx.caches.@highestCache.lock().entry(@v).or_insert_with(||@highest(@v));
      let @args=&self.@vars.as_tcx_slice()[..=@index];
      if let Some(@v)=self.@tcx.caches.@clausesCache.lock().get(&(@v,@args)){
        @v
      }else{
        let @folded=@v.super_fold_with(self);
        self.@tcx.caches.@clausesCache.lock().insert((@v,@args),@folded);
        @folded
      }}`,b);
    Object.assign(a,{highestCache:b.highestCache,clausesCache:b.clausesCache});
    distinct([a.highestCache,a.clausesCache]);
    distinct([b.v,b.index,b.args,b.folded,b.highest,"cached","TypeFlags"]);
    return substitute(`fold_clauses(this: this, @v: ty.Clauses<$@lt>): ty.Clauses<$@lt> {
        if (!${check}) { return @v; }
        let @index = this.@tcx.caches.@highestCache.lock().entry(@v).or_insert_with(() => @highest(@v));
        let @args = this.@vars.as_tcx_slice().prefix(@index + 1);
        let cached = this.@tcx.caches.@clausesCache.lock().get([@v, @args]);
        if (cached !== null) {
            return cached
        } else {
            let @folded = @v.super_fold_with(this);
            this.@tcx.caches.@clausesCache.lock().insert([@v, @args], @folded);
            return @folded
        }
    }`,b);
  }
  need(name.startsWith(prefix),"canonical method "+name);
  const part=name.slice(prefix.length);
  need(["ty","const","region"].includes(part),"bound kind "+part);
  const ty=part==="ty",region=part==="region";
  const input=(ty?"Ty":region?"ty::Region":"ty::Const")+"<'@lt>",type=input.replace("::",".").replace("'","$");
  const tag=(ty?"ty::Bound":region?"ty::ReBound":"ty::ConstKind::Bound");
  const head="fn "+name+"(&mut self,@v:"+input+")"+(visit?"":"->"+input)+"{";
  const pattern=tag+"(ty::BoundVarIndexKind::Canonical,@bound)";
  const cond="k.tag === "+tag.replaceAll("::",".")+" && k.index === ty.BoundVarIndexKind.Canonical";
  const output=name+"(this: this, @v: "+type+")"+(visit?"":": "+type)+` {
        let k = @v.kind();
        if (${cond}) {
            let @bound = k.bound;`;
  if(visit){
    requireShape(row,head+`if let ${pattern}=@v.kind(){
      self.@max=self.@max.max(@bound.var.as_usize());
    }`+(region?"":`else if ${test}{@v.super_visit_with(self);}`)+"}",b);
    distinct([b.v,b.bound,"k","Math","TypeFlags","ty"]);
    return substitute(output+`
            this.@max = Math.max(this.@max, @bound.var.as_usize());
        }`+(region?"":` else if (${check}) {
            @v.super_visit_with(this);
        }`)+"\n    }",b);
  }
  const fallback=region?"@v":"@v.super_fold_with(self)";
  const cache=`{if !${test}{@v}else if let Some(&@v)=self.@cache.get(&@v){@v}else{
    let @res=@v.super_fold_with(self);assert!(self.@cache.insert(@v,@res));@res}}`;
  requireShape(row,head+`match @v.kind(){
    ${pattern}=>{self.@vars[@bound.var.as_usize()].expect_${part}()}
    _=>${ty?cache:fallback+","}}}`,b);
  distinct([b.v,b.bound,"k","TypeFlags","ty","cached","assert",...ty?[b.res]:[]]);
  return substitute(output+`
            return this.@vars.at(@bound.var.as_usize()).expect_${part}()
        }`+(ty?` else {
            if (!${check}) { return @v }
            let cached = this.@cache.get(@v);
            if (cached !== null) { return cached.value } else {
                let @res = @v.super_fold_with(this);
                assert(this.@cache.insert(@v, @res));
                return @res
            }
        }`:"\n        return "+fallback.replace("self","this"))+"\n    }",b);
}

export function canonicalFolders(tokens:Row,resolve:ResolveUse){
  if(!resolve.recordIndex||!["extension","DelayedMap","Canonical","TypeFolder","TypeVisitor","CanonicalVarValues"].every(t=>tokens.includes(t)))return;
  const plan=implementationItems(tokens,["fn","impl","struct"]);
  need(plan?.items.map(e=>e.kind).join()==="impl,fn,struct,impl,fn","canonical extension declarations");
  const ctx=resolve.recordIndex(),s=ctx.scope,{items,notes}=plan;
  const names=plan.groups.flat().map(u=>{
    const b=s.find([u.local]);
    need(!u.glob&&u.path.at(-1)===u.local&&b&&sameBinding(s.find(u.path),b),"canonical import "+u.local);
    return u.local;
  });
  const types=["DelayedMap","Ty","TyCtxt","TypeFlags","TypeFoldable","TypeFolder","TypeSuperFoldable",
    "TypeSuperVisitable","TypeVisitable","TypeVisitableExt","TypeVisitor"];
  const tail=["PredicateProxy","Canonical","CanonicalVarValues"];
  need(names.join()===["extension","ty",...types,...tail].join()&&["Default","Some","FnOnce"].every(n=>s.prelude(n)),"canonical imports");
  const [extension,entry,record,fold,highest]=items;
  const a:Capture={},r=extension.d.row,open=r.indexOf("{");
  requireShape(r.slice(0,open+1),`#[extension(pub trait @ext<'@lt,@V>)]
      impl<'@lt,@V> Canonical<'@lt,@V>{`,a);
  const methods=[...members(r,open)];
  need(methods.length===2,"extension method count");
  requireShape(methods[0].row,`fn @apply(&self,@tcx:TyCtxt<'@lt>,@vars:&CanonicalVarValues<'@lt>)->@V
    where @V:TypeFoldable<TyCtxt<'@lt>>,{self.@projected(@tcx,@vars,|@value|@value.clone())}`,a);
  requireShape(methods[1].row,`fn @projected<@T>(&self,@tcx:TyCtxt<'@lt>,@vars:&CanonicalVarValues<'@lt>,@project:impl FnOnce(&@V)->@T,)->@T
    where @T:TypeFoldable<TyCtxt<'@lt>>,{
      assert_eq!(self.var_kinds.len(),@vars.len());
      let @value=@project(&self.value);
      @instantiate(@tcx,@vars,@value)}`,a);
  requireShape(entry.d.row,`pub fn @instantiate<'@lt,@T>(@tcx:TyCtxt<'@lt>,@vars:&CanonicalVarValues<'@lt>,@value:@T,)->@T
    where @T:TypeFoldable<TyCtxt<'@lt>>,{
      if @vars.var_values.is_empty(){return @value;}
      @value.fold_with(&mut @folder{@tcx,@vars:@vars.var_values,@cache:Default::default(),})}`,a);
  requireShape(record.d.row,`struct @folder<'@lt>{
    @tcx:TyCtxt<'@lt>,@vars:ty::GenericArgs<'@lt>,@cache:DelayedMap<Ty<'@lt>,Ty<'@lt>>,}`,a);
  const f=fold.d.row,h=highest.d.row,fo=f.indexOf("{"),hi=h.indexOf("impl"),ho=h.indexOf("{",hi),end=groupEnd(h,ho);
  requireShape(f.slice(0,fo+1),"impl<'@lt> TypeFolder<TyCtxt<'@lt>> for @folder<'@lt>{",a);
  requireShape(h.slice(0,ho+1),`fn @highest<'@lt>(@clause:ty::Clauses<'@lt>)->usize{
    struct @visitor{@max:usize,}
    impl<'@lt> TypeVisitor<TyCtxt<'@lt>> for @visitor{`,a);
  requireShape(h.slice(end),"let mut @walk=@visitor{@max:0};@clause.visit_with(&mut @walk);@walk.@max}",a);
  const flag=f.indexOf("TypeFlags");
  need(flag>=0&&f[flag+1]==="::"&&f[flag+2]==="HAS_CANONICAL_BOUND","canonical flag");
  a.flag=f[flag+2];
  distinct([...names,...Object.entries(a).filter(([k])=>k!=="lt").map(([,n])=>n),"self","assert","assert_eq","usize","Math"]);
  const spec=quote("./"+basename(s.file,".rs")+".inputs");
  const lines=[...notes(1),"import { "+types.join(", ")+" } from "+spec+";",
    "import * as ty from "+spec+";","import { "+tail.join(", ")+", assert_eq, assert, usize } from "+spec+";","",
    ...notes(extension.at+1),substitute("export namespace @ext {",a)];
  function append(at:number,text:string){
    lines.push(...notes(at+1).map(n=>(text.match(/^ */)?.[0]??"")+n),substitute(text,a));
  }
  append(extension.at+open+1,`    export function @apply<$@lt, @V extends TypeFoldable<TyCtxt<$@lt>,@V>>(
        self: Canonical<$@lt,@V>, @tcx: TyCtxt<$@lt>, @vars: CanonicalVarValues<$@lt>
    ): @V {
        return @projected(self, @tcx, @vars, @value => @value.clone())
    }`);
  append(extension.at+open+1+methods[0].row.length,`    export function @projected<$@lt,@V,@T extends TypeFoldable<TyCtxt<$@lt>,@T>>(
        self: Canonical<$@lt,@V>, @tcx: TyCtxt<$@lt>, @vars: CanonicalVarValues<$@lt>, @project: (v: @V) => @T
    ): @T {
        assert_eq(self.var_kinds.len(), @vars.len());
        let @value = @project(self.value);
        return @instantiate(@tcx, @vars, @value)
    }
}`);
  append(entry.at,`export function @instantiate<$@lt,@T extends TypeFoldable<TyCtxt<$@lt>,@T>>(
    @tcx: TyCtxt<$@lt>, @vars: CanonicalVarValues<$@lt>, @value: @T
): @T {
    if (@vars.var_values.is_empty()) { return @value; }
    return @value.fold_with(new @folder(@tcx, @vars.var_values))
}`);
  append(record.at,"class @folder<$@lt> extends TypeFolder<TyCtxt<$@lt>> {");
  append(record.at+record.d.row.indexOf("GenericArgs"),"    constructor(readonly @tcx: TyCtxt<$@lt>, readonly @vars: ty.GenericArgs<$@lt>) { super() }");
  append(fold.at,"    @cache = DelayedMap.default<Ty<$@lt>, Ty<$@lt>>();");
  function methodsFor(row:Row,start:number,offset:number,visit:boolean){
    const expected=new Set(visit?["visit_ty","visit_region","visit_const"]:["cx","fold_ty","fold_region","fold_const","fold_predicate","fold_clauses"]);
    let pos=start+1;
    for(const m of members(row,start)){
      need(expected.delete(m.row[1]),"canonical method");
      pos+=m.row.length;
      const body=override(m.row,a,visit);
      const pad=visit?"        ":"    ";
      lines.push(...notes(offset+pos).map(n=>pad+n),...body.split("\n").map((line,i)=>(i?pad.slice(4):pad)+line));
    }
    need(!expected.size&&pos===row.length-1,"canonical impl methods");
  }
  methodsFor(f,fo,fold.at,false);
  lines.push("}","");
  append(highest.at,`function @highest<$@lt>(@clause: ty.Clauses<$@lt>): usize {
    class @visitor extends TypeVisitor<TyCtxt<$@lt>> {
        @max: usize = 0;`);
  methodsFor(h.slice(hi,end),ho-hi,highest.at+hi,true);
  append(highest.at+end,`    }
    let @walk = new @visitor();
    @clause.visit_with(@walk);
    return @walk.@max
}`);
  ctx.provide(s,"inputs",inputs(ctx,a));
  return [...lines,...notes(Infinity),""].join("\n");
}

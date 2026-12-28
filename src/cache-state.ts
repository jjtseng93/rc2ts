// Default-constructed scratch records. Inline and heap backed tables use
// the same typed arm binders. Forward only the projected methods.
import {bind,read,print} from "./choice-head";
import {binding} from "./flow-bindings";
import {includes} from "./clock-inputs";
import {signature} from "./lint-handler";
import {members,decl} from "./receiver-types";
import type {RecordBinding,RecordIndex,RecordScope} from "./record-index";
import {metadata} from "./record-repetitions";
import {need} from "./traversal-model";
import {checkSimilarity} from "./similarity";
import {sameBinding} from "./input-shapes";


function external(s:RecordScope,src:string){need(includes(s.packageTokens?.()??[],src),src);}

function hashMap(s:RecordScope,name:string){
  const b=s.find([name]);
  need(b?.kind==="type"&&b.name==="FxHashMap"&&b.owner.registry==="rustc-hash-2.1.4","Fx hash table");
  need(b.owner.find(["HashMap"])?.owner.id==="std::collections::hash::map","std map storage");
  external(b.owner,"pub type FxHashMap<K,V>=HashMap<K,V,FxBuildHasher>;");
  return b;
}

function table(ctx:RecordIndex,b:RecordBinding){
  const s=b.owner,d=decl(b),src=s.source();
  const a=read(d.row.slice(d.start),"enum @name<@k,@v>{Array(ArrayVec<(@k,@v),@limit>),Map(FxHashMap<@k,@v>),}");
  const array=s.find(["ArrayVec"]);
  need(array?.kind==="struct"&&array.name==="ArrayVec"&&array.owner.registry==="arrayvec-0.7.9","verified array storage");
  external(array.owner,"pub fn new()->ArrayVec<T,CAP>");
  external(array.owner,"pub const fn len(&self)->usize");
  external(array.owner,"pub const fn is_empty(&self)->bool");
  external(array.owner,"pub fn clear(&mut self)");
  hashMap(s,"FxHashMap");
  signature(s,"use arrayvec::ArrayVec;");
  signature(s,"use crate::fx::FxHashMap;");
  const ci=src.tokens.findIndex((t,i)=>t==="const"&&src.tokens[i+1]===a.limit[0]);
  const limit=src.tokens.slice(ci,ci+7);
  const n=read(limit,"const @limit:usize=@@size;",a);
  need(/^[1-9]\d*$/.test(n.size[0])&&Number(n.size[0])<=0xffff_ffff,"valid inline capacity");
  const impl=src.implementations.find(d=>bind(d.row,"impl<@k,@v>@name<@k,@v>@@body",a));
  const def=src.implementations.find(d=>bind(d.row,"impl<@k,@v> Default for @name<@k,@v>{#[inline] fn default()->Self{Self::new()}}",a));
  need(impl&&def&&s.prelude("Default"),"default backing table");
  const group=impl.row.indexOf("{"),methods=[...members(impl.row,group)].slice(0,6);
  need(methods.length===6&&methods.every(d=>d.vis==="pub"&&metadata(d.attrs)),"backing table methods");
  const [ctor,reserve,...ops]=methods.map(d=>d.row.slice(d.start));
  read(ctor,"fn new()->Self{@name::Array(ArrayVec::new())}",a);
  const c=read(reserve,"fn with_capacity(@cap:usize)->Self{if @cap<=@limit{Self::new()}else{@name::Map(FxHashMap::with_capacity_and_hasher(@cap,Default::default()))}}",n);
  const lines=['import { ArrayVec, Sum, match, usize, bool, Default, HashMap as FxHashMap } from "@rc2ts/linked";', print(c,`
const @limit: usize = ${n.size[0]};
export class @name<@k, @v> extends Sum<ArrayVec<[@k, @v], typeof @limit>, FxHashMap<@k, @v>> {
    static new<@k, @v>(): @name<@k, @v> {
        return new @name<@k, @v>(ArrayVec.new(@limit))
    }
    static with_capacity<@k, @v>(@cap: usize): @name<@k, @v> {
        if (@cap <= @limit) {
            return this.new()
        } else {
            return new @name<@k, @v>(FxHashMap.with_capacity_and_hasher(@cap, Default.default()))
        }
    }`)];
  for(const [i,id] of ["clear","capacity","len","is_empty"].entries()){
    const result=["","usize","usize","bool"][i],left=i===1?"_":"@array";
    const arm=i===1?"@limit":"@array."+id+"()";
    const p=read(ops[i],"fn "+id+"(&"+(i?"":"mut ")+"self)"+(result?"->"+result:"")+
      "{match self{@name::Array("+left+")=>"+arm+",@name::Map(@map)=>@map."+id+"(),}}",c);
    lines.push(print(p,"    "+id+"()"+(result?": "+result:"")+" {\n        let self = this;\n        "+
      (i===1?"return +":i?"return ":"")+"match(self, @name.Array("+left+" => "+arm+"), @name.Map(@map => @map."+id+"()),)\n    }"));
  }
  lines.push(print(c,"    static default<@k, @v>() { return @name.new<@k, @v>() }"),"}","");
  const rust="use arrayvec::ArrayVec;use crate::fx::FxHashMap;"+limit.join(" ")+d.row.join(" ")+
    impl.row.slice(0,group+1).join(" ")+methods.map(d=>d.row.join(" ")).join(" ")+"}"+def.row.join(" ");
  const ts=lines.join("\n"),report=checkSimilarity(s.id+"::"+b.name,rust,ts);
  return {spec:ctx.provide(s,b.name,ts),report,rust,ts};
}

// The clear implementation destructures the whole struct. Require an
// exact partition so a new field or changed replacement cannot be lost.
export function cacheState(ctx:RecordIndex,state:RecordBinding,interner:RecordBinding){
  const s=state.owner,d=decl(state);
  const a=read(d.row.slice(d.start),`struct @state<@i:Interner>{
      pub @vars:Vec<@i::GenericArg>,
      pub @kinds:Vec<CanonicalVarKind<@i>>,
      pub @lookup:HashMap<@i::GenericArg,usize>,
      pub @roots:@small<ty::TyVid,usize>,
      pub @cache:DelayedMap<@i::Ty,@i::Ty>,
  }`);
  need(d.attrs.length===1&&s.find(["derive_where"])?.owner.registry==="derive-where-1.7.0","default derive");
  read(d.attrs[0],"derive_where(Default;@i:Interner)",a);
  const small=a.small[0],delayed=binding(s,"DelayedMap","struct").owner;
  need(sameBinding(binding(s,"Interner","trait"),interner)&&binding(s,"CanonicalVarKind","enum").owner===s&&
    s.find(["ty","TyVid"])?.kind==="struct"&&s.prelude("Vec")&&s.prelude("Default"),"canonical cache inputs");
  hashMap(s,"HashMap");
  const uses="use crate::data_structures::{DelayedMap,HashMap,"+small+"};";
  signature(s,uses);
  const impl=s.source().implementations.find(d=>bind(d.row,"impl<@i:Interner>@state<@i>@@body",a));
  need(impl,"state methods");
  const r=read(impl.row,`impl<@i:Interner>@state<@i>{
      pub fn clear(&mut self){
          let Self{@vars,@kinds,@lookup,@roots,@cache}=self;
          @vars.clear();@kinds.clear();
          if @lookup.capacity()<=@@first {@lookup.clear();}else{*@lookup=HashMap::default();}
          if @roots.capacity()<=@@second {@roots.clear();}else{*@roots=@small::default();}
          if @cache.capacity()<=@@third {@cache.clear();}else{*@cache=Default::default();}
      }
  }`,a);
  const source=ctx.load(delayed);
  need(source?.includes("export abstract class DelayedMap<")&&source.includes("static default<")&&
    /capacity\(this:/.test(source)&&/clear\(this:/.test(source),"translated delayed cache");
  const delayedSpec=ctx.link(delayed);
  const inline=table(ctx,binding(s,small,"enum"));
  const inputs=ctx.inputs(s,`declare const variable: unique symbol, index: unique symbol;
export interface Interner { readonly GenericArg: unknown; readonly Ty: unknown }
export type CanonicalVarKind<I extends Interner>={readonly [variable]:I};
export namespace ty { type TyVid=number & {readonly [index]:true}; }
`);
  const lines=['import { DelayedMap } from "'+delayedSpec+'";',
    'import { HashMap, usize, Vec } from "@rc2ts/linked";',
    'import { '+small+' } from "'+inline.spec+'";',
    'import type { ty, Interner, CanonicalVarKind } from "'+inputs+'";',
    print(r,`export class @state<@i extends Interner> {
    @vars = Vec.new<@i["GenericArg"]>();
    @kinds = Vec.new<CanonicalVarKind<@i>>();
    @lookup = HashMap.default<@i["GenericArg"], usize>();
    @roots = @small.default<ty.TyVid, usize>();
    @cache = DelayedMap.default<@i["Ty"], @i["Ty"]>();
    clear() {
        const { @vars, @kinds, @lookup, @roots, @cache } = this;
        @vars.clear();
        @kinds.clear();`)];
  for(const [key,limit,ctor] of [["lookup","first","HashMap"],["roots","second",small],["cache","third","DelayedMap"]]){
    const field=r[key][0],cutoff=r[limit][0];
    need(/^\d+$/.test(cutoff)&&Number.isSafeInteger(Number(cutoff)),"cache cutoff");
    lines.push("        if ("+field+".capacity() <= "+cutoff+") {",
      "            "+field+".clear();","        } else {",
      "            this."+field+" = "+ctor+".default();","        }");
  }
  lines.push("    }","}","");
  const ts=lines.join("\n"),rust=uses+"use crate::{self as ty,Interner};"+d.row.join(" ")+impl.row.join(" ");
  const report=checkSimilarity(s.id+"::"+state.name,rust,ts);
  return {rust,ts,report,inline,spec:ctx.provide(s,"state",ts)};
}

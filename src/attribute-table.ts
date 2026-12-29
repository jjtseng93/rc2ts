// Attribute additions are an ordered static table. Distinct named slots for
// the two factory signatures keep the calls monomorphic on Native AOT.
import {bind,inside,read,print,type Captures} from "./choice-head";
import {definition,sections,distinct} from "./expansion-bridge";
import {binding} from "./flow-bindings";
import {parts} from "./fragment";
import type {Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {find,same} from "./query-contract";
import {typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {TraitProjections} from "./trait-projections";
import {need} from "./traversal-model";

function inputs(ctx:RecordIndex){
  const s=ctx.scope,kind=binding(s,"AttributeKind","enum"),inline=binding(s,"InlineAttr","enum");
  const raw=find(s,"rustc_attr_ir::Attribute");
  need(raw.kind==="enum"&&raw.owner.id==="rustc_attr_ir::attr"&&kind.owner===inline.owner,"attribute input");
  signature(raw.owner,"#[derive(Clone,Debug,Encodable,Decodable,StableHash)] pub enum Attribute{Parsed(AttributeKind),Tool{item:Box<AttrItem>,opts:ToolOptions},DeriveHelper(Box<AttrItem>),}");
  signature(kind.owner,"Inline(InlineAttr,Span),");
  signature(kind.owner,"MustUse{span:Span,reason:Option<Symbol>,},");
  same(raw.owner,"AttributeKind",kind);
  const span=binding(s,"Span","struct"),def=binding(s,"DefId","struct");
  same(raw.owner,"Span",span);
  same(kind.owner,"Span",span);
  need(span.owner.id==="rustc_span::span_encoding"&&def.owner.id==="rustc_span::def_id","span and definition identifiers");
  signature(def.owner,"pub index:DefIndex,");
  signature(def.owner,"pub krate:CrateNum,");
  const lower=definition(s,"LoweringContext","struct","rustc_ast_lowering");
  const res=definition(s,"DelegationResolution","struct",lower.id+"::delegation::resolution");
  same(res,"DefId",def);
  same(res,"Span",span);
  signature(res,"pub(super) struct DelegationResolution{pub sig_id:DefId,pub is_method:bool,pub param_info:ParamInfo,pub span:Span,");
  signature(lower,"struct LoweringContext<'a,'hir>{tcx:TyCtxt<'hir>,resolver:&'a ResolverAstLowering<'hir>,curr_owner:PerOwnerLoweringState<'a,'hir>,arena:&'hir hir::Arena<'hir>,");
  signature(lower,"attrs:SortedMap<hir::ItemLocalId,&'hir[rustc_attr_ir::Attribute]>,");
  same(lower,"rustc_attr_ir::Attribute",raw);
  const sorted=definition(lower,"SortedMap","struct","rustc_data_structures::sorted_map");
  signature(sorted,"pub fn insert(&mut self,key:K,value:V)->Option<V>");
  signature(sorted,"pub fn get<Q>(&self,key:&Q)->Option<&V>");
  const id=find(s,"hir::ItemLocalId");
  same(lower,"hir::ItemLocalId",id);
  need(id.owner.id==="rustc_hir_id","local index");
  signature(id.owner,"#[stable_hash] #[encodable] #[orderable] pub struct ItemLocalId{}");
  const arena=id.via.child("arena");
  signature(arena,"attribute:rustc_attr_ir::Attribute,");
  signature(arena?.macro(["rustc_arena","declare_arena"])?.owner,`pub fn alloc_from_iter<T:ArenaAllocatable<'tcx,C>,C>(
    &'tcx self,iter:impl ::std::iter::IntoIterator<Item=T>,)->&mut[T]`);
  const tcx=binding(lower,"TyCtxt","struct");
  need(tcx.owner.id==="rustc_middle::ty::context","type context");
  const ty=find(lower,"rustc_middle::ty::TyCtxt").via;
  signature(ty,"pub fn get_all_attrs(self,did:impl Into<DefId>)->&'tcx[rustc_attr_ir::Attribute]");
  const plan=new TraitProjections(ctx);
  const {spec,model}=plan.importedEnum(raw,kind,span);
  const tuple=model?.members.get("Inline"),record=model?.members.get("MustUse");
  need(tuple&&record&&record.fields?.join()==="span,reason","attribute projections");
  const variants=plan.lookup(inline).model?.members;
  need(variants?.get("Force")?.fields?.join()==="attr_span,reason"&&
    [...variants.values()].every(v=>v.name==="Force"||v.row.length===1),"inline modes");
  need(variants,"inline variants");
  plan.publish();
  // Keep the ordinal and payload of the existing AttributeKind constructor.
  // A named record accessor separates the Rust named fields from the
  // integer occupying the same tuple slot on Inline.
  const ts=`
import {AttributeKind as Original, InlineAttr} from "${spec}"
import {ItemLocalId,type bool,None,type Option} from "@rc2ts/host"
import type {Span} from "types/rustc_span"
export {AttributeKind,InlineAttr,type Span,type bool,None,type Option}
export type Vec<T>=T[]
const Item=ItemLocalId;
export namespace hir {export type ItemLocalId=import("@rc2ts/host").ItemLocalId;export const ItemLocalId=Item}
export interface DefId{readonly index:number; readonly krate:number}
export interface DelegationResolution{readonly sig_id:DefId;readonly span:Span}
type Fields=Parameters<typeof Original.MustUse>[0];
class MustUseRecord {
    readonly tag;
    private readonly fields:Readonly<Fields>
    constructor(fields:Fields){
        const value=Original.MustUse({span:fields.span,reason:fields.reason});
        this.tag=value.tag;
        this.fields=Object.freeze(value.v0);
    }
    get v0(){return this.fields;}
    get span(){return this.fields.span;}
    get reason(){return this.fields.reason;}
}
const AttributeKind={
    MustUse(fields:Fields){return Object.freeze(new MustUseRecord(fields));},
    Inline(mode:InlineAttr,span:Span){
        const value=typeof mode==="number"?mode:Object.freeze(InlineAttr.Force(Object.freeze({
            attr_span:mode.v0.attr_span,reason:mode.v0.reason
        })));
        return Object.freeze(Original.Inline(value,span));
    },
};
type MustUse=ReturnType<typeof AttributeKind.MustUse>
type Inline=ReturnType<typeof AttributeKind.Inline>
type Payload=MustUse|Inline
export namespace rustc_attr_ir {
    class Parsed<T extends Payload>{
        readonly tag=0;
        constructor(readonly v0:T){}
        clone():Attribute{return new Parsed(this.v0)}
    }
    export const Attribute={Parsed:<T extends Payload>(input:T)=>new Parsed(input)};
    export type Attribute=Parsed<Payload> | {readonly tag:0;readonly v0:Exclude<Original,{tag:${tuple.tag}|${record.tag}}>;clone():Attribute} | {readonly tag:1|2;clone():Attribute};
}
export function matches<T extends typeof AttributeKind.MustUse|typeof AttributeKind.Inline>(a:rustc_attr_ir.Attribute,parsed:typeof rustc_attr_ir.Attribute.Parsed,kind:T): a is rustc_attr_ir.Attribute&{tag:0;v0:ReturnType<T>}{
    return parsed===rustc_attr_ir.Attribute.Parsed&&a.tag===0&&typeof a.v0!=="number"&&a.v0.tag===(kind===AttributeKind.MustUse?${record.tag}:${tuple.tag})
}
type Attrs=readonly rustc_attr_ir.Attribute[];
export interface LoweringContext{
    readonly arena:{alloc_from_iter(attrs:rustc_attr_ir.Attribute[]):Attrs};
    readonly tcx:{get_all_attrs(sig_id:DefId):Attrs};
    readonly curr_owner:{attrs:{get(id:ItemLocalId):Option<Attrs>;insert(id:ItemLocalId,attrs:Attrs):Option<Attrs>}};
}
`.trimStart();
  ctx.provide(s,"api",ts);
  return variants;
}

function entry(t:Row,a:Captures,variants:ReturnType<typeof inputs>){
  const h=read(t,`@info{@equals:|@arg|matches!(@arg,rustc_attr_ir::Attribute::Parsed(AttributeKind::@name @@pattern)),
    @kind:@type::@variant @@fields,}`,a);
  const capture=inside(h.fields);
  if(h.variant[0]===h.inherit[0]){
    read(h.pattern,"{..}");
    const b=read(capture,`@factory:|span,@original|{
        let reason=match @original{
          rustc_attr_ir::Attribute::Parsed(AttributeKind::MustUse{reason,..})=>{*reason}
          _=>None,
        };
        rustc_attr_ir::Attribute::Parsed(AttributeKind::MustUse{span,reason})
    },`,h);
    need(h.name[0]==="MustUse","inheritance predicate");
    return print(b,`    {
        @equals:@arg=>matches(@arg,rustc_attr_ir.Attribute.Parsed,AttributeKind.@name),
        @kind:{
            @variant:(span,@original)=>{
                let reason=matches(@original,rustc_attr_ir.Attribute.Parsed,AttributeKind.MustUse)
                    ?@original.v0.reason:None;
                return rustc_attr_ir.Attribute.Parsed(AttributeKind.MustUse({span,reason}))
            },
        },
    },`);
  }
  need(h.variant[0]===h.fresh[0]&&h.name[0]==="Inline","default predicate");
  read(h.pattern,"(..)");
  const b=read(capture,`@factory:|@span|{
      rustc_attr_ir::Attribute::Parsed(AttributeKind::Inline(InlineAttr::@mode,@span))
  },`,h);
  need(variants.get(b.mode[0])?.row.length===1,"default inline mode");
  return print(b,`    {
        @equals:@arg=>matches(@arg,rustc_attr_ir.Attribute.Parsed,AttributeKind.@name),
        @kind:{
            @variant:@span=>rustc_attr_ir.Attribute.Parsed(AttributeKind.Inline(InlineAttr.@mode,@span)),
        },
    },`);
}

function operations(t:Row,a:Captures){
  const h=read(t,`impl<'hir> LoweringContext<'_,'hir> @@body`);
  const m=sections(inside(h.body));
  need(m.items.length===2&&!m.imports.length,"addition methods");
  const b=read(m.items[0].body,`pub(super) fn @add(&mut self,@resolution:&DelegationResolution){
    let &DelegationResolution{span,sig_id,..}=@resolution;
    const @key:hir::ItemLocalId=hir::ItemLocalId::ZERO;
    let @result=self.@build(span,sig_id,self.curr_owner.attrs.get(&@key));
    if !@result.is_empty(){
      let @result=match self.curr_owner.attrs.get(&@key){
        Some(@before)=>self.arena.alloc_from_iter(@before.iter().map(|@x|@x.clone()).chain(@result.into_iter()),),
        None=>self.arena.alloc_from_iter(@result.into_iter()),
      };
      self.curr_owner.attrs.insert(@key,@result);
    }
  }`,a);
  const c=read(m.items[1].body,`fn @build(&self,span:Span,sig_id:DefId,@existing:Option<&&[rustc_attr_ir::Attribute]>,)
    ->Vec<rustc_attr_ir::Attribute>{
    @table.iter().filter_map(|@addition|{
      @existing.is_none_or(|@attrs|!@attrs.iter().any(|@elem|(@addition.@equals)(@elem)))
        .then(||match @addition.@kind{
          @type::@fresh{@factory}=>Some(@factory(span)),
          @type::@inherit{@factory,..}=>{
            #[allow(deprecated)] self.tcx.get_all_attrs(sig_id).iter().find_map(|@elem|
              (@addition.@equals)(@elem).then(||@factory(span,@elem)))
          }
        }).flatten()
      }).collect::<Vec<_>>()
    }`,b);
  distinct([c.table,c.info,c.type,c.add,c.build].map(v=>typeName(v[0])));
  distinct([c.resolution[0],c.before[0],c.key[0],c.result[0],"self","span","sig_id","attrs"]);
  distinct([c.existing[0],c.addition[0],c.elem[0],c.attrs[0],"self","span","sig_id"]);
  return print(c,`export function @add(self:LoweringContext,@resolution:DelegationResolution){
    let {span,sig_id}=@resolution;
    const @key:hir.ItemLocalId=hir.ItemLocalId.ZERO;
    let @result=@build(self,span,sig_id,self.curr_owner.attrs.get(@key));
    if(@result.length){
        let @before=self.curr_owner.attrs.get(@key);
        let attrs=@before?self.arena.alloc_from_iter(
            [...@before.map(@x=>@x.clone()),...@result]
        ):self.arena.alloc_from_iter(@result);
        self.curr_owner.attrs.insert(@key,attrs);
    }
}
function @build(self:LoweringContext,span:Span,sig_id:DefId,@existing:Option<readonly rustc_attr_ir.Attribute[]>):Vec<rustc_attr_ir.Attribute>{
    const @attrs:Vec<rustc_attr_ir.Attribute>=[]
    for(const @addition of @table){
        if(@existing?.some(@addition.@equals))continue;
        if("@fresh" in @addition.@kind)@attrs.push(@addition.@kind.@fresh(span));
        else {
            const @elem=self.tcx.get_all_attrs(sig_id).find(@addition.@equals);
            if(@elem)@attrs.push(@addition.@kind.@inherit(span,@elem));
        }
    }
    return @attrs;
}`);
}

export function attributeTable(t:Row,get:()=>RecordIndex){
  if(!["InlineAttr","get_all_attrs","alloc_from_iter","filter_map","ItemLocalId"].every(k=>t.includes(k)))return;
  const {imports,header,items,footer}=sections(t);
  if(!bind(imports,`use rustc_attr_ir::{AttributeKind,InlineAttr};use rustc_hir as hir;
    use rustc_span::Span;use rustc_span::def_id::DefId;use crate::LoweringContext;use crate::delegation::DelegationResolution;`))return;
  need(items.length===4,"attribute table declarations");
  const info=read(items[0].body,`struct @info{pub @equals:fn(&rustc_attr_ir::Attribute)->bool,pub @kind:@type,}`);
  const type=read(items[1].body,`enum @type{
    @fresh{@factory:fn(Span)->rustc_attr_ir::Attribute},
    @inherit{@factory:fn(Span,&rustc_attr_ir::Attribute)->rustc_attr_ir::Attribute},}`,info);
  distinct([type.fresh[0],type.inherit[0]]);
  const a=read(items[2].body,"static @table:&[@info]=&@@cells;",type);
  const methods=operations(items[3].body,a);
  const ctx=get(),variants=inputs(ctx);
  const entries=parts(inside(a.cells,"[")).map(row=>entry(row,a,variants));
  const notes=(i:number)=>[...items[i].docs,...items[i].comments];
  return [...header,'import {AttributeKind,InlineAttr,rustc_attr_ir,hir,Span,DefId,LoweringContext,DelegationResolution,bool,Option,None,Vec,matches} from "'+ctx.relative(ctx.scope,"api")+'";',
    ...notes(0),print(a,`interface @info{
    @equals:(a:rustc_attr_ir.Attribute)=>bool,
    @kind:@type,
}`),...notes(1),print(a,`type @type=
    |{@fresh:(span:Span)=>rustc_attr_ir.Attribute}
    |{@inherit:(span:Span,original_attr:rustc_attr_ir.Attribute)=>rustc_attr_ir.Attribute}`),
    ...notes(2),print(a,"const @table: @info[]=["),...entries,"]",...notes(3),methods,...footer,""].join("\n");
}

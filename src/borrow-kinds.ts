import {implementationItems} from "./associated-impl-syntax";
import {definition,distinct} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {languageTable} from "./lint-item";
import type {RecordIndex} from "./record-index";
import {requireShape,type Capture} from "./record-repetitions";
import {need} from "./traversal-model";
import {UnaryCases} from "./unary-cases";
import type {ResolveUse} from "./use";
import {substitute} from "./visitor-walker";

function receiver(ctx:RecordIndex){
  const s=ctx.scope;
  const idx=definition(s,"FieldIdx","struct","rustc_abi::layout");
  need(s.find(["FieldIdx"])?.indexType&&s.prelude("matches")&&s.prelude("Into")&&s.prelude("From")&&s.prelude("Option"),"borrow imports");
  definition(s,"DefId","struct","rustc_span::def_id");
  definition(s,"Span","struct","rustc_span::span_encoding");
  definition(s,"TyCtxt","struct","rustc_middle::ty::context");
  const ty=definition(s,"Ty","struct","rustc_middle::ty"),root=ty.parent?.();
  signature(definition(s,"hir::Safety","enum","rustc_hir::hir"),"pub enum Safety{#[default]Unsafe,Safe,}");
  signature(definition(s,"hir::Mutability","enum","rustc_ast_ir"),"pub enum Mutability{Not,Mut,}");
  signature(root?.child("middle")?.child("lang_items"),"pub fn require_lang_item(self,lang_item:LangItem,span:Span)->DefId");
  signature(root?.child("queries"),"query associated_items(key:DefId)->&'tcx ty::AssocItems{");
  const assoc=ty.child("assoc");
  signature(assoc,"pub fn in_definition_order(&self)->impl '_+Iterator<Item=&ty::AssocItem>{self.items.iter().map(|(_,v)|v)}");
  signature(assoc,"pub fn is_fn(&self)->bool{matches!(self.kind,ty::AssocKind::Fn{..})}");
  signature(assoc,"pub def_id:DefId,");
  definition(s,"LangItem","enum","rustc_attr_ir::lang_items");
  const row=s.find(["LangItem"])?.expandedDeclaration?.row;
  need(row?.includes("Deref")&&row.includes("DerefMut"),"Deref lang items");
  return {idx:idx.id+"::FieldIdx",lang:languageTable(ctx,"LangItem","LangItem")};
}

function borrowMethods(items:Row[],a:Capture){
  need(items.length===5,"borrow operations");
  requireShape(items[0],`impl<'tcx> @adjustment<'tcx>{
    pub fn @test(&self)->bool{matches!(self.@kind,@adjust::@borrow(@auto::@ref(..)))}
  }`,a);
  requireShape(items[1],`impl @deref{
    pub fn @method<'tcx>(&self,@ctx:TyCtxt<'tcx>)->DefId{
      let @id=match self.@mutbl{
        hir::Mutability::Not=>@ctx.require_lang_item(LangItem::Deref,self.@span),
        hir::Mutability::Mut=>@ctx.require_lang_item(LangItem::DerefMut,self.@span),
      };
      @ctx.associated_items(@id).in_definition_order().find(|@item|@item.is_fn()).unwrap().def_id
    }
  }`,a);
  requireShape(items[2],`impl @mode{
    pub fn new(@arg:hir::Mutability,@flag:@phase)->Self{
      match @arg{
        hir::Mutability::Not=>Self::@no,
        hir::Mutability::Mut=>Self::@yes{@flag},
      }
    }
  }`,a);
  requireShape(items[3],`impl From<@mode> for hir::Mutability{
    fn from(@m:@mode)->Self{
      match @m{
        @mode::@yes{..}=>hir::Mutability::Mut,
        @mode::@no=>hir::Mutability::Not,
      }
    }
  }`,a);
  requireShape(items[4],`impl @auto{
    pub fn @get(self)->hir::Mutability{
      match self{
        Self::@ref(@v)=>@v.into(),
        Self::@raw(@v)|Self::@pin(@v)=>@v,
      }
    }
  }`,a);
  distinct([a.ctx,a.id,"self","LangItem","hir"]);
  distinct([a.arg,a.flag,"Self","hir"]);
  distinct([a.m,"hir",a.mode]);
  distinct([a.ref,a.raw,a.pin]);
  return [
    `export function @test<$tcx>(self:@adjustment<$tcx>):bool{
    return self.@kind.tag===@adjust.@borrow&&self.@kind.${a.borrow[0].toLowerCase()+a.borrow.slice(1)}?.tag===@auto.@ref
}`,
    `export function @method<$tcx>(self:@deref,@ctx:TyCtxt<$tcx>):DefId{
    let @id
    switch(self.@mutbl){
        case hir.Mutability.Not:@id=@ctx.require_lang_item(LangItem.Deref,self.@span);break
        case hir.Mutability.Mut:@id=@ctx.require_lang_item(LangItem.DerefMut,self.@span);break
    }
    return @ctx.associated_items(@id)
        .in_definition_order()
        .find(@item=>@item.is_fn())
        .unwrap()
        .def_id
}`,
    `export const impl${a.mode}={
    new(@arg:hir.Mutability,@flag:@phase):@mode{
        switch(@arg){
            case hir.Mutability.Not:return Self.@no
            case hir.Mutability.Mut:return Self.@yes({@flag})
        }
    }
}`,
    `export function from(@m:@mode):hir.Mutability{
    switch(@m.tag){
        case @mode.@yes:return hir.Mutability.Mut
        case @mode.@no:return hir.Mutability.Not
    }
}`,
    `export function @get(self:@auto):hir.Mutability{
    let {mutbl}=self
    switch(self.tag){
        case @auto.@ref:
            if(typeof mutbl!=="object")throw Error()
            return mutbl.into()
        case @auto.@raw:case @auto.@pin:return self.mutbl
    }
}`,
  ].map(t=>substitute(t,a));
}

export function borrowKinds(tokens:Row,resolver:Pick<ResolveUse,"recordIndex"|"isDerive"|"deriveType">){
  if(!resolver.recordIndex||!["DerefMut","associated_items","Mutability","FieldIdx","TyEncodable","TyCtxt"].every(k=>tokens.includes(k)))return;
  const plan=implementationItems(tokens,["enum","struct","impl"]);
  need(plan,"borrow adjustment family");
  const {items,groups,notes}=plan,a:Capture={};
  const uses=groups.flat(),paths=["rustc_abi::FieldIdx","rustc_attr_ir::lang_items::LangItem","rustc_hir","rustc_hir::def_id::DefId",
    "rustc_macros::StableHash","rustc_macros::TyDecodable","rustc_macros::TyEncodable","rustc_macros::TypeFoldable",
    "rustc_macros::TypeVisitable","rustc_span::Span","crate::ty::Ty","crate::ty::TyCtxt"];
  need(uses.length===paths.length&&uses.every((u,i)=>u.path.join("::")===paths[i]&&
    !u.glob&&u.local===(i===2?"hir":u.path.at(-1))),"borrow imports");
  const macros=uses.filter(u=>u.path[0]==="rustc_macros");
  const specs=new Set(macros.map(u=>{
    const dep=resolver.deriveType?.(u);
    need(dep&&dep.name===u.local&&!dep.attribute,"data derive");
    return dep.spec;
  }));
  need(specs.size===1,"derive crate");
  const imports=macros.map(u=>u.local);
  const ctx=resolver.recordIndex(),input=receiver(ctx);
  const methods=borrowMethods(items.filter(it=>it.kind==="impl").map(it=>it.d.row),a);
  const locals=items.filter(it=>it.kind!=="impl").map(it=>it.d.row[it.d.start+1]);
  distinct([...locals,...uses.map(u=>u.local),"Variant","Option","Self","bool","from","impl"+a.mode,
    "Mode","into",a.method,a.test,a.get,"Slots","Index","AssocItem","self","tag"]);
  const data=new UnaryCases(resolver,new Set(imports),new Set(locals),new Map([
    ["hir::Safety","hir.Safety"],["hir::Mutability","hir.Mutability"],["FieldIdx","FieldIdx"],["Span","Span"],["Ty<'tcx>","Ty<$tcx>"],
  ]),notes);
  const out:Row=[];
  for(const e of items){
    if(e.kind==="impl"){
      need(!e.d.attrs.length&&e.d.start===0,"borrow implementation");
      out.push(...notes(e.at+e.d.row.length),methods.shift()!);
    }else out.push(...data.emit(e,a.mode));
  }
  need(data.records.get(a.adjustment)?.get(a.kind)===a.adjust&&data.records.get(a.deref)?.get(a.mutbl)==="hir.Mutability"&&
    data.records.get(a.deref)?.get(a.span)==="Span"&&data.payload.get(a.adjust)?.get(a.borrow)===a.auto&&
    data.payload.get(a.auto)?.get(a.ref)===a.mode&&data.payload.get(a.auto)?.size===3&&
    [a.raw,a.pin].every(k=>data.payload.get(a.auto)?.get(k)==="hir.Mutability")&&
    data.payload.get(a.mode)?.size===2&&data.payload.get(a.mode)?.get(a.no)==="void"&&
    data.payload.get(a.mode)?.get(a.yes)==="{"+a.flag+":"+a.phase+"}"&&data.values.has(a.phase)&&
    [...data.payload.get(a.phase)!.values()].every(t=>t==="void")&&
    [...data.payload].every(([id,p])=>id===a.mode||!p.has(a.yes)&&!p.has(a.no)),"borrow field types");
  const api=ctx.relative(ctx.scope,"api");
  ctx.provide(ctx.scope,"api",`import type {Index} from "@rc2ts/collections"
import type {LangItem} from "${input.lang}"
import {from,type ${a.mode} as Mode,type ${a.phase}} from "${ctx.relative(ctx.scope)}"

export type bool=boolean
export type Option<T>=T|null
export type Span=bigint
export type Ty<C>=object&{readonly interner?:C}
export type FieldIdx=Index<"${input.idx}">
export type DefId={readonly krate:number;readonly index:number}
export namespace hir {
    export type Safety=0|1
    export type Mutability=0|1
    export const Mutability={Not:0,Mut:1} as const
}
export interface AssocItem {def_id:DefId;is_fn():bool}
export interface TyCtxt<C>{
    require_lang_item(item:LangItem,span:Span):DefId
    associated_items(id:DefId):{in_definition_order():{
        find(f:(item:AssocItem)=>bool):{unwrap():AssocItem}
    }}
}
${data.api(a)}
`);
  return [
    `import {LangItem} from "${input.lang}"`,
    `import {FieldIdx,hir,DefId} from "${api}"`,
    `import type {${imports.join(",")}} from "${[...specs][0]}"`,
    `import {Span,Ty,TyCtxt,Variant,Option,bool,Self,${a.mode},${a.auto},${a.adjust}} from "${api}"`,
    ...out,...notes(Infinity),"",
  ].join("\n");
}

// A Rust extension trait with a shared receiver can borrow its original
// value. The wrapper owns no MIR data and keeps calls on that receiver.
import {print,read,type Captures} from "./choice-head";
import {binding} from "./flow-bindings";
import type {Row} from "./item-syntax";
import {projectionTypes,stringTags} from "./iterator-state";
import {signature} from "./lint-handler";
import {verifyEvent} from "./linked-schema";
import {entries,find,operation,same} from "./query-contract";
import {indent,stringToken} from "./record-code";
import {typeName} from "./record-fields";
import type {RecordIndex,RecordScope} from "./record-index";
import {need} from "./traversal-model";
import {readDirective,type Directives} from "./use";

export function extension(s:RecordScope,id:string){
  const macro=s.macro([id]);
  need(macro?.owner.id==="rustc_macros"&&macro.name==="extension","unsupported extension attribute");
  signature(macro.owner,"#[proc_macro_attribute]pub fn extension(attr:TokenStream,input:TokenStream)->TokenStream{extension::extension(attr,input)}");
  const source=macro.owner.child("extension");
  signature(source,"let ExtensionAttr{vis,trait_}=parse_macro_input!(attr as ExtensionAttr);");
  signature(source,"let Impl{attrs,generics,self_ty,items,wc}=parse_macro_input!(input as Impl);");
  signature(source,"ImplItem::Fn(f)=>TraitItem::Fn(TraitItemFn{attrs:scrub_attrs(&f.attrs),modifiers:Default::default(),"+
    "sig:scrub_header(f.sig.clone()),default:None,semi_token:Some(Token![;](f.block.span())),}),");
  signature(source,"quote!{#(#attrs)* #vis trait #trait_{#(#headers)*} impl #generics #trait_ for #self_ty #wc{#(#items)*}}.into()");
}

function inputs(ctx:RecordIndex,imports:Directives,a:Captures){
  const s=ctx.scope;
  const names=new Set(["hir",a.attr[0],"Body","Mutability","Place","ProjectionElem","ty","TyCtxt","debug",a.state[0]]);
  for(const u of imports.uses){
    need(!u.vis&&!u.glob&&!u.extern&&names.delete(u.local),"unexpected extension import");
    if(u.local==="hir"){need(u.path.join("::")==="rustc_hir","expected HIR alias");continue;}
    if(u.local==="debug"){
      need(s.macro(u.path)?.owner===s.macro(["debug"])?.owner,"debug source");continue;
    }
    need(u.local===u.path.at(-1),"renamed extension input");
    same(s,u.path.join("::"),binding(s,u.local));
  }
  need(!names.size&&!imports.modules.length,"missing method input");
  extension(s,a.attr[0]);
  const state=binding(s,a.state[0],"enum"),all=entries(state);
  need(all.size===2&&all.get(a.some[0])?.fields?.size===1&&
    all.get(a.some[0])?.fields?.get(a.field[0])?.type.join("")==="DenseBitSet<Local>","invalidated locals");
  const bits=binding(state.owner,"DenseBitSet","struct"),local=binding(state.owner,"Local");
  need(local.indexType&&bits.owner.id==="rustc_index::bit_set","indexed locals");
  signature(bits.owner,"pub fn contains(&self,elem:T)->bool{");
  const place=binding(s,"Place","struct"),body=binding(s,"Body","struct"),elem=binding(s,"ProjectionElem","enum");
  same(place.owner,"Local",local);same(body.owner,"Local",local);
  signature(place.owner,"pub local:Local,");
  signature(body.owner,"pub local_decls:IndexVec<Local,LocalDecl<'tcx>>,");
  signature(body.owner,"pub mutability:Mutability,");
  signature(body.owner,"pub fn is_ref_to_thread_local(&self)->bool{");
  const mut=binding(s,"Mutability","enum");
  same(s,"hir::Mutability",mut);same(body.owner,"Mutability",mut);
  need(entries(mut).get(a.immutable[0])&&!entries(mut).get(a.immutable[0])?.tuple,"mutability");
  const ref=binding(body.owner,"PlaceRef","struct");
  operation(place,ref.owner,"<'tcx>","fn iter_projections(self,)->impl Iterator<Item=(PlaceRef<'tcx>,PlaceElem<'tcx>)>+DoubleEndedIterator");
  operation(ref,ref.owner,"<'tcx>","fn ty<D>(&self,local_decls:&D,tcx:TyCtxt<'tcx>)->PlaceTy<'tcx> where D:?Sized+HasLocalDecls<'tcx>,");
  same(ref.owner,"TyCtxt",binding(s,"TyCtxt","struct"));
  signature(place.owner,"pub type PlaceElem<'tcx>=ProjectionElem<Local,Ty<'tcx>>;");
  const projections=entries(elem),deref=projections.get(a.deref[0]);
  need(deref&&!deref.fields&&!deref.tuple,"expected unit projection");
  const ty=find(s,"ty::Ty"),k=find(s,"ty::TyKind"),ir=find(k.owner,"ir::TyKind"),kinds=entries(ir);
  signature(k.owner,"pub type TyKind<'tcx>=ir::TyKind<TyCtxt<'tcx>>;");
  operation(ty,k.owner,"<'tcx>","fn kind(self)->TyKind<'tcx>");
  same(ir.owner,"Mutability",mut);
  for(const id of [a.reference[0],a.pointer[0]]){
    const v=s.variant(["ty",id]);
    need(v?.owner===ir.owner&&v.name===ir.name&&v.variant===id,"unresolved type pattern");
  }
  need(kinds.get(a.reference[0])?.tuple?.map(f=>f.join("")).join(",")==="Region<I>,I::Ty,Mutability"&&
    kinds.get(a.pointer[0])?.tuple?.length,"reference fields");
  const spec=ctx.typeImport(s,["Mutability"]);
  const rest=[...all.keys()].find(id=>id!==a.some[0])!;
  need(!all.get(rest)?.tuple&&!all.get(rest)?.fields,"expected unit alternative");
  ctx.provide(s,"imports",`import { Mutability } from "${spec}";
export { Mutability };
export const hir = { Mutability };
export { debug } from "@rc2ts/host";
import type { RustIterator } from "@rc2ts/compat";
${projectionTypes(projections)}export const TyKind = { ${stringTags(kinds)} } as const;
type Tag = typeof TyKind[keyof typeof TyKind];
declare const context: unique symbol;
export type TyCtxt<tcx> = { readonly [context]: tcx };
export interface Body<tcx> {
    readonly local_decls: { index(local: number): {
        readonly mutability: Mutability;
        is_ref_to_thread_local(): boolean;
    } };
}
`+print(a,`export const ExitTag = { ${stringTags(all)} } as const;
export type @state =
    | { tag: typeof ExitTag.${typeName(rest)} }
    | { tag: typeof ExitTag.@some; @field: { contains(local: number): boolean } };
export type Kind =
    | { tag: typeof TyKind.@reference; mutability: Mutability }
    | { tag: Exclude<Tag, typeof TyKind.@reference> };
export interface PlaceRef<tcx> {
    ty(body: Body<tcx>, tcx: TyCtxt<tcx>): { ty: { kind(): Kind } };
}
export interface Place<tcx> {
    readonly local: number;
    iter_projections(): RustIterator<[PlaceRef<tcx>, PlaceElem]>;
}

// Read only the fields named by the Rust patterns.
export const ty = {
    @reference(k: Kind, mutability: Mutability) {
        if ("mutability" in k && k.tag === TyKind.@reference) return k.mutability === mutability;
        return false;
    },
    @pointer: TyKind.@pointer,
};
export const @state = {
    @some(s: @state) {
        if ("@field" in s && s.tag === ExitTag.@some) return { @field: s.@field };
        return null;
    },
};
`));
}

export function placeExtension(tokens:Row,get:()=>RecordIndex){
  if(!["extension","ProjectionElem","Place","iter_projections","enumerate","Mutability"].every(k=>tokens.includes(k)))return;
  const raw:Row=[],notes:Row[]=[];
  let pending:Row=[];
  for(const token of tokens){
    if(token.startsWith("//")){pending.push(token);continue;}
    if(pending.length){notes.push(pending);pending=[];}
    raw.push(token);
  }
  const imports:Directives={uses:[],modules:[]};
  let at=0;
  while(raw[at]==="use"){
    const i=readDirective(raw,at,imports);
    need(i>at,"invalid import");at=i;
  }
  const a=read(raw.slice(at),`
    #[@attr(pub trait @trait<'@l>)]
    impl<'@l>Place<'@l>{
      fn @method(&self,@tcx:TyCtxt<'@l>,@body:&Body<'@l>,@exit:&@state,)->bool{
        if let @state::@some{@field}=@exit{
          let @ignore=!@field.contains(self.local)&&@body.local_decls[self.local].mutability==Mutability::@immutable;
          debug!(@@log,self.local,@ignore);
          if @ignore{return true;}
        }
        for (@i,(@base,@elem)) in self.iter_projections().enumerate(){
          if @elem==ProjectionElem::@deref{
            let @value=@base.ty(@body,@tcx).ty;
            match @value.kind(){
              ty::@reference(_,_,hir::Mutability::@immutable) if @i==0=>{
                if @body.local_decls[self.local].is_ref_to_thread_local(){continue;}
                return true;
              }
              ty::@pointer(..)|ty::@reference(_,_,hir::Mutability::@immutable)=>{return true;}
              _=>{}
            }
          }
        }
        false
      }
    }`);
  const vars=["tcx","body","exit","ignore","field","i","base","elem","value"].map(id=>typeName(a[id][0]));
  need(new Set(vars).size===vars.length&&vars.every(v=>!["self","k","state","debug","hir","Mutability","ProjectionElem"].includes(v)),"borrow binding");
  const ctx=get(),log=stringToken(a.log[0]);
  need(log&&log.match(/\{:\?\}/g)?.length===2&&!/[{}]/.test(log.replaceAll("{:?}","")),"borrow trace arguments");
  verifyEvent(ctx.scope,"debug",[...a.log,",","self",".","local",",",...a.ignore]);
  inputs(ctx,imports,a);
  const line=(n:number,depth:number)=>{
    if(!notes[n])return "";
    let s=notes[n].join("\n")+"\n";
    while(depth--)s=indent(s);
    return s;
  };
  const render=(strings:TemplateStringsArray,...args:string[])=>strings.map((s,i)=>print(a,s)+(args[i]??"")).join("");
  const value=a.value[0]==="ty"?"value":typeName(a.value[0]);
  const body=render`import { hir, Body, Mutability, Place, ProjectionElem, ty, TyCtxt, debug, @state } from ${JSON.stringify(ctx.relative(ctx.scope,"imports"))};

export class @trait<@l> {
    constructor(private self: Place<@l>) {}

${line(0,1)}    @method(
        @tcx: TyCtxt<@l>,
        @body: Body<@l>,
        @exit: @state,
    ): boolean {
        const { self } = this;
${line(1,2)}        const state = @state.@some(@exit);
        if (state) {
            const { @field } = state;
            let @ignore = !@field.contains(self.local)
                && @body.local_decls.index(self.local).mutability === Mutability.@immutable;
            debug(${JSON.stringify(log)})?.([self.local, @ignore]);
            if (@ignore) {
                return true;
            }
        }

        for (const [@i, [@base, @elem]] of self.iter_projections().enumerate()) {
            if (@elem.tag === ProjectionElem.@deref) {
                let ${value} = @base.ty(@body, @tcx).ty;
                const k = ${value}.kind();
                if (ty.@reference(k, hir.Mutability.@immutable) && @i === 0) {
${line(2,5)}                    if (@body.local_decls.index(self.local).is_ref_to_thread_local()) {
                        continue;
                    }
                    return true;
                }
                if (k.tag === ty.@pointer || ty.@reference(k, hir.Mutability.@immutable)) {
${line(3,5)}                    return true;
                }
            }
        }
        return false;
    }
}`;
  return [body,...notes.slice(4).flat(),...pending,""].join("\n");
}

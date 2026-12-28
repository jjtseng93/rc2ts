import {definition,distinct} from "./expansion-bridge";
import {attributeTag} from "./lint-find";
import {passBindings,type Handler} from "./lint-block";
import {signature,variantTags} from "./lint-handler";
import type {Row} from "./item-syntax";
import type {RecordIndex,RecordScope} from "./record-index";
import {requireShape,type Capture} from "./record-repetitions";
import {need} from "./traversal-model";
import type {Use} from "./use";
import {substitute} from "./visitor-walker";
import {groupEnd,rustTokens} from "./rust";
import {stringToken} from "./record-code";
const quote=(s:string)=>JSON.stringify(s);

// Tool lints query both a resolved DefId and an ID obtained from the ADT
// underlying a Self alias. Check the actual expansions for both expressions.
function verify(s:RecordScope,passes:RecordScope,a:Capture){
  const hir=definition(s,"hir::Ty","struct","rustc_hir::hir");
  for(const k of ["AmbigArg","GenericArg","QPath","TyKind"])definition(s,k,"enum",hir.id);
  definition(s,"PathSegment","struct",hir.id);
  signature(hir,"pub enum AmbigArg{}");
  definition(s,"hir::Mutability","enum","rustc_ast_ir");
  need(passes.find(["rustc_hir","Ty"])?.owner===hir&&passes.find(["rustc_hir","AmbigArg"])?.owner===hir,"matching visitor types");
  for(const text of [
    "Ref(&'hir Lifetime,&'hir Ty<'hir>,Mutability),","Path(QPath<'hir>),",
    "Resolved(Option<&'hir Ty<'hir>>,&'hir Path<'hir>),","pub hir_id:HirId,","pub span:Span,",
    "pub segments:&'hir [PathSegment<'hir>],","pub args:Option<&'hir GenericArgs<'hir>>,",
    "pub args:&'hir [GenericArg<'hir>],","impl fmt::Display for Lifetime{fn fmt(&self,f:&mut fmt::Formatter<'_>)->fmt::Result",
    "pub enum GenericArg<'hir>{Lifetime(&'hir Lifetime),Type(&'hir Ty<'hir,AmbigArg>),Const(&'hir ConstArg<'hir,AmbigArg>),Infer(&'hir InferArg),}"
  ])signature(hir,text);
  signature(hir.find(["HirId"])?.owner,"pub owner:OwnerId,");
  signature(hir.find(["OwnerId"])?.owner,"pub fn to_def_id(self)->DefId");
  const res=definition(s,"Res","enum","rustc_hir::def");
  signature(res,"Def(DefKind,DefId),");
  signature(res,"SelfTyAlias{alias_to:DefId,is_trait_impl:bool,},");
  const cx=definition(s,"LateContext","struct","rustc_lint::context");
  definition(s,"LintContext","trait",cx.id);
  need(passes.find(["LateContext"])?.owner===cx,"matching lint context");
  signature(cx,"pub tcx:TyCtxt<'tcx>,");
  signature(cx,"impl<'tcx> LintContext for LateContext<'tcx>{");
  signature(cx,"fn emit_span_lint<S:Into<MultiSpan>>(&self,lint:&'static Lint,span:S,decorator:impl for<'a> Diagnostic<'a>,)");
  const tcx=definition(s,"ty::TyCtxt","struct","rustc_middle::ty::context"),ty=tcx.parent?.();
  need(cx.find(["TyCtxt"])?.owner===tcx&&ty,"shared TyCtxt");
  signature(ty,"pub fn trait_impl_of_assoc(self,def_id:DefId)->Option<DefId>");
  signature(ty,"pub fn item_ident(self,def_id:impl IntoQueryKey<DefId>)->Ident");
  signature(ty,"impl<'tcx> rustc_attr_ir::HasAttrs<'tcx,TyCtxt<'tcx>> for DefId{fn get_attrs(self,tcx:&TyCtxt<'tcx>)->&'tcx [rustc_attr_ir::Attribute]");
  signature(ty.find(["Ident"])?.owner,"impl fmt::Display for Ident{fn fmt(&self,f:&mut fmt::Formatter<'_>)->fmt::Result");
  signature(ty.child("print")?.child("pretty"),"pub fn def_path_str_with_args(self,def_id:impl IntoQueryKey<DefId>,args:ty::GenericArgs<'t>,)->String");
  signature(ty.parent?.()?.child("queries"),"query type_of(key:DefId)->ty::EarlyBinder<'tcx,Ty<'tcx>>");
  const sty=ty.child("sty");
  signature(sty,"pub fn kind(self)->TyKind<'tcx>");
  signature(sty?.find(["ir","TyKind"])?.owner,"Adt(I::AdtDef,I::GenericArgs)");
  signature(ty.child("adt"),"pub fn did(self)->DefId");
  signature(sty,"pub type EarlyBinder<'tcx,T> =ir::EarlyBinder<TyCtxt<'tcx>,T>;");
  signature(sty,"pub type Unnormalized<'tcx,T> =ir::Unnormalized<TyCtxt<'tcx>,T>;");
  signature(sty?.find(["ir","EarlyBinder"])?.owner,"pub fn instantiate_identity(self)->Unnormalized<I,T>");
  signature(sty?.find(["ir","Unnormalized"])?.owner,"pub fn skip_norm_wip(self)->T");
  signature(tcx.find(["Session"])?.owner,"pub fn source_map(&self)->&SourceMap");
  signature(s.find(["rustc_span","source_map","SourceMap"])?.owner,"pub fn span_to_snippet(&self,sp:Span)->Result<String,SpanSnippetError>");
  const diag=s.find([a.diag]),d=diag?.owner.source().items.get(a.diag);
  need(diag?.kind==="struct"&&diag.name===a.diag&&d&&d.attrs.some(r=>r.join("")==="derive(Diagnostic)"),"derived lint diagnostic");
  const field=d.row.slice(d.start+2),open=field.indexOf("#");
  need(open>0&&field[open+2]==="suggestion","suggestion field");
  requireShape(field.slice(0,open),"{pub ty:String,",a);
  requireShape(field.slice(groupEnd(field,open+1)),"pub suggestion:Span,}",a);
  need(["String","Some","None","Option","Vec","format"].every(id=>s.prelude(id))&&!s.macro(["format"]),"format prelude");
  const attr=(id:string)=>attributeTag(s,"find_attr",rustTokens(a.c+".tcx,"+id+","+a.attr),a.c,id,a.attr);
  const tag=attr(a.id);
  need(attr(a.adt+".did()")===tag,"matching attribute");
  return {hir,res,tag};
}

function contracts(index:RecordIndex,compat:string,owner:RecordScope,passes:RecordScope,provider:()=>string,a:Capture){
  const s=index.scope,{hir,res,tag}=verify(s,passes,a);
  const mut=index.typeImport(s,["hir","Mutability"]);
  const spec=provider(),base=passBindings(index,owner,spec,compat);
  index.provide(s,"imports",[
    'import { find_attr, record } from '+quote(compat)+';',
    'import { Mutability as Mut } from '+quote(mut)+';',
    'import { Level, type Lint } from '+quote(spec)+';',
    'export { find_attr };',
    'export { Option, None, Some, format, Vec } from '+quote(compat)+';',
    'export { declare_lint as declare_tool_lint, declare_lint_pass } from '+quote(base)+';',
    'export const '+a.level+' = Level.'+a.level+';',
    'export const '+a.attr+' = '+tag+';',
    variantTags(res,"Res"),...["TyKind","QPath","GenericArg"].map(k=>variantTags(hir,k)),
    substitute(`export interface @diag { ty:string; suggestion:Span }
export const @diag = record<@diag>;
export type AmbigArg = never;
type Span = unknown;
type DefId = Parameters<typeof find_attr<TyCtxt>>[1];
type Resolution = {tag:Res.Def;def_id:DefId} | {tag:Res.SelfTyAlias;alias_to:DefId;is_trait_impl:boolean}
    | {tag:Exclude<Res,Res.Def|Res.SelfTyAlias>;node:unknown};
type Arg = {tag:GenericArg.Lifetime;lt:{to_string():string}} | {tag:GenericArg.Type;ty:{span:Span}}
    | {tag:GenericArg.Const;c:{span:Span}} | {tag:GenericArg.Infer;node:unknown};
export interface PathSegment<T> { args:{args:readonly Arg[]}|null }
type Path<T> = {res:Resolution;segments:PathSegment<T>[]};
type Qualified<T> = {tag:QPath.Resolved;path:Path<T>} | {tag:Exclude<QPath,QPath.Resolved>;node:unknown};
export namespace hir {
    export const Mutability = Mut;
    export interface Ty<T,A=void> {
        hir_id:{owner:{to_def_id():DefId}};
        span:Span;
        kind:{tag:TyKind.Ref;inner_ty:Ty<T>;mutability:Mut} | {tag:TyKind.Path;qpath:Qualified<T>}
            | {tag:Exclude<TyKind,TyKind.Ref|TyKind.Path>;node:unknown};
    }
}
export namespace ty {
    export type TyKind = {tag:"Adt";adt:{did():DefId};args:unknown} | {tag:"Other";node:unknown};
}
interface TyCtxt {
    trait_impl_of_assoc(did:DefId):DefId|null;
    item_ident(did:DefId):{to_string():string};
    type_of(did:DefId):{instantiate_identity():{skip_norm_wip():{kind():ty.TyKind}}};
    def_path_str_with_args(did:DefId,args:unknown):string;
    sess:{source_map():{span_to_snippet(span:Span):{unwrap_or_else(f:()=>string):string}}};
}
export interface LateContext<T> {
    tcx:TyCtxt;
    emit_span_lint(lint:Lint,span:Span,diag:@diag):void;
}
export interface @trait {
    name():string;
    get_lints():Lint[];
    @fn<T>(cx:LateContext<"_">,ty:hir.Ty<T,AmbigArg>):void;
}`,a),""
  ].join("\n"));
  return index.relative(s,"imports");
}

export function typeLint(index:RecordIndex,compat:string,owner:RecordScope,passes:RecordScope,provider:()=>string,h:Handler,uses:Use[],helpers:Row){
  const {name,key,trait,fn,params,def,docs,notes}=h;
  need(params.module==="hir"&&params.context==="LateContext"&&params.marker==="AmbigArg","type inputs");
  const a:Capture={name,key,trait,fn,lt:params.lt,cx:params.cx,arg:params.arg};
  const plain=(r:Row)=>r.filter(t=>{if(!t.startsWith("//"))return true;notes.push(t);return false;});
  requireShape(plain(h.body),`match &@arg.kind{
    TyKind::Ref(_,@inner,hir::Mutability::Not)=>{
      if @cx.tcx.trait_impl_of_assoc(@arg.hir_id.owner.to_def_id()).is_some(){return;}
      if let Some(@t)=@pathFn(@cx,@inner){
        @cx.emit_span_lint(@key,@arg.span,@diag{ty:@t,suggestion:@arg.span},);
      }
    }
    _=>{}
  }`,a);
  const strings:Row=[];
  const row=plain(helpers).map(t=>{
    const txt=stringToken(t);if(txt===undefined)return t;
    strings.push(txt);return '"$'+(strings.length-1)+'"';
  });
  requireShape(row,`fn @pathFn(@c:&LateContext<'_>,@ty:&hir::Ty<'_>)->Option<String>{
    if let TyKind::Path(QPath::Resolved(_,@path))=&@ty.kind{
      match @path.res{
        Res::Def(_,@id)if find_attr!(@c.tcx,@id,@attr)=>{
          let @ident=@c.tcx.item_ident(@id);
          let @part=@path.segments.last().unwrap();
          return Some(format!("$0",@ident,@argsFn(@c,@part)));
        }
        Res::SelfTyAlias{alias_to:@did,is_trait_impl:false,..}=>{
          if let ty::Adt(@adt,@substs)=@c.tcx.type_of(@did).instantiate_identity().skip_norm_wip().kind(){
            if find_attr!(@c.tcx,@adt.did(),@attr){
              return Some(@c.tcx.def_path_str_with_args(@adt.did(),@substs));
            }
          }
        }
        _=>(),
      }
    }
    None
  }
  fn @argsFn(@ctx:&LateContext<'_>,@segment:&PathSegment<'_>)->String{
    if let Some(@args)=&@segment.args{
      let @params=@args.args.iter().map(|@param|match @param{
        GenericArg::Lifetime(@lifetime)=>@lifetime.to_string(),
        GenericArg::Type(@type)=>{@ctx.tcx.sess.source_map().span_to_snippet(@type.span).unwrap_or_else(|_|"$1".into())}
        GenericArg::Const(@value)=>{@ctx.tcx.sess.source_map().span_to_snippet(@value.span).unwrap_or_else(|_|"$2".into())}
        GenericArg::Infer(_)=>String::from("$3"),
      }).collect::<Vec<_>>();
      if !@params.is_empty(){return format!("$4",@params.join("$5"));}
    }
    String::new()
  }`,a);
  need(strings[0]==="{}{}"&&strings[4]==="<{}>","type format");
  const level=/new Lint\("[^"]+::[^"]+", Level\.(\w+),/.exec(def)?.[1];
  need(level&&def.includes("is_externally_loaded: true"),"external lint");
  a.level=level;
  const imported=["find_attr","Res","hir","AmbigArg","GenericArg","PathSegment","QPath","TyKind","declare_lint_pass","declare_tool_lint","ty",a.diag,"LateContext",trait,"LintContext"];
  const allowed=new Set(imported);
  need(uses.every(u=>allowed.delete(u.local))&&!allowed.size,"type lint imports");
  const names=[...imported.slice(0,10),level,...imported.slice(10,-1),"Some","None","Option","format","Vec",a.attr];
  const reserved=[...names.filter(id=>id!=="ty"),a.name,a.key,a.pathFn,a.argsFn,"String"];
  distinct([...reserved,a.cx,a.arg,a.inner,a.t]);
  distinct([...reserved,a.c,a.ty,a.path,a.id,a.ident,a.part,a.did,a.adt,a.substs,"kind"]);
  distinct([...reserved,a.ctx,a.segment,a.args,a.params,a.param,a.type,a.value]);
  const api=contracts(index,compat,owner,passes,provider,a);
  const code=substitute(`export class @name extends declare_lint_pass("@name", [@key]) implements @trait {
    @fn<$@lt>(@cx: LateContext<"_">, @arg: hir.Ty<$@lt, AmbigArg>) {
        if (@arg.kind.tag === TyKind.Ref && @arg.kind.mutability === hir.Mutability.Not) {
            let { inner_ty: @inner } = @arg.kind;
            if (@cx.tcx.trait_impl_of_assoc(@arg.hir_id.owner.to_def_id()) !== None) {
                return;
            }
            let @t = @pathFn(@cx, @inner);
            if (@t !== None) {
                @cx.emit_span_lint(@key, @arg.span, @diag({ ty: @t, suggestion: @arg.span }),);
            }
        }
    }
}

function @pathFn(@c: LateContext<"_">, @ty: hir.Ty<"_">): Option<string> {
    if (@ty.kind.tag === TyKind.Path && @ty.kind.qpath.tag === QPath.Resolved) {
        let { path: @path } = @ty.kind.qpath;
        switch (@path.res.tag) {
            case Res.Def: {
                let { def_id: @id } = @path.res;
                if (find_attr(@c.tcx, @id, @attr)) {
                    let @ident = @c.tcx.item_ident(@id);
                    let @part = Vec.as_slice(@path.segments).last().unwrap();
                    return Some(format("{}{}", @ident.to_string(), @argsFn(@c, @part)));
                }
                break;
            }
            case Res.SelfTyAlias: {
                if (@path.res.is_trait_impl) { break; }
                let { alias_to: @did } = @path.res;
                let kind: ty.TyKind = @c.tcx.type_of(@did).instantiate_identity().skip_norm_wip().kind();
                if (kind.tag === "Adt") {
                    let { adt: @adt, args: @substs } = kind;
                    if (find_attr(@c.tcx, @adt.did(), @attr)) {
                        return Some(@c.tcx.def_path_str_with_args(@adt.did(), @substs));
                    }
                }
            }
        }
    }
    return None;
}

function @argsFn(@ctx: LateContext<"_">, @segment: PathSegment<"_">): string {
    let @args = @segment.args;
    if (@args) {
        let @params = @args.args.map(@param => {
            switch (@param.tag) {
                case GenericArg.Lifetime: return @param.lt.to_string();
                case GenericArg.Type: {
                    let { ty: @type } = @param;
                    return @ctx.tcx.sess.source_map().span_to_snippet(@type.span).unwrap_or_else(() => #1);
                }
                case GenericArg.Const: {
                    let { c: @value } = @param;
                    return @ctx.tcx.sess.source_map().span_to_snippet(@value.span).unwrap_or_else(() => #2);
                }
                case GenericArg.Infer: return String(#3);
            }
        });
        if (@params.length) {
            return format("<{}>", @params.join(#5));
        }
    }
    return String();
}`,a).replace(/\b(inner_ty|path|def_id|adt|args|ty|c): \1\b/g,"$1").replace(/#([1235])/g,(_,k)=>quote(strings[+k]));
  return ['import { '+names.join(", ")+' } from '+quote(api)+';',"",...docs,
    def.replace("new Lint(","declare_tool_lint(").replace("Level."+level,level),"",...notes,code,""].join("\n");
}

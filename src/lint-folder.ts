// Local TypeFolder implementations that inspect a function's input types.
// Preserve the receiving Ty's own recursion, including the wildcard arm.
import {definition,distinct} from "./expansion-bridge";
import {attributePatterns} from "./lint-find";
import {parts,type Row} from "./item-syntax";
import {passBindings} from "./lint-block";
import {signature,variantTags} from "./lint-handler";
import {MethodSyntax} from "./method-syntax";
import {decl,formals} from "./receiver-types";
import {typeName} from "./record-fields";
import type {RecordIndex,RecordScope} from "./record-index";
import {shape,requireShape,type Capture} from "./record-repetitions";
import {rustTokens} from "./rust";
import {need} from "./traversal-model";
import type {Use} from "./use";
import {substitute} from "./visitor-walker";
const quote=(s:string)=>JSON.stringify(s);
type Pass={name:string;keys:Row;statics:{key:string;docs:Row;def:string}[];notes:Row};

// Validate ignored variants against both the tuple arity and the value
// namespace. Multiple independent arms must not consume the same tag.
export function ignoredTypes(s:RecordScope,types:RecordScope,match:MethodSyntax,seen=new Set<string>()){
  const d=types.source().items.get("TyKind")!;
  const variants=parts(d.row.slice(d.row.indexOf("{")+1,-1),true);

  function cases(){
    const names:Row=[];
    do{
      match.need("ty","::");
      const name=typeName(match.take()),v=s.variant(["ty",name]),row=variants.find(r=>r[0]===name);
      if(!v){
        // A type alias or a named-field struct has no tuple constructor.
        // Verify the value namespace route through both globs explicitly.
        const b=s.find(["ty",name]);
        need(b?.name===name&&(b.kind==="type"||b.kind==="struct"&&decl(b).row[formals(b).end]==="{")
          &&row?.[1]==="("&&s.find(["ty","TyKind"])?.owner.parent?.()?.id==="rustc_middle::ty","tuple namespace");
        signature(s.find(["Ty"])?.owner,"pub use rustc_type_ir::*;");
        signature(types.parent?.(),"pub use TyKind::*;");
        signature(types.parent?.(),"pub use ty_kind::*;");
        need(types.parent?.()?.find(["TyKind"])?.owner===types,"glob type");
      }else need(v.name==="TyKind"&&v.owner===types&&v.variant===name,"type variant");
      need(row&&!seen.has(name),"type variant "+name);
      if(row.length>1){
        need(row[1]==="(","tuple variant");
        const n=parts(row.slice(2,-1)).length,args=match.group("(");
        need(shape(args,"..")||shape(args,Array(n).fill("_").join(",")),"ignored fields "+name+" "+n+" "+row.join(""));
      }
      seen.add(name);names.push("ty."+name);
    }while(match.accept("|"));
    match.need("=>");
    return names;
  }
  return {cases,count:variants.length};
}

function folder(s:RecordScope,c:MethodSyntax,a:Capture,types:RecordScope){
  c.need("struct");
  a.folder=typeName(c.take());
  c.need("<","'");a.lt=typeName(c.take());c.need(">");
  requireShape(c.group("{"),"tcx:TyCtxt<'@lt>,@flag:bool,",a);
  const head=(pattern:string)=>{
    const row:Row=[];
    while(c.peek()!=="{")row.push(c.take());
    requireShape(row,pattern,a);
  };
  head("impl<'@lt>TypeFolder<TyCtxt<'@lt>>for @folder<'@lt>");
  const body=new MethodSyntax(c.group("{"));
  body.need("fn","cx","(","&","self",")","->","TyCtxt","<","'",a.lt,">");
  requireShape(body.group("{"),"self.tcx",a);
  body.need("fn","fold_ty");
  requireShape(body.group("("),"&mut self,@t:Ty<'@lt>",a);
  body.need("->","Ty","<","'",a.lt,">");
  const f=new MethodSyntax(body.group("{"));body.done();
  f.need("match",a.t,".","kind","(",")");
  const match=new MethodSyntax(f.group("{"));f.need(a.t);f.done();
  const ignored=ignoredTypes(s,types,match);
  const cases=()=>ignored.cases().join(", ");
  const valid=cases();match.need("{","}");
  const ptr=cases();need(ptr==="ty.RawPtr","metadata pointer");
  requireShape(match.group("{"),"if !@t.pointee_metadata_ty_or_projection(self.tcx).is_unit(){self.@flag=true;}",a);
  const invalid=cases();
  requireShape(match.rest(),"self.@flag=true,_=>return @t.super_fold_with(self),",a);
  return {valid,invalid};
}

function checkTypes(s:RecordScope){
  const fold=definition(s,"TypeFolder","trait","rustc_type_ir::fold");
  for(const id of ["TypeFoldable","TypeSuperFoldable"])definition(s,id,"trait",fold.id);
  signature(fold,"fn cx(&self)->I;");
  signature(fold,"fn fold_ty(&mut self,t:I::Ty)->I::Ty");
  const ty=definition(s,"Ty","struct","rustc_middle::ty"),tcx=definition(s,"TyCtxt","struct",ty.id+"::context");
  const sty=definition(s,"ty::TyKind","type",ty.id+"::sty");
  signature(sty,"pub type TyKind<'tcx>=ir::TyKind<TyCtxt<'tcx>>;");
  const types=sty.find(["ir","TyKind"])?.owner;
  need(types&&types.id==="rustc_type_ir::ty_kind","TyKind declaration");
  signature(sty,"pub fn kind(self)->TyKind<'tcx>");
  signature(sty,"pub fn pointee_metadata_ty_or_projection(self,tcx:TyCtxt<'tcx>)->Ty<'tcx>");
  signature(sty,"pub fn is_unit(self)->bool");
  signature(ty.child("structural_impls"),"fn fold_with<F:TypeFolder<TyCtxt<'tcx>>>(self,folder:&mut F)->Self{folder.fold_ty(self)}");
  signature(ty.child("structural_impls"),"impl<'tcx> TypeSuperFoldable<TyCtxt<'tcx>> for Ty<'tcx>");
  signature(types,"pub fn inputs(self)->I::FnInputTys");
  signature(sty.find(["ir","EarlyBinder"])?.owner,"pub fn instantiate_identity(self)->Unnormalized<I,T>");
  signature(sty.find(["ir","Unnormalized"])?.owner,"pub fn skip_norm_wip(self)->T");
  signature(ty.child("fold"),"pub fn instantiate_bound_regions_with_erased<T>(self,value:Binder<'tcx,T>)->T");
  signature(tcx.find(["crate","queries"])?.owner.child("queries"),"query fn_sig(key:DefId)->ty::EarlyBinder<'tcx,ty::PolyFnSig<'tcx>>");
  signature(tcx,"pub fn emit_node_span_lint(self,lint:&'static Lint,hir_id:HirId,span:impl Into<MultiSpan>,decorator:impl for<'a>Diagnostic<'a>,)");
  signature(ty,"impl<'tcx>rustc_attr_ir::HasAttrs<'tcx,TyCtxt<'tcx>> for LocalDefId{fn get_attrs(self,tcx:&TyCtxt<'tcx>)->&'tcx [rustc_attr_ir::Attribute]");
  const cx=definition(s,"LateContext","struct","rustc_lint::context");
  definition(s,"LintContext","trait",cx.id);
  need(cx.find(["TyCtxt"])?.owner===tcx&&s.primitive("bool")&&["std::iter","core::iter"].includes(s.find(["iter"])?.external??""),"input paths");
  signature(cx,"pub tcx:TyCtxt<'tcx>,");
  signature(cx,"impl<'tcx>LintContext for LateContext<'tcx>{");
  signature(cx,"fn emit_span_lint<S:Into<MultiSpan>>(&self,lint:&'static Lint,span:S,decorator:impl for<'a>Diagnostic<'a>,)");
  definition(s,"Span","struct","rustc_span::span_encoding");
  definition(s,"LocalDefId","struct","rustc_span::def_id");
  const kind=definition(s,"hir::intravisit::FnKind","enum","rustc_hir::intravisit");
  signature(kind,"ItemFn(Ident,&'a Generics<'a>,FnHeader),Method(Ident,&'a FnSig<'a>),Closure,");
  const hir=definition(s,"hir::FnDecl","struct","rustc_hir::hir");
  definition(s,"hir::Body","struct",hir.id);
  signature(hir,"pub inputs:&'hir [Ty<'hir>],");
  signature(hir,"pub header:FnHeader,");
  signature(hir,"pub abi:ExternAbi,");
  const abi=definition(s,"ExternAbi","enum","rustc_abi::extern_abi");
  need(hir.find(["ExternAbi"])?.owner===abi,"header ABI");
  return {types,kind,abi};
}

export function folderLint(index:RecordIndex,compat:string,owner:RecordScope,provider:()=>string,pass:Pass,uses:Use[],row:Row,has:(sig:string)=>boolean){
  const s=index.scope,a:Capture={name:pass.name};
  const docs={struct:[] as Row,flag:[] as Row,raw:[] as Row,pass:[] as Row,attr:[] as Row};
  const c=new MethodSyntax(row.filter((t,i)=>{
    if(!t.startsWith("//"))return true;
    let j=i+1;
    while(row[j]?.startsWith("//"))j++;
    const dest=row[j]==="struct"?docs.struct:row[j+1]===":"?docs.flag:row[j+2]==="RawPtr"?docs.raw:
      row[j]==="impl"&&row[j+5]==="LateLintPass"?docs.pass:row[j]==="if"&&row[j+2]==="find_attr"?docs.attr:pass.notes;
    dest.push(t);
    return false;
  }));
  const {types,kind,abi}=checkTypes(s),{valid,invalid}=folder(s,c,a,types);
  requireShape(c.rest(),`impl<'@lt>LateLintPass<'@lt>for @name{
    fn check_fn(&mut self,@cx:&LateContext<'@lt>,@kind:hir::intravisit::FnKind<'@lt>,@decl:&'@lt hir::FnDecl<'_>,
      _:&'@lt hir::Body<'_>,@span:Span,@id:LocalDefId,){
      use hir::intravisit::FnKind;
      let @abi=match @kind{
        FnKind::ItemFn(_ ,_,@header,..)=>@header.abi,
        FnKind::Method(_,@method,..)=>@method.header.abi,
        _=>return,
      };
      if @abi!=ExternAbi::@abiTag{return;}
      let @sig=@cx.tcx.fn_sig(@id).instantiate_identity().skip_norm_wip();
      let @sig=@cx.tcx.instantiate_bound_regions_with_erased(@sig);
      for (@input,@hir) in iter::zip(@sig.inputs(),@decl.inputs){
        let mut @checker=@folder{tcx:@cx.tcx,@flag:false};
        @input.fold_with(&mut @checker);
        if @checker.@flag{
          @cx.tcx.emit_node_span_lint(@argKey,@hir.hir_id,@hir.span,@argDiag{ty:*@input},);
        }
      }
      if !find_attr!(@cx.tcx,@id,@tuple(..)|@variant{..}){
        @cx.emit_span_lint(@unitKey,@span,@unitDiag);
      }
    }
  }`,a);
  need(has(`fn check_fn(&mut self,_:&LateContext<'tcx>,_:rustc_hir::intravisit::FnKind<'tcx>,
    _:&'tcx rustc_hir::FnDecl<'tcx>,_:&'tcx rustc_hir::Body<'tcx>,_:rustc_span::Span,_:rustc_span::def_id::LocalDefId){}`),"pass callback");
  need(pass.keys.length===2&&pass.keys.includes(a.argKey)&&pass.keys.includes(a.unitKey),"paired lints");
  const members=abi.source().items.get("ExternAbi")!.row;
  need(parts(members.slice(members.indexOf("{")+1,-1),true).some(m=>m.length===1&&m[0]===a.abiTag),"unit ABI");
  for(const [name,body] of [[a.argDiag,"<'@region>{pub ty:Ty<'@region>,}"],[a.unitDiag,";"]]){
    const b=s.find([name]);need(b?.name===name&&b.kind==="struct"&&decl(b).attrs.some(r=>r.join("")==="derive(Diagnostic)"),"derived diagnostic");
    const d=decl(b);
    requireShape(d.row.slice(d.start+2),body,a);
    if(name===a.argDiag)need(b.owner.find(["Ty"])?.owner===s.find(["Ty"])?.owner,"diagnostic type");
  }
  const pattern=a.tuple+"(..)|"+a.variant+"{..}";
  const attrs=attributePatterns(s,"find_attr",rustTokens(a.cx+".tcx,"+a.id+","+pattern),a.cx+".tcx",a.id,pattern);
  need(attrs.get(a.tuple)?.tuple&&attrs.get(a.variant)?.fields&&!s.find([a.tuple])&&!s.find([a.variant]),"attribute variants");
  const names=["iter","ExternAbi","find_attr","hir","declare_lint","declare_lint_pass","ty","Ty","TyCtxt","Span","LocalDefId",a.argDiag,a.unitDiag,"LateContext","LateLintPass"];
  const allowed=new Set([...names,"LintContext","TypeFoldable","TypeFolder","TypeSuperFoldable"]);
  need(uses.every(u=>allowed.delete(u.local))&&!allowed.size,"folder imports");
  need(uses.some(u=>u.local==="iter"&&["std::iter","core::iter"].includes(u.path.join("::"))),"slice iterators");
  const levels=new Set<string>();
  const statics=pass.statics.flatMap(({def,docs})=>{
    const level=/new Lint\("[^"]+", Level\.(\w+),/.exec(def)?.[1];
    need(level,"lint level");levels.add(level);
    return [...docs,def.replace("new Lint(","declare_lint(").replace("Level."+level,level),""];
  });
  names.push(a.tuple,a.variant,...levels,"matches");
  a.arg=a.t==="ty"?"ty_":a.t;
  a.bound=a.sig+"_";
  distinct([...names,...pass.keys,a.name,a.folder,"Pass"]);
  distinct([...names,...pass.keys,a.folder,"FnKind",a.cx,a.kind,a.decl,a.span,a.id,a.abi,a.sig,a.bound,a.input,a.hir,a.checker]);
  distinct([a.arg,"kind","ty","matches"]);
  distinct([a.flag,"tcx","cx","fold_ty"]);
  need(a.tuple!=="a"&&a.variant!=="a"&&a.method!==a.kind&&a.header!==a.kind,"pattern bindings");
  const spec=provider(),base=passBindings(index,owner,spec,compat);
  index.provide(s,"imports",[
    'import { find_data_attr as find_attr, record } from '+quote(compat)+';',
    'import { Level, type Lint } from '+quote(spec)+';',
    'export { find_attr };',
    'export { matches, sliceIter as iter } from '+quote(compat)+';',
    'export { declare_lint, declare_lint_pass } from '+quote(base)+';',
    ...[...levels].map(k=>"export const "+k+" = Level."+k+";"),
    ...[a.tuple,a.variant].map(k=>"export const "+k+" = "+[...attrs.keys()].indexOf(k)+";"),
    variantTags(types,"TyKind","ty"),variantTags(abi,"ExternAbi"),variantTags(kind,"FnKind","Kind"),contracts(a)
  ].join("\n"));
  const code=render(a,valid,invalid).split("\n").flatMap(line=>{
    const text=line.trimStart(),pad=line.slice(0,line.length-text.length);
    const rows=text.startsWith("interface ")?docs.struct:text.startsWith(a.flag+":")?docs.flag:
      text.startsWith("else if (")?docs.raw:text.startsWith("export class ")?docs.pass:
      text.startsWith("if (!find_attr(")?docs.attr:[];
    return [...rows.map(row=>pad+row),line];
  });
  return ["import { "+names.join(", ")+" } from "+quote(index.relative(s,"imports"))+";","",...statics,
    "const Pass = declare_lint_pass("+quote(pass.name)+", ["+pass.keys.join(", ")+"]);","",...pass.notes,
    ...code,""].join("\n");
}

function contracts(a:Capture){
  return substitute(`export type Span = unknown;
export interface LocalDefId {
    get_attrs<T>(cx:TyCtxt<T>):readonly ({tag:0;v0:number|{tag:number}}|{tag:1|2})[];
}
export namespace hir {
    export namespace intravisit {
        export const FnKind = Kind;
        export type FnKind<T> = {tag:Kind.ItemFn;header:{abi:ExternAbi}}
            | {tag:Kind.Method;sig:{header:{abi:ExternAbi}}} | {tag:Kind.Closure};
    }
    export interface FnDecl<T> { inputs:readonly {hir_id:unknown;span:Span}[] }
    export type Body<T> = unknown;
}
export interface TypeFolder<T> {
    cx():TyCtxt<T>;
    fold_ty(t:Ty<T>):Ty<T>;
}
export interface Ty<T> {
    kind():{tag:ty};
    pointee_metadata_ty_or_projection(cx:TyCtxt<T>):{is_unit():boolean};
    fold_with(folder:TypeFolder<T>):Ty<T>;
    super_fold_with(folder:TypeFolder<T>):Ty<T>;
}
export interface TyCtxt<T> {
    fn_sig(id:LocalDefId):{instantiate_identity():{skip_norm_wip():unknown}};
    instantiate_bound_regions_with_erased(sig:unknown):{inputs():readonly Ty<T>[]};
    emit_node_span_lint(lint:Lint,id:unknown,span:Span,d:@argDiag<T>):void;
}
export type @argDiag<T> = {ty:Ty<T>};
export const @argDiag = record<@argDiag<unknown>>;
export const @unitDiag = record({});
export interface LateContext<T> {
    tcx:TyCtxt<T>;
    emit_span_lint(lint:Lint,span:Span,d:typeof @unitDiag):void;
}
export interface LateLintPass {
    name():string;
    get_lints():Lint[];
    check_fn<T>(cx:LateContext<T>,kind:hir.intravisit.FnKind<T>,decl:hir.FnDecl<"_">,body:hir.Body<"_">,span:Span,id:LocalDefId):void;
}
`,a);
}

function render(a:Capture,valid:string,invalid:string){
  return substitute(`interface @folder<$@lt> {
    tcx: TyCtxt<$@lt>;
    @flag: boolean;
}

function @folder<$@lt>(fields: @folder<$@lt>) {
    return {
        ...fields,
        cx(): TyCtxt<$@lt> {
            return this.tcx;
        },
        fold_ty(@arg: Ty<$@lt>): Ty<$@lt> {
            let kind = @arg.kind().tag;
            if (matches(kind, ${valid})) {}
            else if (kind === ty.RawPtr) {
                if (!@arg.pointee_metadata_ty_or_projection(this.tcx).is_unit()) {
                    this.@flag = true;
                }
            } else if (matches(kind, ${invalid})) this.@flag = true;
            else return @arg.super_fold_with(this);
            return @arg;
        }
    };
}

export class @name extends Pass implements LateLintPass {
    check_fn<$@lt>(
        @cx: LateContext<$@lt>,
        @kind: hir.intravisit.FnKind<$@lt>,
        @decl: hir.FnDecl<"_">,
        _: hir.Body<"_">,
        @span: Span,
        @id: LocalDefId,
    ) {
        const { FnKind } = hir.intravisit;
        let @abi = @kind.tag === FnKind.ItemFn ? @kind.header.abi
            : @kind.tag === FnKind.Method ? @kind.sig.header.abi : null;
        if (@abi !== ExternAbi.@abiTag) return;

        let @bound = @cx.tcx.fn_sig(@id).instantiate_identity().skip_norm_wip();
        let @sig = @cx.tcx.instantiate_bound_regions_with_erased(@bound);
        for (let [@input, @hir] of iter.zip(@sig.inputs(), @decl.inputs)) {
            let @checker = @folder({ tcx: @cx.tcx, @flag: false });
            @input.fold_with(@checker);
            if (@checker.@flag) {
                @cx.tcx.emit_node_span_lint(
                    @argKey,
                    @hir.hir_id,
                    @hir.span,
                    @argDiag({ ty: @input }),
                );
            }
        }
        if (!find_attr(@cx.tcx, @id, a => matches(a.tag, @tuple, @variant))) {
            @cx.emit_span_lint(@unitKey, @span, @unitDiag);
        }
    }
}`,a);
}

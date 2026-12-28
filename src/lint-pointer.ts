// Guarded HIR pointer checks. Keep symbol sets, operand indices and the
// layout exception attached to the corresponding match arm.
import {definition,distinct} from "./expansion-bridge";
import {binding} from "./flow-bindings";
import type {Row} from "./item-syntax";
import {passBindings} from "./lint-block";
import {attributeTag} from "./lint-find";
import {signature,variantTags} from "./lint-handler";
import {diagnosticAlternatives,diagnosticGroups} from "./lint-queries";
import {MethodSyntax} from "./method-syntax";
import {decl,formals} from "./receiver-types";
import {typeName,variants} from "./record-fields";
import type {RecordIndex,RecordScope} from "./record-index";
import {requireShape,type Capture} from "./record-repetitions";
import {rustTokens} from "./rust";
import {need} from "./traversal-model";
import type {Use} from "./use";
import {substitute} from "./visitor-walker";
const quote=(s:string)=>JSON.stringify(s);
type Pass={name:string;keys:Row;statics:{key:string;docs:Row;def:string}[];notes:Row};

function rules(cursor:MethodSyntax,symbol:(name:string)=>void){
  const lines:Row=[],seen=new Set<string>();
  while(cursor.peek()==="sym"){
    const names=diagnosticAlternatives(cursor,id=>{
      need(!seen.has(id),"overlapping diagnostic item");
      seen.add(id);symbol(id);
    });
    cursor.need("=>","(","&","[");
    const args:Row=[];
    do{
      const i=cursor.take();
      need(/^(0|[1-9][0-9]*)$/.test(i)&&Number(i)<2**32-1,"argument index");
      args.push(i);
    }while(cursor.accept(","));
    cursor.need("]",",");
    const flag=cursor.take();
    need(flag==="true"||flag==="false","layout policy");
    cursor.need(")",",");
    lines.push((lines.length?"else ":"")+"if (matches(@diag_name, "+names.join(", ")+")) {",
      "    @arg_indices = ["+args.join(", ")+"]; @are_zsts_allowed = "+flag+";","}");
  }
  need(lines.length,"missing argument rules");
  cursor.need("_","=>","return",",");cursor.done();
  return [...lines,"else return;"];
}

export function diagnostic(s:RecordScope,name:string,fields:Record<string,Record<string,string>>){
  const b=binding(s,name,"enum");
  need(b.owner.id==="rustc_lint::diagnostics"&&decl(b).attrs.some(r=>r.join("")==="derive(Diagnostic)"),"diagnostic enum");
  const all=variants(decl(b).row.slice(formals(b).end+1,-1),r=>["diag","help","note","label"].includes(r[0]));
  need(all.size===Object.keys(fields).length,"diagnostic variants");
  const ids:number[]=[];
  for(const [key,expected] of Object.entries(fields)){
    const f=all.get(key)?.fields,cap:Capture={};
    need(f&&f.size===Object.keys(expected).length,"diagnostic fields");
    for(const [id,type] of Object.entries(expected))requireShape(f.get(id)?.type??[],type,cap);
    ids.push([...all.keys()].indexOf(key));
  }
  return ids;
}

export function pointerInputs(ctx:RecordIndex,a:Capture){
  const s=ctx.scope,hir=binding(s,"Expr","struct").owner,cx=binding(s,"LateContext","struct").owner;
  const helper=binding(s,a.peel_casts,"fn"),src=ctx.load(helper.owner);
  const item=decl(helper);
  requireShape(item.row.slice(item.start,item.row.indexOf("{")),"fn @name<'@t>(@cx:&LateContext<'@t>,mut @e:&'@t Expr<'@t>,)->&'@t Expr<'@t>",{name:helper.name});
  need(helper.owner.find(["LateContext"])?.owner===cx&&helper.owner.find(["Expr"])?.owner===hir&&
    src?.includes("export function "+helper.name+"<")&&src.includes(".peel_blocks();"),"translated expression walker");
  return {helper,hir,cx};
}

function inputs(ctx:RecordIndex,a:Capture){
  const s=ctx.scope,{helper,hir,cx}=pointerInputs(ctx,a);
  const ast=definition(s,"LitKind","enum","rustc_ast::ast");
  definition(s,"BinOpKind","enum",ast.id);
  definition(s,"TyKind","enum",hir.id);
  definition(s,"ExprKind","enum",hir.id);
  const span=definition(s,"Span","struct","rustc_span::span_encoding");
  const raw=s.variant(["RawPtr"]);
  need(raw?.owner.id==="rustc_type_ir::ty_kind"&&raw.name==="TyKind"&&raw.variant==="RawPtr","pointer variant");
  signature(raw.owner,"RawPtr(I::Ty,Mutability),");
  signature(hir,"Binary(BinOp,&'hir Expr<'hir>,&'hir Expr<'hir>),");
  signature(hir,"Lit(Lit),");
  signature(hir,"Ptr(&'hir Ty<'hir>,Mutability),");
  signature(ast,"Int(Pu128,LitIntType),");
  signature(ast,"Eq,");
  signature(span.parent?.(),"pub fn contains(self,other:Span)->bool");
  const ty=cx.find(["TyCtxt"])?.owner.parent?.(),results=cx.find(["ty","TypeckResults"])?.owner;
  need(s.find(["LintContext"])?.owner===cx,"lint context trait");
  signature(cx,"fn emit_span_lint<S:Into<MultiSpan>>(&self,lint:&'static Lint,span:S,decorator:impl for<'a>Diagnostic<'a>,)");
  const layout=ty?.child("layout");
  signature(layout,"pub type TyAndLayout<'tcx>=rustc_abi::TyAndLayout<'tcx,Ty<'tcx>>;");
  signature(layout?.find(["LayoutData"])?.owner,"pub fn is_1zst(&self)->bool");
  signature(cx,"pub fn typing_env(&self)->TypingEnv<'tcx>");
  signature(results,"pub fn expr_ty(&self,expr:&hir::Expr<'_>)->Ty<'tcx>");
  signature(results,"pub fn expr_ty_opt(&self,expr:&hir::Expr<'_>)->Option<Ty<'tcx>>");
  signature(ty?.child("sty"),"pub fn is_ref(self)->bool");
  signature(ty?.child("sty"),"pub fn is_fn(self)->bool");
  signature(ty,"pub fn opt_item_ident(self,def_id:impl IntoQueryKey<DefId>)->Option<Ident>");
  signature(ty,"pub fn as_query_input<T>(self,value:T)->PseudoCanonicalInput<'tcx,T>");
  signature(ty?.parent?.()?.child("queries"),"query layout_of(key:ty::PseudoCanonicalInput<'tcx,Ty<'tcx>>)->Result<ty::layout::TyAndLayout<'tcx>,&'tcx ty::layout::LayoutError<'tcx>>");
  signature(ty,"impl<'tcx>rustc_attr_ir::HasAttrs<'tcx,TyCtxt<'tcx>> for DefId{fn get_attrs(self,tcx:&TyCtxt<'tcx>)->&'tcx [rustc_attr_ir::Attribute]");
  const tag=attributeTag(s,"find_attr",rustTokens(a.cx+".tcx,"+a.def_id+","+a.attr),a.cx,a.def_id,a.attr);
  const ptr={orig_ty:"Ty<'@d>",label:"Span"};
  const ids=diagnostic(s,a.useless,{[a.FnRet]:{fn_name:"Ident"},[a.FnPtr]:ptr,[a.Ref]:ptr});
  const invalid=diagnostic(s,a.invalid,{[a.Inline]:{null_span:"Span"},[a.Through]:{null_span:"Span"}});
  return {ast,hir,helper,raw,tag,ids:[...ids,...invalid]};
}
function analyze(row:Row,a:Capture,symbol:(id:string)=>void){
  const comments:Row[]=[],plain:Row=[];
  let pending:Row=[];
  for(const t of row){
    if(t.startsWith("//"))pending.push(t);
    else{
      if(pending.length){comments.push(pending);pending=[];}
      plain.push(t);
    }
  }
  const start=plain.findIndex((t,i)=>t==="{"&&plain[i-2]==="match"&&plain[i-3]==="=");
  need(start>0,"symbol match arms");
  const cursor=new MethodSyntax(plain.slice(start));
  const arms=rules(new MethodSyntax(cursor.group("{")),symbol);
  const {out,groups}=diagnosticGroups([...plain.slice(0,start),"{","}",...cursor.rest()],symbol);
  requireShape(out,`fn @useless_check<'a, '@tcx: 'a>(
    @cx: &'a LateContext<'@tcx>,
    mut @e: &'a Expr<'a>,
) -> Option<@useless<'@tcx>> {
    let mut @had_at_least_one_cast = false;
    loop {
        @e = @e.peel_blocks();
        if let ExprKind::MethodCall(_, _expr, [], _) = @e.kind
            && let Some(@def_id) = @cx.typeck_results().type_dependent_def_id(@e.hir_id)
            && find_attr!(@cx.tcx, @def_id, @attr)
            && let Some(@fn_name) = @cx.tcx.opt_item_ident(@def_id)
        {
            return Some(@useless::@FnRet { @fn_name });
        } else if let ExprKind::Call(@path, _args) = @e.kind
            && let ExprKind::Path(ref @qpath) = @path.kind
            && let Some(@def_id) = @cx.qpath_res(@qpath, @path.hir_id).opt_def_id()
            && find_attr!(@cx.tcx, @def_id, @attr)
            && let Some(@fn_name) = @cx.tcx.opt_item_ident(@def_id)
        {
            return Some(@useless::@FnRet { @fn_name });
        }
        @e = if let ExprKind::Cast(@expr, @cast_ty) = @e.kind
            && let TyKind::Ptr(..) = @cast_ty.kind
        {
            @had_at_least_one_cast = true;
            @expr
        } else if let ExprKind::MethodCall(_, @expr, [], _) = @e.kind
            && let Some(@def_id) = @cx.typeck_results().type_dependent_def_id(@e.hir_id)
            && matches!(@cx.tcx.get_diagnostic_name(@def_id), Some(#0))
        {
            @had_at_least_one_cast = true;
            @expr
        } else if @had_at_least_one_cast {
            let @orig_ty = @cx.typeck_results().expr_ty(@e);
            return if @orig_ty.is_fn() {
                Some(@useless::@FnPtr { @orig_ty, label: @e.span })
            } else if @orig_ty.is_ref() {
                Some(@useless::@Ref { @orig_ty, label: @e.span })
            } else {
                None
            };
        } else {
            return None;
        };
    }
}
fn @is_null_ptr<'@tcx>(@cx: &LateContext<'@tcx>, @expr: &'@tcx Expr<'_>) -> Option<Span> {
    let @expr = @peel_casts(@cx, @expr);
    if let ExprKind::Call(@path, []) = @expr.kind
        && let ExprKind::Path(ref @qpath) = @path.kind
        && let Some(@def_id) = @cx.qpath_res(@qpath, @path.hir_id).opt_def_id()
        && let Some(@diag_item) = @cx.tcx.get_diagnostic_name(@def_id)
    {
        (@diag_item == sym::@ptr_null || @diag_item == sym::@ptr_null_mut).then_some(@expr.span)
    } else if let ExprKind::Lit(@spanned) = @expr.kind
        && let LitKind::Int(@v, _) = @spanned.node
    {
        (@v == 0).then_some(@expr.span)
    } else {
        None
    }
}
impl<'@tcx> LateLintPass<'@tcx> for @name {
    fn check_expr(&mut self, @cx: &LateContext<'@tcx>, @expr: &'@tcx Expr<'_>) {
        match @expr.kind {
            ExprKind::Call(@path, [@arg])
                if let ExprKind::Path(ref @qpath) = @path.kind
                    && let Some(@def_id) = @cx.qpath_res(@qpath, @path.hir_id).opt_def_id()
                    && matches!(
                        @cx.tcx.get_diagnostic_name(@def_id),
                        Some(#1)
                    )
                    && let Some(@diag) = @useless_check(@cx, @arg) =>
            {
                @cx.emit_span_lint(@first, @expr.span, @diag)
            }
            ExprKind::Call(@path, @args)
                if let ExprKind::Path(ref @qpath) = @path.kind
                    && let Some(@def_id) = @cx.qpath_res(@qpath, @path.hir_id).opt_def_id()
                    && let Some(@diag_name) = @cx.tcx.get_diagnostic_name(@def_id) =>
            {
                let (@arg_indices, @are_zsts_allowed): (&[_], _) = match @diag_name {};
                for &@arg_idx in @arg_indices {
                    if let Some(@arg) = @args.get(@arg_idx)
                        && let Some(@null_span) = @is_null_ptr(@cx, @arg)
                        && let Some(@ty) = @cx.typeck_results().expr_ty_opt(@arg)
                        && let RawPtr(@ty, _mutbl) = @ty.kind()
                    {
                        let @typing_env = @cx.typing_env();
                        if @are_zsts_allowed
                            && @cx
                                .tcx
                                .layout_of(@typing_env.as_query_input(@ty))
                                .is_ok_and(|@layout| @layout.is_1zst())
                        {
                            break;
                        }
                        let @diag = if @arg.span.contains(@null_span) {
                            @invalid::@Inline { @null_span }
                        } else {
                            @invalid::@Through { @null_span }
                        };
                        @cx.emit_span_lint(@second, @expr.span, @diag)
                    }
                }
            }
            ExprKind::MethodCall(_, @receiver, _, _)
                if let Some(@def_id) = @cx.typeck_results().type_dependent_def_id(@expr.hir_id)
                    && matches!(
                        @cx.tcx.get_diagnostic_name(@def_id),
                        Some(#2)
                    )
                    && let Some(@diag) = @useless_check(@cx, @receiver) =>
            {
                @cx.emit_span_lint(@first, @expr.span, @diag)
            }
            ExprKind::Binary(@op, @left, @right) if matches!(@op.node, BinOpKind::Eq) => {
                let @to_check: &Expr<'_>;
                let @diag: @useless<'_>;
                if let Some(@ddiag) = @useless_check(@cx, @left) {
                    @to_check = @right;
                    @diag = @ddiag;
                } else if let Some(@ddiag) = @useless_check(@cx, @right) {
                    @to_check = @left;
                    @diag = @ddiag;
                } else {
                    return;
                }
                match @to_check.kind {
                    ExprKind::Cast(@cast_expr, _)
                        if let ExprKind::Lit(@spanned) = @cast_expr.kind
                            && let LitKind::Int(@v, _) = @spanned.node
                            && @v == 0 =>
                    {
                        @cx.emit_span_lint(@first, @expr.span, @diag)
                    }
                    ExprKind::Call(@path, [])
                        if let ExprKind::Path(ref @qpath) = @path.kind
                            && let Some(@def_id) = @cx.qpath_res(@qpath, @path.hir_id).opt_def_id()
                            && let Some(@diag_item) = @cx.tcx.get_diagnostic_name(@def_id)
                            && (@diag_item == sym::@ptr_null || @diag_item == sym::@ptr_null_mut) =>
                    {
                        @cx.emit_span_lint(@first, @expr.span, @diag)
                    }
                    _ => {}
                }
            }
            _ => {}
        }
    }
}`,a);
  for(const id of [a.ptr_null,a.ptr_null_mut])symbol(id);
  return {arms,comments,pending,groups};
}

function render(a:Capture,keys:Row,arms:Row,comments:Row[],groups:Row){
  const lines=substitute(`
function @useless_check<$@tcx>(@cx: LateContext<$@tcx>, @e: Expr<$@tcx>): Option<@useless<$@tcx>> {
    let @had_at_least_one_cast = false;
    for (;;) {
        @e = @e.peel_blocks();
        if (@e.kind.MethodCall && !@e.kind.MethodCall.args.length) {
            let @def_id = @cx.typeck_results().type_dependent_def_id(@e.hir_id);
            if (@def_id != null && find_attr(@cx.tcx, @def_id, @attr)) {
                let @fn_name = @cx.tcx.opt_item_ident(@def_id);
                if (@fn_name != null) return Some(@useless.@FnRet({@fn_name}))
            }
        } else if (@e.kind.Call) {
            let { @path } = @e.kind.Call;
            if (@path.kind.Path) {
                let { @qpath } = @path.kind.Path;
                let @def_id = @cx.qpath_res(@qpath, @path.hir_id).opt_def_id();
                if (@def_id != null && find_attr(@cx.tcx, @def_id, @attr)) {
                    let @fn_name = @cx.tcx.opt_item_ident(@def_id);
                    if (@fn_name != null) return Some(@useless.@FnRet({@fn_name}))
                }
            }
        }
        if (@e.kind.Cast && @e.kind.Cast.ty.kind === TyKind.Ptr) {
            let { @expr } = @e.kind.Cast;
            @had_at_least_one_cast = true;
            @e = @expr;
            continue;
        }
        if (@e.kind.MethodCall && !@e.kind.MethodCall.args.length) {
            let { @expr } = @e.kind.MethodCall;
            let @def_id = @cx.typeck_results().type_dependent_def_id(@e.hir_id);
            if (@def_id != null && matches(@cx.tcx.get_diagnostic_name(@def_id), #0)) {
                @had_at_least_one_cast = true;
                @e = @expr;
                continue;
            }
        }
        if (@had_at_least_one_cast) {
            let @orig_ty = @cx.typeck_results().expr_ty(@e);
            return @orig_ty.is_fn() ? Some(@useless.@FnPtr({@orig_ty, label: @e.span}))
            : @orig_ty.is_ref() ? Some(@useless.@Ref({@orig_ty, label: @e.span})) : None
        } else return None
    }
}

function @is_null_ptr<$@tcx>(@cx: LateContext<$@tcx>, @expr: Expr<$@tcx>): Option<Span> {
    @expr = @peel_casts(@cx, @expr);
    if (@expr.kind.Call && !@expr.kind.Call.args.length) {
        let { @path } = @expr.kind.Call;
        if (@path.kind.Path) {
            let { @qpath } = @path.kind.Path;
            let @def_id = @cx.qpath_res(@qpath, @path.hir_id).opt_def_id();
            if (@def_id != null) {
                let @diag_item = @cx.tcx.get_diagnostic_name(@def_id);
                if (@diag_item != null) return (@diag_item === sym.@ptr_null || @diag_item === sym.@ptr_null_mut) ? Some(@expr.span) : None
            }
        }
    }
    else if (@expr.kind.Lit) {
        let { @spanned } = @expr.kind.Lit;
        if (@spanned.node.tag === LitKind.Int) {
            let { @v } = @spanned.node;
            return @v === 0n ? Some(@expr.span) : None
        }
    }
    return None
}

export class @name extends declare_lint_pass("@name", [#keys]) implements LateLintPass {
    check_expr<$@tcx>(@cx: LateContext<$@tcx>, @expr: Expr<$@tcx>) {
        if (@expr.kind.Call && @expr.kind.Call.args.length === 1) {
            let { @path, args: [@arg] } = @expr.kind.Call;
            if (@path.kind.Path) {
                let { @qpath } = @path.kind.Path;
                let @def_id = @cx.qpath_res(@qpath, @path.hir_id).opt_def_id();
                if (@def_id != null && matches(@cx.tcx.get_diagnostic_name(@def_id), #1)) {
                    let @diag = @useless_check(@cx, @arg);
                    if (@diag != null) return @cx.emit_span_lint(@first, @expr.span, @diag)
                }
            }
        }
        if (@expr.kind.Call) {
            let { @path, @args } = @expr.kind.Call;
            if (@path.kind.Path) {
                let { @qpath } = @path.kind.Path;
                let @def_id = @cx.qpath_res(@qpath, @path.hir_id).opt_def_id();
                if (@def_id == null) return;
                let @diag_name = @cx.tcx.get_diagnostic_name(@def_id);
                if (@diag_name == null) return;
                let @arg_indices: number[], @are_zsts_allowed: boolean;
                RULES
                for (let @arg_idx of @arg_indices) {
                    let @arg = @args.at(@arg_idx);
                    if (@arg == null) continue;
                    let @null_span = @is_null_ptr(@cx, @arg);
                    if (@null_span == null) continue;
                    let @ty = @cx.typeck_results().expr_ty_opt(@arg);
                    if (@ty == null) continue;
                    let kind = @ty.kind();
                    if (kind.tag === RawPtr) {
                        let { @ty } = kind;
                        let @typing_env = @cx.typing_env();
                        if (@are_zsts_allowed && @cx.tcx.layout_of(@typing_env.as_query_input(@ty)).is_ok_and(@layout => @layout.is_1zst())) {
                            break;
                        }
                        let @diag = @arg.span.contains(@null_span) ? @invalid.@Inline({@null_span}) : @invalid.@Through({@null_span});
                        @cx.emit_span_lint(@second, @expr.span, @diag)
                    }
                }
            }
        }
        else if (@expr.kind.MethodCall) {
            let { expr: @receiver } = @expr.kind.MethodCall;
            let @def_id = @cx.typeck_results().type_dependent_def_id(@expr.hir_id);
            if (@def_id != null && matches(@cx.tcx.get_diagnostic_name(@def_id), #2)) {
                let @diag = @useless_check(@cx, @receiver);
                if (@diag != null) @cx.emit_span_lint(@first, @expr.span, @diag)
            }
        }
        else if (@expr.kind.Binary) {
            let { @op, @left, @right } = @expr.kind.Binary;
            if (matches(@op.node, BinOpKind.Eq)) {
                let @to_check: Expr<$@tcx>;
                let @diag: @useless<$@tcx>;
                let @ddiag = @useless_check(@cx, @left);
                if (@ddiag != null) {
                    @to_check = @right;
                    @diag = @ddiag;
                } else if ((@ddiag = @useless_check(@cx, @right)) != null) {
                    @to_check = @left;
                    @diag = @ddiag;
                } else return;
                if (@to_check.kind.Cast) {
                    let { expr: @cast_expr } = @to_check.kind.Cast;
                    if (@cast_expr.kind.Lit) {
                        let { @spanned } = @cast_expr.kind.Lit;
                        if (@spanned.node.tag === LitKind.Int && @spanned.node.v === 0n) {
                            @cx.emit_span_lint(@first, @expr.span, @diag)
                        }
                    }
                }
                else if (@to_check.kind.Call && !@to_check.kind.Call.args.length) {
                    let { @path } = @to_check.kind.Call;
                    if (@path.kind.Path) {
                        let { @qpath } = @path.kind.Path;
                        let @def_id = @cx.qpath_res(@qpath, @path.hir_id).opt_def_id();
                        if (@def_id != null) {
                            let @diag_item = @cx.tcx.get_diagnostic_name(@def_id);
                            if (@diag_item != null && (@diag_item === sym.@ptr_null || @diag_item === sym.@ptr_null_mut)) @cx.emit_span_lint(@first, @expr.span, @diag)
                        }
                    }
                }
            }
        }
    }
}
`.replace(/#(\d)/g,(_,i)=>groups[Number(i)]).replace("#keys",keys.join(", ")).replace("RULES",arms.join("\n                ")),a);
  const marks=["function "+a.useless_check+"<","function "+a.is_null_ptr+"<","if ("+a.expr+".kind.Call &&","if ("+a.expr+".kind.Call)","let "+a.arg_indices+":","if ("+a.are_zsts_allowed+" &&",
    "else if ("+a.expr+".kind.MethodCall)","if ("+a.to_check+".kind.Cast)","else if ("+a.to_check+".kind.Call"];
  const out=lines.trim().split("\n").flatMap(line=>{
    const text=line.trimStart();
    if(!text.startsWith(marks[0]??"###"))return [line];
    marks.shift();
    return [...(comments.shift()??[]).map(c=>line.slice(0,line.length-text.length)+c),line];
  });
  return [...out,...comments.flat()];
}

function contract(a:Capture,ids:number[]){
  return substitute(`export interface Span {contains(other:Span):boolean}
type Integer = {tag:LitKind.Int;v:bigint} | {tag:Exclude<LitKind,LitKind.Int>;node:unknown};
export interface Expr<T> {
    hir_id:unknown;
    span:Span;
    peel_blocks():Expr<T>;
    kind:{
        Cast:{expr:Expr<T>;ty:{kind:TyKind}}|null;
        Call:{path:Expr<T>;args:readonly Expr<T>[]}|null;
        Path:{qpath:unknown}|null;
        MethodCall:{segment:unknown;expr:Expr<T>;args:readonly Expr<T>[];span:Span}|null;
        Lit:{spanned:{node:Integer}}|null;
        Binary:{op:{node:BinOpKind};left:Expr<T>;right:Expr<T>}|null;
    };
}
interface Ty {
    kind():{tag:MiddleTy.RawPtr;ty:Ty}|{tag:Exclude<MiddleTy,MiddleTy.RawPtr>;node:unknown};
    is_fn():boolean;
    is_ref():boolean;
}
type DefId = Parameters<typeof find_attr<TyCtxt>>[1];
interface TyCtxt {
    opt_item_ident(id:DefId):{}|null;
    get_diagnostic_name(id:DefId):string|null;
    layout_of(input:unknown):{is_ok_and(test:(layout:{is_1zst():boolean})=>boolean):boolean};
}
export type @useless<T> = {tag:#0;fn_name:{}}|{tag:#1|#2;orig_ty:Ty;label:Span};
export const @useless = {
    @FnRet(v:{fn_name:{}}):@useless<unknown>{return {tag:#0,fn_name:v.fn_name};},
    @FnPtr(v:{orig_ty:Ty;label:Span}):@useless<unknown>{return {tag:#1,orig_ty:v.orig_ty,label:v.label};},
    @Ref(v:{orig_ty:Ty;label:Span}):@useless<unknown>{return {tag:#2,orig_ty:v.orig_ty,label:v.label};}
};
export type @invalid = {tag:#3|#4;null_span:Span};
export const @invalid = {
    @Inline(v:{null_span:Span}):@invalid{return {tag:#3,null_span:v.null_span};},
    @Through(v:{null_span:Span}):@invalid{return {tag:#4,null_span:v.null_span};}
};
export interface LateContext<T> {
    tcx:TyCtxt;
    qpath_res(qpath:unknown,id:unknown):{opt_def_id():DefId|null};
    expr_or_init(expr:Expr<T>):Expr<T>;
    typing_env():{as_query_input(ty:Ty):unknown};
    typeck_results():{
        expr_ty(expr:Expr<T>):Ty;
        expr_ty_opt(expr:Expr<T>):Ty|null;
        type_dependent_def_id(id:unknown):DefId|null;
    };
    emit_span_lint(lint:Lint,span:Span,diag:@useless<T>|@invalid):void;
}
export interface LateLintPass {
    name():string;
    get_lints():Lint[];
    check_expr<T>(cx:LateContext<T>,expr:Expr<T>):void;
}`.replace(/#(\d)/g,(_,i)=>String(ids[Number(i)])),a);
}

export function pointerLint(ctx:RecordIndex,compat:string,owner:RecordScope,provider:()=>string,pass:Pass,uses:Use[],row:Row,verify:(fn:string)=>void){
  const s=ctx.scope,a:Capture={name:pass.name},symbols=new Map<string,string>();
  const {arms,comments,pending,groups}=analyze(row,a,id=>{
    const value=s.find(["sym",typeName(id)])?.symbolValue;
    need(value!==undefined,"expected a diagnostic symbol");
    symbols.set(id,value);
  });
  verify("check_expr");
  const names=["LitKind","find_attr","BinOpKind","Expr","ExprKind","TyKind","declare_lint","declare_lint_pass","RawPtr","Span","sym",
    a.invalid,a.useless,a.peel_casts,"LateContext","LateLintPass"];
  const allowed=new Set([...names,"LintContext"]);
  need(uses.every(u=>allowed.delete(u.local))&&!allowed.size&&pass.keys.length===2&&a.first!==a.second&&
    pass.keys.includes(a.first)&&pass.keys.includes(a.second),"pointer lint bindings");
  need(["Some","None","Option","matches"].every(id=>s.prelude(id))&&!s.macro(["matches"]),"pointer lint prelude");
  const levels=new Set<string>();
  const statics=pass.statics.flatMap(({def,docs})=>{
    const level=/new Lint\("[^"]+", Level\.(\w+),/.exec(def)?.[1];
    need(level,"lint level");levels.add(level);
    return [...docs,def.replace("new Lint(","declare_lint(").replace("Level."+level,level),""];
  });
  names.push(...levels,"matches",a.attr,"Some","None","Option");
  const fixed=["path","args","op","left","right","expr","qpath","spanned","fn_name","orig_ty","ty","null_span","v"];
  need(fixed.every(k=>a[k]===k),"named pattern field mismatch");
  distinct([...names,...pass.keys,pass.name,a.useless_check,a.is_null_ptr,...fixed,a.cx,a.e,a.def_id,a.cast_ty,a.had_at_least_one_cast,
    a.diag_item,a.arg,a.diag,a.diag_name,a.arg_indices,a.are_zsts_allowed,a.arg_idx,a.typing_env,a.layout,a.receiver,a.to_check,a.ddiag,a.cast_expr,"kind"]);
  const data=inputs(ctx,a),helper=ctx.link(data.helper.owner),spec=provider(),shared=passBindings(ctx,owner,spec,compat);
  ctx.provide(s,"imports",[
    "import { find_attr } from "+quote(compat)+";",
    "import { Level, type Lint } from "+quote(spec)+";",
    "export { find_attr };",
    "export { matchesTag as matches, Option, Some, None } from "+quote(compat)+";",
    "export { "+a.peel_casts+" } from "+quote(helper)+";",
    "export { declare_lint, declare_lint_pass } from "+quote(shared)+";",
    ...[...levels].map(id=>"export const "+id+" = Level."+id+";"),
    "export const "+a.attr+" = "+data.tag+";",
    "export const sym = {",...[...symbols].sort(([a],[b])=>a<b?-1:a===b?0:1).map(([k,v])=>"    "+k+": "+quote(v)+","),"} as const;",
    variantTags(data.ast,"LitKind"),variantTags(data.ast,"BinOpKind"),variantTags(data.hir,"ExprKind"),
    variantTags(data.hir,"TyKind"),variantTags(data.raw.owner,"TyKind","MiddleTy"),
    "export const RawPtr = MiddleTy.RawPtr;",contract(a,data.ids)
  ].join("\n"));
  return ["import { "+names.join(", ")+" } from "+quote(ctx.relative(s,"imports"))+";","",...statics,...pass.notes,
    ...render(a,pass.keys,arms,comments,groups),...pending,""].join("\n");
}

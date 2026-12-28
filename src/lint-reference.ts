// Late layout checks. A borrowed HIR walker is memoized within one visitor
// invocation. Layout results, recursion limits and field substitutions are
// read from the supplied compiler context in the original evaluation order.
import {definition,distinct} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import {passBindings} from "./lint-block";
import {ignoredTypes} from "./lint-folder";
import {signature,variantTags} from "./lint-handler";
import {diagnostic,pointerInputs} from "./lint-pointer";
import {diagnosticGroups} from "./lint-queries";
import {MethodSyntax} from "./method-syntax";
import {typeName} from "./record-fields";
import type {RecordIndex,RecordScope} from "./record-index";
import {requireShape,type Capture} from "./record-repetitions";
import {need} from "./traversal-model";
import type {Use} from "./use";
import {substitute} from "./visitor-walker";

const quote=(s:string)=>JSON.stringify(s);
type Pass={name:string;key:string;def:string;docs:Row;notes:Row};

function verify(ctx:RecordIndex,a:Capture){
  const s=ctx.scope,{helper,hir,cx}=pointerInputs(ctx,a);
  signature(hir.find(["Span"])?.owner,"pub struct Span(u64);");
  const ast=definition(s,"UnOp","enum","rustc_ast::ast");
  const mut=definition(s,"Mutability","enum","rustc_ast_ir");
  signature(ast,"pub enum UnOp{Deref,Not,Neg,}");
  need(hir.find(["UnOp"])?.owner===ast&&hir.find(["Mutability"])?.owner===mut,"HIR operators");
  definition(s,"ExprKind","enum",hir.id);
  for(const text of ["Unary(UnOp,&'hir Expr<'hir>),","Assign(&'hir Expr<'hir>,&'hir Expr<'hir>,Span),",
    "AssignOp(AssignOp,&'hir Expr<'hir>,&'hir Expr<'hir>),","AddrOf(BorrowKind,Mutability,&'hir Expr<'hir>),",
    "Field(&'hir Expr<'hir>,Ident),","Index(&'hir Expr<'hir>,&'hir Expr<'hir>,Span),"])signature(hir,text);
  definition(s,"LintContext","trait",cx.id);
  signature(cx,"fn emit_span_lint<S:Into<MultiSpan>>(&self,lint:&'static Lint,span:S,decorator:impl for<'a>Diagnostic<'a>,)");
  signature(cx,"impl<'tcx> LayoutOfHelpers<'tcx> for LateContext<'tcx>{type LayoutOfResult=Result<TyAndLayout<'tcx>,LayoutError<'tcx>>;");
  signature(cx.find(["ty","TypeckResults"])?.owner,"pub fn node_type(&self,id:HirId)->Ty<'tcx>");
  const ty=definition(s,"Ty","struct","rustc_middle::ty");
  const sty=definition(s,"ty::TyKind","type",ty.id+"::sty");
  signature(sty,"pub type TyKind<'tcx>=ir::TyKind<TyCtxt<'tcx>>;");
  const types=sty.find(["ir","TyKind"])?.owner;
  need(types?.id==="rustc_type_ir::ty_kind","middle type variants");
  for(const text of ["RawPtr(I::Ty,Mutability),","Ref(Region<I>,I::Ty,Mutability),","Adt(I::AdtDef,I::GenericArgs),",
    "Tuple(I::Tys),","Slice(I::Ty),","Pat(I::Ty,I::Pat),","Array(I::Ty,Const<I>),"])signature(types,text);
  for(const method of ["is_any_ptr","is_unsafe_cell","is_phantom_data","has_concrete_skeleton"])signature(sty,"pub fn "+method+"(self)->bool");
  signature(ty.child("adt"),"pub fn is_enum(self)->bool");
  signature(ty.child("adt"),"pub fn non_enum_variant(self)->&'tcx VariantDef");
  signature(ty,"pub fields:IndexVec<FieldIdx,FieldDef>,");
  signature(ty,"pub fn ty(&self,tcx:TyCtxt<'tcx>,args:GenericArgs<'tcx>)->Unnormalized<'tcx,Ty<'tcx>>");
  signature(sty.find(["ir","Unnormalized"])?.owner,"pub fn skip_norm_wip(self)->T");
  const tcx=cx.find(["TyCtxt"])?.owner;
  signature(tcx,"pub fn recursion_limit(self)->Limit");
  signature(tcx?.find(["Limit"])?.owner,"pub struct Limit(pub usize);");
  const layout=definition(s,"TyAndLayout","type",ty.id+"::layout");
  signature(layout,"fn layout_of(&self,ty:Ty<'tcx>)->Self::LayoutOfResult");
  signature(layout,"pub type TyAndLayout<'tcx>=rustc_abi::TyAndLayout<'tcx,Ty<'tcx>>;");
  const abi=layout.find(["LayoutData"])?.owner,layoutTy=layout.find(["rustc_abi","TyAndLayout"])?.owner;
  signature(layoutTy,"pub struct TyAndLayout<'a,Ty>{pub ty:Ty,pub layout:Layout<'a>,}");
  signature(layoutTy,"pub fn size(self)->Size");
  for(const text of ["pub fn is_zst(&self)->bool","pub fn is_unsized(&self)->bool","pub fn bytes(self)->u64"])signature(abi,text);
  const cast={orig_cast:"Option<Span>"};
  const ids=diagnostic(s,a.diag,{[a.assign]:cast,[a.borrow]:cast,
    [a.bigger]:{...cast,alloc:"Span",from_ty:"Ty<'@lt>",to_ty:"Ty<'@lt>",from_size:"u64",to_size:"u64"}});
  need(["Some","None","Option","matches","unimplemented","FnMut","Debug","PartialEq","Eq","Clone","Copy"].every(n=>s.prelude(n))&&
    !s.macro(["matches"])&&!s.macro(["unimplemented"])&&s.primitive("bool")&&s.primitive("usize"),"standard inputs");
  return {helper,types,ast,mut,hir,ids};
}

// Parse exhaustive ignored-payload groups instead of hard-coding the enum
// list. A previously unhandled variant must not silently fall through.
function terminal(s:RecordScope,types:RecordScope,c:MethodSyntax,notes:Map<string,Row>){
  const seen=new Set(["Adt","Tuple","Array","Pat","Slice"]);
  const {cases,count}=ignoredTypes(s,types,c,seen);
  const arms:Row=[];
  while(c.peek()==="ty"){
    const names=cases();
    arms.push(...names.flatMap(id=>[...notes.get(id)??[],"case "+id+":"]));
    if(c.accept("unimplemented","!","(",")"))arms.push('    throw Error("not implemented");');
    else{
      const flag=c.take();
      need(flag==="false"||flag==="true","constant type arm");
      arms.push("    return "+flag+";");
    }
    c.need(",");
  }
  need(seen.size===count,"missing type variant");
  return arms;
}
function analyze(row:Row,s:RecordScope,a:Capture){
  const comments:Row[]=[],caseNotes=new Map<number,Row>(),plain:Row=[],symbols=new Map<string,string>();
  let pending:Row=[];
  for(const t of row){
    if(t.startsWith("//"))pending.push(t);
    else{
      if(pending.length){caseNotes.set(plain.length,pending);pending=[];}
      plain.push(t);
    }
  }
  const last=plain.findLastIndex((t,i)=>t==="}"&&plain[i+1]==="ty"&&plain[i+2]==="::"&&plain[i-2]==="1");
  for(const [i,notes] of caseNotes)if(i<=last)comments.push(notes);
  const {out,groups}=diagnosticGroups(plain,id=>{
    const value=s.find(["sym",id])?.symbolValue;
    need(value!==undefined,"pointer write symbol");symbols.set(id,value);
  });
  const start=out.findLastIndex((t,i)=>t==="}"&&out[i+1]==="ty"&&out[i+2]==="::"&&out[i-2]==="1");
  need(start>0,"recursive type arms");
  const c=new MethodSyntax(out.slice(start+1));
  const tail:Row=[];
  while(c.peek()!=="}")tail.push(c.take());
  requireShape([...out.slice(0,start+1),...c.rest()],`impl<'@tcx> LateLintPass<'@tcx> for @name {
    fn check_expr(&mut self, @cx: &LateContext<'@tcx>, @expr: &'@tcx Expr<'@tcx>) {
        if let Some((@e, @pat)) = @borrow_or_assign(@cx, @expr) {
            let @init = @cx.expr_or_init(@e);
            let @orig_cast = if @init.span != @e.span { Some(@init.span) } else { None };
            let mut @peel_casts = {
                let mut @peel_casts_cache = None;
                move || *@peel_casts_cache.get_or_insert_with(|| @peel_casts(@cx, @init))
            };
            if matches!(@pat, @pattern::Borrow { @mutbl: Mutability::Mut } | @pattern::Assign)
                && @is_invalid_cast_from_ref_to_mut_ptr(@cx, @init, &mut @peel_casts)
            {
                @cx.emit_span_lint(
                    @key,
                    @expr.span,
                    if @pat == @pattern::Assign {
                        @diag::@assign { @orig_cast }
                    } else {
                        @diag::@borrow { @orig_cast }
                    },
                );
            }
            if let Some((@from_ty_layout, @to_ty_layout, @e_alloc)) =
                @is_cast_to_bigger_memory_layout(@cx, @init, &mut @peel_casts)
            {
                @cx.emit_span_lint(
                    @key,
                    @expr.span,
                    @diag::@bigger {
                        @orig_cast,
                        alloc: @e_alloc.span,
                        from_ty: @from_ty_layout.ty,
                        from_size: @from_ty_layout.layout.size().bytes(),
                        to_ty: @to_ty_layout.ty,
                        to_size: @to_ty_layout.layout.size().bytes(),
                    },
                );
            }
        }
    }
}
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum @pattern {
    Borrow { @mutbl: Mutability },
    Assign,
}
fn @borrow_or_assign<'@tcx>(
    @cx: &LateContext<'@tcx>,
    @e: &'@tcx Expr<'@tcx>,
) -> Option<(&'@tcx Expr<'@tcx>, @pattern)> {
    fn @deref_assign_or_addr_of<'@tcx>(
        @expr: &'@tcx Expr<'@tcx>,
    ) -> Option<(&'@tcx Expr<'@tcx>, @pattern)> {
        let (@inner, @pat) = if let ExprKind::AddrOf(_, @mutbl, @expr) = @expr.kind {
            (@expr, @pattern::Borrow { @mutbl })
        } else if let ExprKind::Assign(@expr, _, _) = @expr.kind {
            (@expr, @pattern::Assign)
        } else if let ExprKind::AssignOp(_, @expr, _) = @expr.kind {
            (@expr, @pattern::Assign)
        } else {
            return None;
        };
        let ExprKind::Unary(UnOp::Deref, @e) = &@inner.kind else {
            return None;
        };
        Some((@e, @pat))
    }
    fn @ptr_write<'@tcx>(
        @cx: &LateContext<'@tcx>,
        @e: &'@tcx Expr<'@tcx>,
    ) -> Option<(&'@tcx Expr<'@tcx>, @pattern)> {
        if let ExprKind::Call(@path, [@arg_ptr, _arg_val]) = @e.kind
            && let ExprKind::Path(ref @qpath) = @path.kind
            && let Some(@def_id) = @cx.qpath_res(@qpath, @path.hir_id).opt_def_id()
            && matches!(
                @cx.tcx.get_diagnostic_name(@def_id),
                Some(#0)
            )
        {
            Some((@arg_ptr, @pattern::Assign))
        } else {
            None
        }
    }
    @deref_assign_or_addr_of(@e).or_else(|| @ptr_write(@cx, @e))
}
fn @is_invalid_cast_from_ref_to_mut_ptr<'@tcx>(
    @cx: &LateContext<'@tcx>,
    @orig_expr: &'@tcx Expr<'@tcx>,
    mut @peel_casts: impl FnMut() -> &'@tcx Expr<'@tcx>,
) -> bool {
    let @end_ty = @cx.typeck_results().node_type(@orig_expr.hir_id);
    if !matches!(@end_ty.kind(), ty::RawPtr(_, Mutability::Mut)) {
        return false;
    }
    let @e = @peel_casts();
    let @start_ty = @cx.typeck_results().node_type(@e.hir_id);
    if let ty::Ref(_, @inner_ty, Mutability::Not) = @start_ty.kind() {
        let @inner_ty_has_interior_mutability =
            @inner_ty.has_concrete_skeleton() && @is_ty_fully_unsafe_celled(@cx, @inner_ty);
        !@inner_ty_has_interior_mutability
    } else {
        false
    }
}
fn @is_cast_to_bigger_memory_layout<'@tcx>(
    @cx: &LateContext<'@tcx>,
    @orig_expr: &'@tcx Expr<'@tcx>,
    mut @peel_casts: impl FnMut() -> &'@tcx Expr<'@tcx>,
) -> Option<(TyAndLayout<'@tcx>, TyAndLayout<'@tcx>, Expr<'@tcx>)> {
    let @end_ty = @cx.typeck_results().node_type(@orig_expr.hir_id);
    let ty::RawPtr(@inner_end_ty, _) = @end_ty.kind() else {
        return None;
    };
    let @e = @peel_casts();
    let @start_ty = @cx.typeck_results().node_type(@e.hir_id);
    let ty::Ref(_, @inner_start_ty, _) = @start_ty.kind() else {
        return None;
    };
    let @e_alloc = @cx.expr_or_init(@e);
    let @e_alloc =
        if let ExprKind::AddrOf(_, _, @inner_expr) = @e_alloc.kind { @inner_expr } else { @e_alloc };
    if let ExprKind::Index(..) | ExprKind::Field(..) | ExprKind::Unary(UnOp::Deref, ..) =
        @e_alloc.kind
    {
        return None;
    }
    let @alloc_ty = @cx.typeck_results().node_type(@e_alloc.hir_id);
    if @alloc_ty.is_any_ptr() {
        return None;
    }
    let @from_layout = @cx.layout_of(@inner_start_ty).ok()?;
    if @from_layout.is_unsized() {
        return None;
    }
    let @alloc_layout = @cx.layout_of(@alloc_ty).ok()?;
    let @to_layout = @cx.layout_of(@inner_end_ty).ok()?;
    if @to_layout.layout.size() > @from_layout.layout.size()
        && @to_layout.layout.size() > @alloc_layout.layout.size()
    {
        Some((@from_layout, @to_layout, *@e_alloc))
    } else {
        None
    }
}
fn @is_ty_fully_unsafe_celled<'@tcx>(@cx: &LateContext<'@tcx>, ty: Ty<'@tcx>) -> bool {
    fn @inner<'@tcx>(@cx: &LateContext<'@tcx>, ty: Ty<'@tcx>, @depth: usize) -> bool {
        if @depth >= @cx.tcx.recursion_limit().0 {
            return false;
        }
        if ty.is_unsafe_cell() || ty.is_phantom_data() {
            return true;
        }
        if let Ok(@layout) = @cx.layout_of(ty) {
            if @layout.is_zst() {
                return true;
            }
        }
        match ty.kind() {
            ty::Adt(@def, @args) => {
                if @def.is_enum() {
                    return false;
                }
                let @variant = @def.non_enum_variant();
                if @variant.fields.is_empty() {
                    return true;
                }
                @variant.fields.iter().all(|@field| {
                    let @field_ty = @field.ty(@cx.tcx, @args).skip_norm_wip();
                    @inner(@cx, @field_ty, @depth + 1)
                })
            }
            ty::Tuple(@fields) => @fields.iter().all(|@field_ty| @inner(@cx, @field_ty, @depth + 1)),
            ty::Array(@elem_ty, _) | ty::Slice(@elem_ty) | ty::Pat(@elem_ty, _) => {
                @inner(@cx, @elem_ty, @depth + 1)
            }

        }
    }
    @inner(@cx, ty, 0)
}`,a);
  const notes=new Map<string,Row>();
  for(const [i,docs] of caseNotes)if(i>last){
    if(plain[i]==="ty"&&plain[i+1]==="::")notes.set("ty."+plain[i+2],docs);
    else pending.push(...docs);
  }
  return {comments,groups,symbols,tail,pending,notes};
}

// Heterogeneous tuples become named records so native AOT can keep each
// field typed. The tuple-of-types arm reads an immutable, dense slice and
// can use every directly. IndexVec field definitions keep iter().all().
function render(a:Capture,groups:Row,comments:Row[],cases:Row){
  const body=substitute(`export class @name extends declare_lint_pass("@name", [@key]) implements LateLintPass {
    check_expr<$@tcx>(@cx: LateContext<$@tcx>, @expr: Expr<$@tcx>) {
        let pair = @borrow_or_assign(@cx, @expr);
        if (pair != null) {
            let {@e, @pat} = pair;
            let @init = @cx.expr_or_init(@e);
            let @orig_cast = ne(@init.span, @e.span) ? Some(@init.span) : None;
            let @peel_casts_cache = MutableOption.None<Expr<$@tcx>>();
            let peel = () => @peel_casts_cache.get_or_insert_with(() => @peel_casts(@cx, @init));
            if ((@pat === @pattern.Assign || @pat.mutbl === Mutability.Mut)
                && @is_invalid_cast_from_ref_to_mut_ptr(@cx, @init, peel)) {
                @cx.emit_span_lint(
                    @key,
                    @expr.span,
                    @pat === @pattern.Assign ? @diag.@assign({@orig_cast})
                    : @diag.@borrow({@orig_cast}),
                );
            }
            let bigger = @is_cast_to_bigger_memory_layout(@cx, @init, peel);
            if (bigger != null) {
                let {@from_ty_layout, @to_ty_layout, @e_alloc} = bigger;
                @cx.emit_span_lint(
                    @key,
                    @expr.span,
                    @diag.@bigger({
                        @orig_cast,
                        alloc: @e_alloc.span,
                        from_ty: @from_ty_layout.ty,
                        from_size: @from_ty_layout.layout.size().bytes(),
                        to_ty: @to_ty_layout.ty,
                        to_size: @to_ty_layout.layout.size().bytes(),
                    }),
                );
            }
        }
    }
}

type @pattern = { @mutbl: Mutability | null };
const @pattern = {
    Borrow(fields: { @mutbl: Mutability }) { return fields; },
    Assign: { @mutbl: null },
};

function @borrow_or_assign<$@tcx>(@cx: LateContext<$@tcx>, @e: Expr<$@tcx>): Option<{@e: Expr<$@tcx>, @pat: @pattern}> {
    function @deref_assign_or_addr_of(@expr: Expr<$@tcx>): Option<{@e: Expr<$@tcx>, @pat: @pattern}> {
        let @inner: Expr<$@tcx>, @pat: @pattern;
        if (@expr.kind.AddrOf) {
            let {@mutbl} = @expr.kind.AddrOf;
            @inner = @expr.kind.AddrOf.expr;
            @pat = @pattern.Borrow({@mutbl});
        } else if (@expr.kind.Assign) {
            @inner = @expr.kind.Assign.expr;
            @pat = @pattern.Assign;
        } else if (@expr.kind.AssignOp) {
            @inner = @expr.kind.AssignOp.expr;
            @pat = @pattern.Assign;
        } else return None;
        if (!@inner.kind.Unary || @inner.kind.Unary.op !== UnOp.Deref) return None;
        let {expr: @e} = @inner.kind.Unary;
        return Some({@e, @pat})
    }
    function @ptr_write(@cx: LateContext<$@tcx>, @e: Expr<$@tcx>): Option<{@e: Expr<$@tcx>, @pat: @pattern}> {
        if (@e.kind.Call && @e.kind.Call.args.length === 2) {
            let {@path, args: [@arg_ptr, _arg_val]} = @e.kind.Call;
            if (@path.kind.Path) {
                let {@qpath} = @path.kind.Path;
                let @def_id = @cx.qpath_res(@qpath, @path.hir_id).opt_def_id();
                if (@def_id != null && matches(@cx.tcx.get_diagnostic_name(@def_id), #0)) {
                    return Some({@e: @arg_ptr, @pat: @pattern.Assign})
                }
            }
        }
        return None
    }
    return @deref_assign_or_addr_of(@e) ?? @ptr_write(@cx, @e)
}
function @is_invalid_cast_from_ref_to_mut_ptr<$@tcx>(
    @cx: LateContext<$@tcx>,
    @orig_expr: Expr<$@tcx>,
    @peel_casts: () => Expr<$@tcx>,
): boolean {
    let @end_ty = @cx.typeck_results().node_type(@orig_expr.hir_id);
    let end = @end_ty.kind();
    if (end.tag !== ty.RawPtr || end.mutbl !== Mutability.Mut) {
        return false;
    }
    let @e = @peel_casts();
    let @start_ty = @cx.typeck_results().node_type(@e.hir_id);
    let start = @start_ty.kind();
    if (start.tag === ty.Ref && start.mutbl === Mutability.Not) {
        let {ty: @inner_ty} = start;
        let @inner_ty_has_interior_mutability =
            @inner_ty.has_concrete_skeleton() && @is_ty_fully_unsafe_celled(@cx, @inner_ty);
        return !@inner_ty_has_interior_mutability
    } else return false
}
function @is_cast_to_bigger_memory_layout<$@tcx>(
    @cx: LateContext<$@tcx>,
    @orig_expr: Expr<$@tcx>,
    @peel_casts: () => Expr<$@tcx>,
): Option<{@from_ty_layout: TyAndLayout<$@tcx>, @to_ty_layout: TyAndLayout<$@tcx>, @e_alloc: Expr<$@tcx>}> {
    let @end_ty = @cx.typeck_results().node_type(@orig_expr.hir_id);
    let end = @end_ty.kind();
    if (end.tag !== ty.RawPtr) return None;
    let {ty: @inner_end_ty} = end;
    let @e = @peel_casts();
    let @start_ty = @cx.typeck_results().node_type(@e.hir_id);
    let start = @start_ty.kind();
    if (start.tag !== ty.Ref) return None;
    let {ty: @inner_start_ty} = start;
    let @e_alloc = @cx.expr_or_init(@e);
    if (@e_alloc.kind.AddrOf) @e_alloc = @e_alloc.kind.AddrOf.expr;
    if (@e_alloc.kind.Index || @e_alloc.kind.Field || @e_alloc.kind.Unary?.op === UnOp.Deref) {
        return None;
    }
    let @alloc_ty = @cx.typeck_results().node_type(@e_alloc.hir_id);
    if (@alloc_ty.is_any_ptr()) {
        return None;
    }
    let @from_layout = @cx.layout_of(@inner_start_ty).ok();
    if (@from_layout == null || @from_layout.is_unsized()) {
        return None;
    }
    let @alloc_layout = @cx.layout_of(@alloc_ty).ok();
    if (@alloc_layout == null) return None;
    let @to_layout = @cx.layout_of(@inner_end_ty).ok();
    if (@to_layout == null) return None;
    if (@to_layout.layout.size().bytes() > @from_layout.layout.size().bytes()
        && @to_layout.layout.size().bytes() > @alloc_layout.layout.size().bytes()) {
        return Some({@from_ty_layout: @from_layout, @to_ty_layout: @to_layout, @e_alloc})
    } else return None
}
function @is_ty_fully_unsafe_celled<$@tcx>(@cx: LateContext<$@tcx>, t: Ty<$@tcx>): boolean {
    function @inner(@cx: LateContext<$@tcx>, t: Ty<$@tcx>, @depth: number): boolean {
        if (@depth>=@cx.tcx.recursion_limit()[0]) {
            return false;
        }
        if (t.is_unsafe_cell() || t.is_phantom_data()) {
            return true;
        }
        let @layout = @cx.layout_of(t).ok();
        if (@layout != null) {
            if (@layout.is_zst()) {
                return true;
            }
        }
        let kind = t.kind();
        switch (kind.tag) {
            case ty.Adt: {
                let {@def, @args} = kind;
                if (@def.is_enum()) {
                    return false;
                }
                let @variant = @def.non_enum_variant();
                if (Vec.as_slice(@variant.fields).len() === 0) {
                    return true;
                }
                return Vec.as_slice(@variant.fields).iter().all(@field => {
                    let @field_ty = @field.ty(@cx.tcx, @args).skip_norm_wip();
                    return @inner(@cx, @field_ty, @depth+1)
                })
            }
            case ty.Tuple: return kind.fields.every(@field_ty => @inner(@cx, @field_ty, @depth+1))
            case ty.Array: case ty.Slice: case ty.Pat: {
                let {@elem_ty} = kind;
                return @inner(@cx, @elem_ty, @depth+1)
            }
            TAIL
        }
    }
    return @inner(@cx, t, 0)
}`.replace("#0",groups[0]),a);
  const markers=["let "+a.peel_casts_cache+" =","if ("+a.expr+".kind.AddrOf","} else if ("+a.expr+".kind.Assign)",
    "} else if ("+a.expr+".kind.AssignOp)","if (!"+a.inner+".kind.Unary","if (end.tag !== ty.RawPtr ||",
    "let "+a.inner_ty_has_interior_mutability+" =","let "+a.e_alloc+" =","if ("+a.e_alloc+".kind.Index",
    "if ("+a.alloc_ty+".is_any_ptr","if ("+a.from_layout+" == null","function "+a.is_ty_fully_unsafe_celled,
    "if ("+a.depth+">=","if (t.is_unsafe_cell","let "+a.layout+" =","let kind =","if ("+a.def+".is_enum",
    "if (Vec.as_slice("+a.variant+".fields)"];
  const lines=body.split("\n").flatMap(line=>{
    const text=line.trimStart(),pad=line.slice(0,line.length-text.length);
    if(text==="TAIL")return cases.map(t=>pad+t);
    if(!text.startsWith(markers[0]??"###"))return [line];
    markers.shift();
    return [...(comments.shift()??[]).map(t=>pad+t),line];
  });
  return [...lines,...comments.flat()];
}

function contracts(a:Capture,ids:number[]){
  return substitute(`type Span=bigint;
type Field<T>={ty(tcx:TyCtxt,args:unknown):{skip_norm_wip():Ty<T>}};
type Adt<T>={is_enum():boolean;non_enum_variant():{fields:Field<T>[]}};
type Kind<T>=
    | {tag:ty.Adt;def:Adt<T>;args:unknown}
    | {tag:ty.Ref|ty.RawPtr;ty:Ty<T>;mutbl:Mutability}
    | {tag:ty.Tuple;fields:Ty<T>[]}
    | {tag:ty.Array|ty.Slice|ty.Pat;elem_ty:Ty<T>}
    | {tag:Exclude<ty,ty.Adt|ty.Ref|ty.RawPtr|ty.Tuple|ty.Array|ty.Slice|ty.Pat>;node:unknown};
export interface Ty<T> {
    kind():Kind<T>;
    is_any_ptr():boolean;
    has_concrete_skeleton():boolean;
    is_unsafe_cell():boolean;
    is_phantom_data():boolean;
}
export interface TyAndLayout<T>{
    ty:Ty<T>;
    layout:{size():{bytes():bigint}};
    is_unsized():boolean;
    is_zst():boolean;
}
export interface Expr<T> {
    hir_id:unknown;
    span:Span;
    peel_blocks():Expr<T>;
    kind:{
        Cast:{expr:Expr<T>;ty:unknown}|null;
        Call:{path:Expr<T>;args:readonly Expr<T>[]}|null;
        Path:{qpath:unknown}|null;
        MethodCall:{segment:unknown;expr:Expr<T>;args:readonly Expr<T>[];span:Span}|null;
        Unary:{op:UnOp;expr:Expr<T>}|null;
        AddrOf:{mutbl:Mutability;expr:Expr<T>}|null;
        Assign:{expr:Expr<T>}|null;
        AssignOp:{expr:Expr<T>}|null;
        Index:{}|null;
        Field:{}|null;
    };
}
type Origin={orig_cast:Span|null};
type Bigger<T>=Origin & {alloc:Span;from_ty:Ty<T>;from_size:bigint;to_ty:Ty<T>;to_size:bigint};
export type @diag<T> = ({tag:#0|#1}&Origin)|({tag:#2}&Bigger<T>);
class Diagnostic<K extends number,S,T,N> {
    constructor(readonly tag:K,readonly orig_cast:Span|null,readonly alloc:S,
        readonly from_ty:T,readonly from_size:N,readonly to_ty:T,readonly to_size:N){}
}
export const @diag = {
    @assign(v:Origin):@diag<unknown>{return new Diagnostic(#0,v.orig_cast,null,null,null,null,null);},
    @borrow(v:Origin):@diag<unknown>{return new Diagnostic(#1,v.orig_cast,null,null,null,null,null);},
    @bigger<T>(v:Bigger<T>):@diag<T>{return new Diagnostic(#2,v.orig_cast,v.alloc,v.from_ty,v.from_size,v.to_ty,v.to_size);}
};
interface TyCtxt {
    get_diagnostic_name(id:{}):string|null;
    recursion_limit():readonly [number];
}
export interface LateContext<T> {
    tcx:TyCtxt;
    qpath_res(qpath:unknown,id:unknown):{opt_def_id():{}|null};
    expr_or_init(expr:Expr<T>):Expr<T>;
    layout_of(t:Ty<T>):{ok():TyAndLayout<T>|null};
    typeck_results():{
        node_type(id:unknown):Ty<T>;
        type_dependent_def_id(id:unknown):{}|null;
    };
    emit_span_lint(lint:Lint,span:Span,diag:@diag<T>):void;
}
export interface LateLintPass {
    name():string;
    get_lints():Lint[];
    check_expr<T>(cx:LateContext<T>,expr:Expr<T>):void;
}`.replace(/#(\d)/g,(_,i)=>String(ids[Number(i)])),a);
}

export function referenceLint(ctx:RecordIndex,compat:string,owner:RecordScope,provider:()=>string,pass:Pass,uses:Use[],row:Row,method:(fn:string)=>void){
  const s=ctx.scope,a:Capture={name:pass.name,key:pass.key};
  const {groups,symbols,tail,comments,pending,notes}=analyze(row,s,a);
  method("check_expr");
  const names=["Mutability","Expr","ExprKind","UnOp","declare_lint","declare_lint_pass","TyAndLayout","ty","Ty","sym",
    a.diag,a.peel_casts,"LateContext","LateLintPass"];
  const allowed=new Set([...names,"LintContext","_"]);
  need(uses.every(u=>allowed.delete(u.local)&&(u.local!=="_"||s.find(u.path)?.name==="LayoutOf"&&s.find(u.path)?.owner===s.find(["TyAndLayout"])?.owner))
    &&!allowed.size,"layout pass bindings");
  const level=/new Lint\("[^"]+", Level\.(\w+),/.exec(pass.def)?.[1];
  need(level,"lint level");
  names.push(level,"Some","None","Option","MutableOption","matches","ne","Vec");
  const fixed=["orig_cast","mutbl","path","qpath","def","args","elem_ty"];
  need(fixed.every(k=>a[k]===k),"named pattern field mismatch");
  distinct([...names,a.name,a.key,a.pattern,a.cx,a.expr,a.e,a.pat,a.borrow_or_assign,a.init,a.orig_cast,a.peel_casts_cache,
    a.is_invalid_cast_from_ref_to_mut_ptr,a.from_ty_layout,a.to_ty_layout,a.e_alloc,a.is_cast_to_bigger_memory_layout,
    a.deref_assign_or_addr_of,a.ptr_write,a.mutbl,a.inner,a.path,a.arg_ptr,a.qpath,a.def_id,a.orig_expr,a.end_ty,a.start_ty,a.inner_ty,
    a.inner_ty_has_interior_mutability,a.is_ty_fully_unsafe_celled,a.inner_end_ty,a.inner_start_ty,a.inner_expr,a.alloc_ty,
    a.from_layout,a.alloc_layout,a.to_layout,a.depth,a.layout,a.def,a.args,a.variant,a.field,a.field_ty,a.fields,a.elem_ty,
    "kind","start","end","pair","bigger","peel","t","Error","_arg_val"]);
  const data=verify(ctx,a),c=new MethodSyntax(tail),arms=terminal(s,data.types,c,notes);c.done();
  const helper=ctx.link(data.helper.owner),spec=provider(),shared=passBindings(ctx,owner,spec,compat);
  ctx.provide(s,"imports",[
    "import { Level, type Lint } from "+quote(spec)+";",
    "export { matchesTag as matches, Option, Some, None, MutableOption, record_ne as ne, Vec } from "+quote(compat)+";",
    "export { "+a.peel_casts+" } from "+quote(helper)+";",
    "export { declare_lint, declare_lint_pass } from "+quote(shared)+";",
    "export const "+level+" = Level."+level+";",
    "export const sym = {",...[...symbols].map(([k,v])=>"    "+k+": "+quote(v)+","),"} as const;",
    variantTags(data.ast,"UnOp"),variantTags(data.hir,"ExprKind"),variantTags(data.mut,"Mutability"),
    variantTags(data.types,"TyKind","ty"),contracts(a,data.ids)
  ].join("\n"));
  return ["import { "+names.join(", ")+" } from "+quote(ctx.relative(s,"imports"))+";","",...pass.docs,
    pass.def.replace("new Lint(","declare_lint(").replace("Level."+level,level),"",...pass.notes,
    ...render(a,groups,comments,arms),...pending,""].join("\n");
}

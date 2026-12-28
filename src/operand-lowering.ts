// Recognize paired lowering methods. The calls take the same borrowed
// scope tuple but recur on different entry points; both can coexist.
import {read} from "./choice-head";
import type {Row} from "./item-syntax";
import {operandInputs} from "./operand-inputs";
import {typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";
import {visitorSource} from "./visitor-source";

function parse(row:Row){
  const a=read(row,`
impl<'a, '@tcx> Builder<'a, '@tcx> {
    pub(crate) fn @local_temp_lifetime(&self) -> TempLifetime {
        let @local_scope = self.local_scope();
        TempLifetime { temp_lifetime: Some(@local_scope), backwards_incompatible: None }
    }
    pub(crate) fn @as_local_operand(
        &mut self,
        @block: BasicBlock,
        @expr_id: ExprId,
    ) -> BlockAnd<Operand<'@tcx>> {
        self.@as_operand(
            @block,
            self.@local_temp_lifetime(),
            @expr_id,
            LocalInfo::Boring,
            NeedsTemporary::Maybe,
        )
    }
    pub(crate) fn @as_local_call_operand(
        &mut self,
        @block: BasicBlock,
        @expr: ExprId,
    ) -> BlockAnd<Operand<'@tcx>> {
        self.@as_call_operand(@block, self.@local_temp_lifetime(), @expr)
    }
    #[instrument(level = "debug", skip(self, @scope))]
    pub(crate) fn @as_operand(
        &mut self,
        mut @block: BasicBlock,
        @scope: TempLifetime,
        @expr_id: ExprId,
        @local_info: LocalInfo<'@tcx>,
        @needs_temporary: NeedsTemporary,
    ) -> BlockAnd<Operand<'@tcx>> {
        let this = self;
        let @expr = &this.thir[@expr_id];
        if let ExprKind::Scope { region_scope, hir_id, value } = @expr.kind {
            let @source_info = this.source_info(@expr.span);
            let region_scope = (region_scope, @source_info);
            return this.in_scope(region_scope, LintLevel::Explicit(hir_id), |this| {
                this.push_coverage_point_for_expr(@block, @source_info, hir_id);
                this.@as_operand(@block, @scope, value, @local_info, @needs_temporary)
            });
        }
        let @category = Category::of(&@expr.kind).unwrap();
        debug!(?@category, ?@expr.kind);
        match @category {
            Category::Constant
                if matches!(@needs_temporary, NeedsTemporary::No)
                    || !@expr.ty.needs_drop(this.tcx, this.typing_env()) =>
            {
                let @constant = this.as_constant(@expr);
                @block.and(Operand::Constant(Box::new(@constant)))
            }
            Category::Constant | Category::Place | Category::Rvalue(..) => {
                let @operand = unpack!(@block = this.as_temp(@block, @scope, @expr_id, Mutability::Mut));
                if !matches!(@local_info, LocalInfo::Boring) {
                    let @decl_info =
                        this.local_decls[@operand].local_info.as_mut().unwrap_crate_local();
                    if let LocalInfo::Boring | LocalInfo::BlockTailTemp(_) = **@decl_info {
                        **@decl_info = @local_info;
                    }
                }
                @block.and(Operand::Move(Place::from(@operand)))
            }
        }
    }
    pub(crate) fn @as_call_operand(
        &mut self,
        mut @block: BasicBlock,
        @scope: TempLifetime,
        @expr_id: ExprId,
    ) -> BlockAnd<Operand<'@tcx>> {
        let this = self;
        let @expr = &this.thir[@expr_id];
        debug!(@@fmt, @block, @expr);
        if let ExprKind::Scope { region_scope, hir_id, value } = @expr.kind {
            let @source_info = this.source_info(@expr.span);
            let region_scope = (region_scope, @source_info);
            return this.in_scope(region_scope, LintLevel::Explicit(hir_id), |this| {
                this.push_coverage_point_for_expr(@block, @source_info, hir_id);
                this.@as_call_operand(@block, @scope, value)
            });
        }
        let @tcx = this.tcx;
        if @tcx.features().unsized_fn_params() {
            let @ty = @expr.ty;
            if !@ty.is_sized(@tcx, this.typing_env()) {
                assert!(!@tcx.type_is_copy_modulo_regions(this.typing_env(), @ty));
                if let ExprKind::Deref { arg } = @expr.kind {
                    let @operand = unpack!(@block = this.as_temp(@block, @scope, arg, Mutability::Mut));
                    let @place = Place {
                        local: @operand,
                        projection: @tcx.mk_place_elems(&[PlaceElem::Deref]),
                    };
                    return @block.and(Operand::Move(@place));
                }
            }
        }
        this.@as_operand(@block, @scope, @expr_id, LocalInfo::Boring, NeedsTemporary::Maybe)
    }
}
`);
  const names=new Set("arg value region_scope hir_id temp self exit constructor prototype instrument debug FnOnce Category Place Box Some None".split(" "));
  for(const [id,[k]] of Object.entries(a)){
    if(id==="fmt")continue;
    const name=typeName(k);
    need(!names.has(name),"ambiguous operand binding");
    names.add(name);
  }
  need(/^"[^"\\]*\{:\?\}[^"\\]*\{:\?\}[^"\\]*"$/.test(a.fmt[0]),"expected two debug fields");
  return {a};
}

export function operandLowering(tokens:Row,get:()=>RecordIndex){
  if(!["NeedsTemporary","BlockAndExtension","TempLifetime","unsized_fn_params","mk_place_elems","Category"]
    .every(n=>tokens.includes(n)))return;
  const {d,a,notes,emit}=visitorSource(tokens,parse);
  const {api,category}=operandInputs(get(),d,a);
  return `${notes(0,"use")}import { debug, instrument } from "@rc2ts/host";
import { BlockAnd, FnOnce } from "@rc2ts/mir";
import { TempLifetime, BasicBlock, LocalInfo, Operand, Place, PlaceElem, Mutability, ExprId, ExprKind, assert, Some, None, Box, unwrapOption } from "${api}";
import { Category } from "${category}";
import { LintLevel, BuilderState, NeedsTemporary } from "${api}";

`+emit`export abstract class Builder<@tcx> extends BuilderState<@tcx> {
${notes(4,"fn","local_temp_lifetime")}    public @local_temp_lifetime(): TempLifetime {
        let @local_scope = this.local_scope();
        return { temp_lifetime: Some(@local_scope), backwards_incompatible: None };
    }

${notes(4,"fn","as_local_operand")}    public @as_local_operand(
        @block: BasicBlock,
        @expr_id: ExprId,
    ): BlockAnd<Operand<@tcx>> {
        return this.@as_operand(
            @block,
            this.@local_temp_lifetime(),
            @expr_id,
            LocalInfo.Boring,
            NeedsTemporary.Maybe,
        );
    }

${notes(4,"fn","as_local_call_operand")}    public @as_local_call_operand(
        @block: BasicBlock,
        @expr: ExprId,
    ): BlockAnd<Operand<@tcx>> {
        return this.@as_call_operand(@block, this.@local_temp_lifetime(), @expr);
    }

${notes(4,"fn","as_operand")}    public @as_operand(
        @block: BasicBlock,
        @scope: TempLifetime,
        @expr_id: ExprId,
        @local_info: LocalInfo<@tcx>,
        @needs_temporary: NeedsTemporary,
    ): BlockAnd<Operand<@tcx>> {
        const exit = instrument("@as_operand", { @block, @expr_id, @local_info, @needs_temporary });
        try {
${notes(12,"let","expr")}            let @expr = this.thir.at(@expr_id);
            if (@expr.kind.tag === ExprKind.Scope) {
                let { region_scope, hir_id, value } = @expr.kind;
                let @source_info = this.source_info(@expr.span);
                return this.in_scope([region_scope, @source_info], LintLevel.Explicit(hir_id), FnOnce({method: self => {
                    self.push_coverage_point_for_expr(@block, @source_info, hir_id);
                    return self.@as_operand(@block, @scope, value, @local_info, @needs_temporary);
                }}));
            }
            let @category = unwrapOption(Category.of(@expr.kind));
            debug("?@category, ?@expr.kind")?.([@category, @expr.kind]);
            if (@category.tag === Category.Constant.tag &&
                (@needs_temporary === NeedsTemporary.No || !@expr.ty.needs_drop(this.tcx, this.typing_env()))) {
                let @constant = this.as_constant(@expr);
                return BlockAnd.and(@block, Operand.Constant(Box.new(@constant)));
            }
            let temp = this.as_temp(@block, @scope, @expr_id, Mutability.Mut);
            @block = temp.block;
            let @operand = temp.value;
${notes(12,"if","!","matches")}            if (@local_info.tag !== LocalInfo.Boring.tag) {
                let @decl_info = this.local_decls.at(@operand).local_info.as_mut().unwrap_crate_local();
                if (@decl_info.value.tag === LocalInfo.Boring.tag || @decl_info.value.tag === LocalInfo.BlockTailTemp) {
                    @decl_info.value = @local_info;
                }
            }
            return BlockAnd.and(@block, Operand.Move(Place.from(@operand)));
        } finally { exit(); }
    }

${notes(4,"fn","as_call_operand")}    public @as_call_operand(
        @block: BasicBlock,
        @scope: TempLifetime,
        @expr_id: ExprId,
    ): BlockAnd<Operand<@tcx>> {
${notes(8,"let","expr")}        let @expr = this.thir.at(@expr_id);
        debug(${a.fmt[0]})?.([@block, @expr]);
        if (@expr.kind.tag === ExprKind.Scope) {
            let { region_scope, hir_id, value } = @expr.kind;
            let @source_info = this.source_info(@expr.span);
            return this.in_scope([region_scope, @source_info], LintLevel.Explicit(hir_id), FnOnce({direct: self => {
                self.push_coverage_point_for_expr(@block, @source_info, hir_id);
                return self.@as_call_operand(@block, @scope, value);
            }}));
        }
        let @tcx = this.tcx;
        if (@tcx.features().unsized_fn_params()) {
            let @ty = @expr.ty;
            if (!@ty.is_sized(@tcx, this.typing_env())) {
${notes(16,"assert","!")}                assert(!@tcx.type_is_copy_modulo_regions(this.typing_env(), @ty));
${notes(16,"if","let","ExprKind","::","Deref")}                if (@expr.kind.tag === ExprKind.Deref) {
                    let { arg } = @expr.kind;
${notes(20,"let","operand")}                    let temp = this.as_temp(@block, @scope, arg, Mutability.Mut);
                    @block = temp.block;
                    let @operand = temp.value;
${notes(20,"let","place")}                    let @place = new Place(
                        @operand,
                        @tcx.mk_place_elems([PlaceElem.Deref]),
                    );
                    return BlockAnd.and(@block, Operand.Move(@place));
                }
            }
        }
        return this.@as_operand(@block, @scope, @expr_id, LocalInfo.Boring, NeedsTemporary.Maybe);
    }
}
${notes(0)}`;
}

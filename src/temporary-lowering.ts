import {read} from "./choice-head";
import type {Row} from "./item-syntax";
import {temporaryInputs} from "./temporary-inputs";
import {typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";
import {visitorSource} from "./visitor-source";

function parse(row:Row){
  const a=read(row,`
impl<'a, '@tcx> Builder<'a, '@tcx> {
    #[instrument(skip(self), level = "debug")]
    pub(crate) fn as_temp(
        &mut self,
        mut block: BasicBlock,
        @temp_lifetime: TempLifetime,
        @expr_id: ExprId,
        @mutability: Mutability,
    ) -> BlockAnd<Local> {
        let this = self;
        let @expr = &this.thir[@expr_id];
        let @expr_span = @expr.span;
        let @source_info = this.source_info(@expr_span);
        if let ExprKind::Scope { region_scope, hir_id, value } = @expr.kind {
            return this.in_scope(
                (region_scope, @source_info),
                LintLevel::Explicit(hir_id),
                |this| {
                    this.push_coverage_point_for_expr(block, @source_info, hir_id);
                    this.as_temp(block, @temp_lifetime, value, @mutability)
                },
            );
        }
        let @expr_ty = @expr.ty;
        let @deduplicate_temps = this.fixed_temps_scope.is_some()
            && this.fixed_temps_scope == @temp_lifetime.temp_lifetime;
        let @temp = if @deduplicate_temps && let Some(@temp_index) = this.fixed_temps.get(&@expr_id) {
            *@temp_index
        } else {
            let mut @local_decl = LocalDecl::new(@expr_ty, @expr_span);
            if @mutability.is_not() {
                @local_decl = @local_decl.immutable();
            }
            debug!(@@fmt, @local_decl, this.block_context);
            let @local_info = match @expr.kind {
                ExprKind::StaticRef { def_id, .. } => {
                    assert!(!this.tcx.is_thread_local_static(def_id));
                    LocalInfo::StaticRef { def_id, is_thread_local: false }
                }
                ExprKind::ThreadLocalRef(def_id) => {
                    assert!(this.tcx.is_thread_local_static(def_id));
                    LocalInfo::StaticRef { def_id, is_thread_local: true }
                }
                ExprKind::NamedConst { def_id, .. } | ExprKind::ConstParam { def_id, .. } => {
                    LocalInfo::ConstRef { def_id }
                }
                _ if let Some(@tail_info) = this.block_context.currently_in_block_tail() => {
                    LocalInfo::BlockTailTemp(@tail_info)
                }
                _ if let Some(Scope { data: ScopeData::IfThenRescope, local_id }) =
                    @temp_lifetime.temp_lifetime =>
                {
                    LocalInfo::IfThenRescopeTemp {
                        if_then: HirId { owner: this.hir_id.owner, local_id },
                    }
                }
                _ => LocalInfo::Boring,
            };
            **@local_decl.local_info.as_mut().unwrap_crate_local() = @local_info;
            this.local_decls.push(@local_decl)
        };
        debug!(?@temp);
        if @deduplicate_temps {
            this.fixed_temps.insert(@expr_id, @temp);
        }
        let @temp_place = Place::from(@temp);
        match @expr.kind {
            ExprKind::Break { .. } | ExprKind::Continue { .. } | ExprKind::Return { .. } => (),
            ExprKind::Block { block }
                if let Block { expr: None, targeted_by_break: false, .. } = this.thir[block]
                    && @expr_ty.is_never() => {}
            _ => {
                this.cfg.push(block, Statement::new(@source_info, StatementKind::StorageLive(@temp)));
                if let Some(@temp_lifetime) = @temp_lifetime.temp_lifetime {
                    this.schedule_drop_storage(@expr_span, @temp_lifetime, @temp);
                }
            }
        }
        block = this.expr_into_dest(@temp_place, block, @expr_id).into_block();
        if let Some(@temp_lifetime) = @temp_lifetime.temp_lifetime {
            this.schedule_drop_value(@expr_span, @temp_lifetime, @temp);
        }
        if let Some(@backwards_incompatible) = @temp_lifetime.backwards_incompatible {
            this.schedule_backwards_incompatible_drop(@expr_span, @backwards_incompatible, @temp);
        }
        block.and(@temp)
    }
}
`);
  const names=new Set("block value region_scope hir_id def_id local_id scope data self exit constructor prototype instrument debug FnOnce Block LocalInfo Place HirId Statement StatementKind".split(" "));
  for(const [id,[k]] of Object.entries(a)){
    if(id==="fmt")continue;
    const name=typeName(k);
    need(!names.has(name),"ambiguous temporary binding");
    names.add(name);
  }
  need(/^"[^"\\]*\{:\?\}[^"\\]*\{:\?\}[^"\\]*"$/.test(a.fmt[0]),"expected two debug fields");
  return {a};
}

export function temporaryLowering(tokens:Row,get:()=>RecordIndex){
  if(!["BlockAndExtension","TempLifetime","fixed_temps_scope","schedule_drop_storage","expr_into_dest"]
    .every(n=>tokens.includes(n)))return;
  const {d,a,notes,emit}=visitorSource(tokens,parse);
  const api=temporaryInputs(get(),d,a);
  return `${notes(0,"use")}import { HirId, Scope, ScopeData, TempLifetime } from "${api}";
import { LocalDecl, LocalInfo, Local, Place, Mutability, MutabilityImpl, BasicBlock, Statement, StatementKind, assert } from "${api}";
import { ExprId, ExprKind, Block, BuilderState, LintLevel } from "${api}";
import { debug, instrument } from "@rc2ts/host";
import { BlockAnd, FnOnce } from "@rc2ts/mir";

`+emit`export abstract class Builder<@tcx> extends BuilderState<@tcx> {
${notes(4,"fn","as_temp")}    public as_temp(
        block: BasicBlock,
        @temp_lifetime: TempLifetime,
        @expr_id: ExprId,
        @mutability: Mutability,
    ): BlockAnd<Local> {
        const exit = instrument("as_temp", {block,@temp_lifetime,@expr_id,@mutability});
        try {
${notes(12,"let","expr")}            let @expr = this.thir.at(@expr_id);
            let @expr_span = @expr.span;
            let @source_info = this.source_info(@expr_span);
            if (@expr.kind.tag === ExprKind.Scope) {
                let {region_scope, hir_id, value} = @expr.kind;
                return this.in_scope(
                    [region_scope, @source_info],
                    LintLevel.Explicit(hir_id),
                    FnOnce({temporary:self => {
                        self.push_coverage_point_for_expr(block, @source_info, hir_id);
                        return self.as_temp(block, @temp_lifetime, value, @mutability);
                    }}),
                );
            }
            let @expr_ty = @expr.ty;
            let @deduplicate_temps = this.fixed_temps_scope !== null
                && Scope.eq(this.fixed_temps_scope, @temp_lifetime.temp_lifetime);
            let @temp_index = @deduplicate_temps ? this.fixed_temps.get(@expr_id) : undefined;
            let @temp;
            if(@temp_index !== undefined){
                @temp = @temp_index;
            } else {
                let @local_decl = LocalDecl.new(@expr_ty, @expr_span);
                if (MutabilityImpl.is_not(@mutability)) {
                    @local_decl = @local_decl.immutable();
                }
                debug(${a.fmt[0]})?.([@local_decl, this.block_context]);
                let @local_info;
                if(@expr.kind.tag === ExprKind.StaticRef) {
                    let {def_id} = @expr.kind;
                    assert(!this.tcx.is_thread_local_static(def_id));
                    @local_info = LocalInfo.StaticRef({ def_id, is_thread_local: false });
                } else if(@expr.kind.tag === ExprKind.ThreadLocalRef) {
                    let def_id = @expr.kind.data;
                    assert(this.tcx.is_thread_local_static(def_id));
                    @local_info = LocalInfo.StaticRef({ def_id, is_thread_local: true });
                } else if(@expr.kind.tag === ExprKind.NamedConst || @expr.kind.tag === ExprKind.ConstParam) {
                    let {def_id} = @expr.kind;
                    @local_info = LocalInfo.ConstRef({ def_id });
                } else {
${notes(20,"if","let","Some","(","tail_info")}                    let @tail_info = this.block_context.currently_in_block_tail();
                    if(@tail_info !== null) {
                        @local_info = LocalInfo.BlockTailTemp(@tail_info);
                    } else if(@temp_lifetime.temp_lifetime?.data.tag === ScopeData.IfThenRescope) {
                        let {local_id} = @temp_lifetime.temp_lifetime;
                        @local_info = LocalInfo.IfThenRescopeTemp({
                            if_then: HirId({ owner: this.hir_id.owner, local_id }),
                        });
                    } else @local_info = LocalInfo.Boring;
                }
                @local_decl.local_info.as_mut().unwrap_crate_local().value = @local_info;
                @temp = this.local_decls.push(@local_decl);
            }
            debug("?@temp")?.([@temp]);
            if (@deduplicate_temps) {
                this.fixed_temps.set(@expr_id, @temp);
            }
            let @temp_place = Place.from(@temp);

            switch (@expr.kind.tag) {
${notes(16,"ExprKind","::","Break")}                case ExprKind.Break: case ExprKind.Continue: case ExprKind.Return: break;
                case ExprKind.Block: {
                    let { block } = @expr.kind;
                    let data: Block = this.thir.block(block);
                    if(data.expr === null && !data.targeted_by_break && @expr_ty.is_never()) break;
                }
                default: {
                    this.cfg.push(block, Statement.new(@source_info, StatementKind.StorageLive(@temp)));
${notes(20,"if","let","Some","(","temp_lifetime")}                    let scope = @temp_lifetime.temp_lifetime;
                    if(scope !== null) {
                        this.schedule_drop_storage(@expr_span, scope, @temp);
                    }
                }
            }
            block = this.expr_into_dest(@temp_place, block, @expr_id).block;
            let scope = @temp_lifetime.temp_lifetime;
            if(scope !== null) {
                this.schedule_drop_value(@expr_span, scope, @temp);
            }
            let @backwards_incompatible = @temp_lifetime.backwards_incompatible;
            if(@backwards_incompatible !== null) {
                this.schedule_backwards_incompatible_drop(@expr_span, @backwards_incompatible, @temp);
            }
            return BlockAnd.and(block, @temp);
        } finally {exit();}
    }
}
${notes(0)}`;
}

// The scopes surrounding let-else are nested in evaluation order. Capture
// the complete match including omitted fields; unknown arms must fail closed.
import {read} from "./choice-head";
import type {Row} from "./item-syntax";
import {blockInputs} from "./block-inputs";
import {typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";
import {visitorSource} from "./visitor-source";

function parse(row:Row){
  const a=read(row,`
impl<'a, '@tcx> Builder<'a, '@tcx> {
    pub(crate) fn @lower(
        &mut self,
        destination: Place<'@tcx>,
        block: BasicBlock,
        ast_block: BlockId,
        source_info: SourceInfo,
    ) -> BlockAnd<()> {
        let Block { region_scope, span, ref stmts, expr, targeted_by_break, safety_mode: _ } =
            self.thir[ast_block];
        self.in_scope((region_scope, source_info), LintLevel::Inherited, move |this| {
            if targeted_by_break {
                this.in_breakable_scope(None, destination, span, |this| {
                    Some(this.@ast_block_stmts(destination, block, span, stmts, expr, region_scope))
                })
            } else {
                this.@ast_block_stmts(destination, block, span, stmts, expr, region_scope)
            }
        })
    }
    fn @ast_block_stmts(
        &mut self,
        destination: Place<'@tcx>,
        mut block: BasicBlock,
        span: Span,
        stmts: &[StmtId],
        expr: Option<ExprId>,
        region_scope: Scope,
    ) -> BlockAnd<()> {
        let this = self;
        let mut @let_scope_stack = Vec::with_capacity(8);
        let @outer_source_scope = this.source_scope;
        let mut @last_remainder_scope = region_scope;
        let source_info = this.source_info(span);
        for stmt in stmts {
            let Stmt { ref kind } = this.thir[*stmt];
            match kind {
                StmtKind::Expr { scope, expr } => {
                    this.block_context.push(BlockFrame::Statement { ignores_expr_result: true });
                    let si = (*scope, source_info);
                    block = this
                        .in_scope(si, LintLevel::Inherited, |this| {
                            this.stmt_expr(block, *expr, Some(*scope))
                        })
                        .into_block();
                }
                StmtKind::Let {
                    remainder_scope,
                    init_scope,
                    pattern,
                    initializer: Some(initializer),
                    hir_id,
                    else_block: Some(else_block),
                    span: _,
                } => {
                    let ignores_expr_result = matches!(pattern.kind, PatKind::Wild);
                    this.block_context.push(BlockFrame::Statement { ignores_expr_result });
                    let else_block_span = this.thir[*else_block].span;
                    let @dummy_place = this.temp(this.tcx.types.never, else_block_span);
                    let @failure_entry_block = this.cfg.start_new_block();
                    let @failure_end_block = this
                        .@lower(
                            @dummy_place,
                            @failure_entry_block,
                            *else_block,
                            this.source_info(else_block_span),
                        )
                        .into_block();
                    this.cfg.terminate(
                        @failure_end_block,
                        this.source_info(else_block_span),
                        TerminatorKind::Unreachable,
                    );
                    let @remainder_span = remainder_scope.span(this.tcx, this.region_scope_tree);
                    this.push_scope(*remainder_scope);
                    @let_scope_stack.push(remainder_scope);
                    let @visibility_scope =
                        Some(this.new_source_scope(@remainder_span, LintLevel::Inherited));
                    let @initializer_span = this.thir[*initializer].span;
                    let scope = (*init_scope, source_info);
                    let lint_level = LintLevel::Explicit(*hir_id);
                    let @true_and_false_blocks = this.in_scope(scope, lint_level, |this| {
                        this.declare_bindings(
                            @visibility_scope,
                            @remainder_span,
                            pattern,
                            None,
                            Some((Some(&destination), @initializer_span)),
                        );
                        let else_block_span = this.thir[*else_block].span;
                        let (@true_block, @false_block) =
                            this.in_if_then_scope(@last_remainder_scope, else_block_span, |this| {
                                this.lower_fallible_let(
                                    block,
                                    pattern,
                                    *initializer,
                                    None,
                                    @initializer_span,
                                    DeclareLetBindings::No,
                                )
                            });
                        @true_block.and(@false_block)
                    });
                    let (@true_block, @false_block);
                    @false_block = unpack!(@true_block = @true_and_false_blocks);
                    block = @true_block;
                    this.cfg.goto(@false_block, source_info, @failure_entry_block);
                    if let Some(source_scope) = @visibility_scope {
                        this.source_scope = source_scope;
                    }
                    @last_remainder_scope = *remainder_scope;
                }
                StmtKind::Let { init_scope, initializer: None, else_block: Some(_), .. } => {
                    span_bug!(
                        init_scope.span(this.tcx, this.region_scope_tree),
                        @@msg,
                    )
                }
                StmtKind::Let {
                    remainder_scope,
                    init_scope,
                    pattern,
                    initializer,
                    hir_id,
                    else_block: None,
                    span: _,
                } => {
                    let ignores_expr_result = matches!(pattern.kind, PatKind::Wild);
                    this.block_context.push(BlockFrame::Statement { ignores_expr_result });
                    this.push_scope(*remainder_scope);
                    @let_scope_stack.push(remainder_scope);
                    let @remainder_span = remainder_scope.span(this.tcx, this.region_scope_tree);
                    let @visibility_scope =
                        Some(this.new_source_scope(@remainder_span, LintLevel::Inherited));
                    let lint_level = LintLevel::Explicit(*hir_id);
                    if let Some(init) = *initializer {
                        let @initializer_span = this.thir[init].span;
                        let scope = (*init_scope, source_info);
                        block = this
                            .in_scope(scope, lint_level, |this| {
                                this.declare_bindings(
                                    @visibility_scope,
                                    @remainder_span,
                                    pattern,
                                    None,
                                    Some((None, @initializer_span)),
                                );
                                this.expr_into_pattern(block, &pattern, init)
                            })
                            .into_block();
                    } else {
                        let scope = (*init_scope, source_info);
                        let _: BlockAnd<()> = this.in_scope(scope, lint_level, |this| {
                            this.declare_bindings(
                                @visibility_scope,
                                @remainder_span,
                                pattern,
                                None,
                                None,
                            );
                            block.unit()
                        });
                        debug!(@@fmt, pattern);
                        this.visit_primary_bindings(pattern, &mut |this, node, span| {
                            this.storage_live_binding(
                                block,
                                node,
                                span,
                                false,
                                OutsideGuard,
                                ScheduleDrops::Yes,
                            );
                            this.schedule_drop_for_binding(node, span, OutsideGuard);
                        })
                    }
                    if let Some(source_scope) = @visibility_scope {
                        this.source_scope = source_scope;
                    }
                    @last_remainder_scope = *remainder_scope;
                }
            }
            let @popped = this.block_context.pop();
            assert!(@popped.is_some_and(|bf| bf.is_statement()));
        }
        let tcx = this.tcx;
        let @destination_ty = destination.ty(&this.local_decls, tcx).ty;
        if let Some(@expr_id) = expr {
            let expr = &this.thir[@expr_id];
            let tail_result_is_ignored =
                @destination_ty.is_unit() || this.block_context.currently_ignores_tail_results();
            this.block_context.push(BlockFrame::TailExpr {
                info: BlockTailInfo { tail_result_is_ignored, span: expr.span },
            });
            block = this.expr_into_dest(destination, block, @expr_id).into_block();
            let @popped = this.block_context.pop();
            assert!(@popped.is_some_and(|bf| bf.is_tail_expr()));
        } else {
            if @destination_ty.is_unit()
                || matches!(
                    @destination_ty.kind(),
                    ty::Alias(_, ty::AliasTy { kind: ty::Opaque { .. }, .. })
                )
            {
                this.cfg.push_assign_unit(block, source_info, destination, this.tcx);
            }
        }
        for scope in @let_scope_stack.into_iter().rev() {
            block = this.pop_scope(*scope, block).into_block();
        }
        this.source_scope = @outer_source_scope;
        block.unit()
    }
}
`);
  const used=new Set(("block value hir_id scope region_scope span pattern initializer else_block "+
    "source_info destination si remainder_scope lint_level expr stmt stmts kind source_scope node "+
    "this self constructor prototype debug thir cfg stmt_expr FnOnce span_bug assert").split(" "));
  for(const [key,[v]] of Object.entries(a)){
    if(key==="fmt")need(/^"[^"\\]*\{:\?\}[^"\\]*"$/.test(v),"pattern trace string");
    else if(key==="msg")need(/^"[^"\\{}]*"$/.test(v),"initializer assertion");
    else{
      need(!used.has(typeName(v)),"block binding "+key);
      used.add(v);
    }
  }
  return {a};
}

export function blockExpr(tokens:Row,get:()=>RecordIndex){
  if(!["BlockFrame","DeclareLetBindings","ScheduleDrops","lower_fallible_let","visit_primary_bindings"].every(t=>tokens.includes(t)))return;
  const {a,d,notes,emit}=visitorSource(tokens,parse);
  const api=blockInputs(get(),d,a);
  return `${notes(0,"use")}import { Scope, Place, BasicBlock, BlockId, SourceInfo, Span, StmtId, ExprId, BlockAnd, BuilderState } from "${api}";
import { OutsideGuard, DeclareLetBindings, ScheduleDrops, LintLevel, BlockFrame, BlockTailInfo, TerminatorKind, Some, None, assert } from "${api}";
import { ScopeOnce as FnOnce } from "@rc2ts/mir";
import { debug, span_bug } from "@rc2ts/host";

`+emit`export abstract class Builder<@tcx> extends BuilderState<@tcx> {
    public @lower(
        destination: Place<@tcx>,
        block: BasicBlock,
        ast_block: BlockId,
        source_info: SourceInfo,
    ): BlockAnd<void> {
        let {region_scope,span,stmts,expr,targeted_by_break} = this.thir.block(ast_block);
        return this.in_scope([region_scope,source_info], LintLevel.Inherited, FnOnce({outer:self=>{
            if(targeted_by_break){
                return self.in_breakable_scope(None,destination,span,self=>{
                    return Some(self.@ast_block_stmts(destination,block,span,stmts,expr,region_scope));
                });
            }else{
                return self.@ast_block_stmts(destination,block,span,stmts,expr,region_scope);
            }
        }}));
    }

    private @ast_block_stmts(
        destination: Place<@tcx>,
        block: BasicBlock,
        span: Span,
        stmts: readonly StmtId[],
        expr: ExprId|null,
        region_scope: Scope,
    ): BlockAnd<void> {
${notes(8,"let","mut","let_scope_stack")}        let @let_scope_stack:Scope[]=[];
        let @outer_source_scope=this.source_scope;
        let @last_remainder_scope=region_scope;
        const source_info:SourceInfo=this.source_info(span);
        for(let stmt of stmts){
            let {kind}=this.thir.stmt(stmt);
            if(kind.tag==="Expr"){
                let {scope,expr}=kind.Expr;
                this.block_context.push(BlockFrame.Statement({ignores_expr_result:true}));
                let si:[Scope,SourceInfo]=[scope,source_info];
                block=this.in_scope(si,LintLevel.Inherited,FnOnce({statement:self=>{
                    return self.stmt_expr(block,expr,Some(scope));
                }})).block;
            }else{
                let {remainder_scope,init_scope,pattern,initializer,hir_id,else_block}=kind.Let;
                if(initializer!==null && else_block!==null){
${notes(20,"let","ignores_expr_result")}                    let ignores_expr_result=pattern.kind.tag==="Wild";
                    this.block_context.push(BlockFrame.Statement({ignores_expr_result}));

${notes(20,"let","else_block_span")}                    let else_block_span=this.thir.block(else_block).span;
${notes(20,"let","dummy_place")}                    let @dummy_place=this.temp(this.tcx.types.never,else_block_span);
${notes(20,"let","failure_entry_block")}                    let @failure_entry_block=this.cfg.start_new_block();
                    let @failure_end_block=this.@lower(
                        @dummy_place,@failure_entry_block,else_block,this.source_info(else_block_span),
                    ).block;
                    this.cfg.terminate(@failure_end_block,this.source_info(else_block_span),TerminatorKind.Unreachable);

${notes(20,"let","remainder_span")}                    let @remainder_span=remainder_scope.span(this.tcx,this.region_scope_tree);
                    this.push_scope(remainder_scope);
                    @let_scope_stack.push(remainder_scope);
                    let @visibility_scope=Some(this.new_source_scope(@remainder_span,LintLevel.Inherited));
                    let @initializer_span=this.thir.at(initializer).span;
                    let scope:[Scope,SourceInfo]=[init_scope,source_info];
                    let lint_level=LintLevel.Explicit(hir_id);

${notes(20,"let","true_and_false_blocks")}                    let @true_and_false_blocks=this.in_scope(scope,lint_level,FnOnce({fallible:self=>{
                        self.declare_bindings(
                            @visibility_scope,@remainder_span,pattern,None,Some([Some(destination),@initializer_span]),
                        );
                        let else_block_span=self.thir.block(else_block).span;
                        let [@true_block,@false_block]=self.in_if_then_scope(@last_remainder_scope,else_block_span,self=>{
                            return self.lower_fallible_let(block,pattern,initializer,None,@initializer_span,DeclareLetBindings.No);
                        });
                        return BlockAnd.and(@true_block,@false_block);
                    }}));
                    let {block:@true_block,value:@false_block}=@true_and_false_blocks;
                    block=@true_block;
                    this.cfg.goto(@false_block,source_info,@failure_entry_block);
                    if(@visibility_scope!==null){
                        this.source_scope=@visibility_scope;
                    }
                    @last_remainder_scope=remainder_scope;
                }else if(else_block!==null){
                    span_bug(init_scope.span(this.tcx,this.region_scope_tree),${a.msg[0]});
                }else{
${notes(20,"let","ignores_expr_result")}                    let ignores_expr_result=pattern.kind.tag==="Wild";
                    this.block_context.push(BlockFrame.Statement({ignores_expr_result}));
                    this.push_scope(remainder_scope);
                    @let_scope_stack.push(remainder_scope);
                    let @remainder_span=remainder_scope.span(this.tcx,this.region_scope_tree);
                    let @visibility_scope=Some(this.new_source_scope(@remainder_span,LintLevel.Inherited));
                    let lint_level=LintLevel.Explicit(hir_id);
                    if(initializer!==null){
                        let init=initializer;
                        let @initializer_span=this.thir.at(init).span;
                        let scope:[Scope,SourceInfo]=[init_scope,source_info];
                        block=this.in_scope(scope,lint_level,FnOnce({initialized:self=>{
                            self.declare_bindings(
                                @visibility_scope,@remainder_span,pattern,None,Some([None,@initializer_span]),
                            );
                            return self.expr_into_pattern(block,pattern,init);
                        }})).block;
                    }else{
                        let scope:[Scope,SourceInfo]=[init_scope,source_info];
                        this.in_scope(scope,lint_level,FnOnce({declared:self=>{
                            self.declare_bindings(@visibility_scope,@remainder_span,pattern,None,None);
                            return BlockAnd.unit(block);
                        }}));
                        debug(${a.fmt[0]})?.([pattern]);
                        this.visit_primary_bindings(pattern,(self,node,span)=>{
                            self.storage_live_binding(block,node,span,false,OutsideGuard,ScheduleDrops.Yes);
                            self.schedule_drop_for_binding(node,span,OutsideGuard);
                        });
                    }
                    if(@visibility_scope!==null){
                        this.source_scope=@visibility_scope;
                    }
                    @last_remainder_scope=remainder_scope;
                }
            }
            let @popped=this.block_context.pop();
            assert(@popped!==null && @popped.is_statement());
        }

        let tcx=this.tcx;
        let @destination_ty=destination.ty(this.local_decls,tcx).ty;
        if(expr!==null){
            let @expr_id=expr;
            let tail=this.thir.at(@expr_id);
            let tail_result_is_ignored=@destination_ty.is_unit() || this.block_context.currently_ignores_tail_results();
            this.block_context.push(BlockFrame.TailExpr({
                info:BlockTailInfo({tail_result_is_ignored,span:tail.span}),
            }));
            block=this.expr_into_dest(destination,block,@expr_id).block;
            let @popped=this.block_context.pop();
            assert(@popped!==null && @popped.is_tail_expr());
        }else{
            if(@destination_ty.is_unit() ||
                ((kind)=>kind.tag==="Alias" && kind.alias.kind.tag==="Opaque")(@destination_ty.kind())){
                this.cfg.push_assign_unit(block,source_info,destination,this.tcx);
            }
        }
        for(let scope of @let_scope_stack.reverse()){
            block=this.pop_scope(scope,block).block;
        }
        this.source_scope=@outer_source_scope;
        return BlockAnd.unit(block);
    }
}
${notes(0)}`;
}

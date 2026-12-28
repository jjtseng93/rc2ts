// Iterate over the entire block in statement order. A let-else child is
// built before its pattern and initializer. Items consume a source index.
import {read} from "./choice-head";
import type {Row} from "./item-syntax";
import {mirrorInputs} from "./mirror-inputs";
import {typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";
import {visitorSource} from "./visitor-source";

function parse(row:Row){
  const a=read(row,`
impl<'@tcx> ThirBuildCx<'@tcx> {
    pub(crate) fn @mirror_block(&mut self, @block: &'@tcx hir::Block<'@tcx>) -> BlockId {
        let stmts = self.@mirror_stmts(@block.hir_id.local_id, @block.stmts);
        let @block = Block {
            targeted_by_break: @block.targeted_by_break,
            region_scope: region::Scope {
                local_id: @block.hir_id.local_id,
                data: region::ScopeData::Node,
            },
            span: @block.span,
            stmts,
            expr: @block.expr.map(|@expr| self.mirror_expr(@expr)),
            safety_mode: match @block.rules {
                hir::BlockCheckMode::DefaultBlock => BlockSafety::Safe,
                hir::BlockCheckMode::UnsafeBlock(hir::UnsafeSource::CompilerGenerated) => {
                    BlockSafety::BuiltinUnsafe
                }
                hir::BlockCheckMode::UnsafeBlock(hir::UnsafeSource::UserProvided) => {
                    BlockSafety::ExplicitUnsafe(@block.hir_id)
                }
            },
        };
        self.thir.blocks.push(@block)
    }
    fn @mirror_stmts(
        &mut self,
        @block_id: hir::ItemLocalId,
        stmts: &'@tcx [hir::Stmt<'@tcx>],
    ) -> Box<[StmtId]> {
        stmts
            .iter()
            .enumerate()
            .filter_map(|(@index, @stmt)| {
                let @hir_id = @stmt.hir_id;
                match @stmt.kind {
                    hir::StmtKind::Expr(@expr) | hir::StmtKind::Semi(@expr) => {
                        let @stmt = Stmt {
                            kind: StmtKind::Expr {
                                scope: region::Scope {
                                    local_id: @hir_id.local_id,
                                    data: region::ScopeData::Node,
                                },
                                expr: self.mirror_expr(@expr),
                            },
                        };
                        Some(self.thir.stmts.push(@stmt))
                    }
                    hir::StmtKind::Item(..) => {
                        None
                    }
                    hir::StmtKind::Let(@local) => {
                        let remainder_scope = region::Scope {
                            local_id: @block_id,
                            data: region::ScopeData::Remainder(region::FirstStatementIndex::new(
                                @index,
                            )),
                        };
                        let else_block = @local.els.map(|els| self.@mirror_block(els));
                        let pattern = self.pattern_from_hir_with_annotation(@local.pat, @local.ty);
                        debug!(?pattern);
                        let span = match @local.init {
                            Some(init)
                                if let Some(@init_span) =
                                    init.span.find_ancestor_inside_same_ctxt(@local.span) =>
                            {
                                @local.span.with_hi(@init_span.hi())
                            }
                            Some(_) | None => @local.span,
                        };
                        let initializer = @local.init.map(|init| self.mirror_expr(init));
                        let @stmt = Stmt {
                            kind: StmtKind::Let {
                                remainder_scope,
                                init_scope: region::Scope {
                                    local_id: @hir_id.local_id,
                                    data: region::ScopeData::Node,
                                },
                                pattern,
                                initializer,
                                else_block,
                                hir_id: @local.hir_id,
                                span,
                            },
                        };
                        Some(self.thir.stmts.push(@stmt))
                    }
                }
            })
            .collect()
    }
}
`);
  const names=new Set(["self","this","stmt_","block_","pattern","initializer","init","stmts","span","remainder_scope","else_block","els",
    "constructor","prototype","hir","region","BlockSafety","StmtKind","debug","exhaustive"]);
  for(const [k] of Object.values(a)){
    need(!names.has(typeName(k)),"overlapping mirror variable");
    names.add(k);
  }
  return {a};
}

export function mirrorBlock(tokens:Row,get:()=>RecordIndex){
  if(!["ThirBuildCx","StmtKind","BlockSafety","FirstStatementIndex","pattern_from_hir_with_annotation"].every(t=>tokens.includes(t)))return;
  const {d,a,notes,emit}=visitorSource(tokens,parse);
  const api=mirrorInputs(get(),d);
  return `${notes(0,"use")}import { hir, region, BlockId, BlockSafety, Box, StmtId, StmtKind, Base, exhaustive, Inputs } from "${api}";
import { debug } from "@rc2ts/host";

`+emit`export abstract class ThirBuildCx<@tcx extends Inputs> extends Base<@tcx> {
    @mirror_block(@block: hir.Block<@tcx>): BlockId {
        let self = this;
${notes(8,"let","stmts")}        let stmts = self.@mirror_stmts(@block.hir_id.local_id, @block.stmts);
        let block_ = {
            targeted_by_break: @block.targeted_by_break,
            region_scope: region.Scope({ local_id: @block.hir_id.local_id, data: region.ScopeData.Node }),
            span: @block.span, stmts,
            expr: @block.expr ? self.mirror_expr(@block.expr) : null,
            safety_mode: @block.rules.tag === hir.BlockCheckMode.DefaultBlock.tag ? BlockSafety.Safe
                : @block.rules.source === hir.UnsafeSource.CompilerGenerated ? BlockSafety.BuiltinUnsafe
                : @block.rules.source === hir.UnsafeSource.UserProvided ? BlockSafety.ExplicitUnsafe(@block.hir_id) : exhaustive(@block.rules.source),
        };
        return self.thir.blocks.push(block_);
    }

    @mirror_stmts(@block_id: hir.ItemLocalId, stmts: readonly hir.Stmt<@tcx>[]): Box<[StmtId]> {
        let self = this;
        return stmts.flatMap((@stmt, @index) => {
            let @hir_id = @stmt.hir_id;
            switch (@stmt.kind.tag) {
                case "Expr": case "Semi": {
                    if(!("statement" in @stmt.kind))throw TypeError();
                    let @expr = @stmt.kind.statement;
                    let stmt_ = {
                        kind: StmtKind.Expr({
                            scope: region.Scope({ local_id: @hir_id.local_id, data: region.ScopeData.Node }),
                            expr: self.mirror_expr(@expr),
                        }),
                    };
                    return [self.thir.stmts.push(stmt_)];
                }
${notes(16,"None")}                case "Item": return [];
                case "Let": {
                    if(!("local" in @stmt.kind))throw TypeError();
                    let @local = @stmt.kind.local;
                    let remainder_scope = region.Scope({
                        local_id: @block_id,
                        data: region.ScopeData.Remainder(region.FirstStatementIndex.new(@index)),
                    });
                    let else_block = @local.els && self.@mirror_block(@local.els);
                    let pattern = self.pattern_from_hir_with_annotation(@local.pat, @local.ty);
                    debug("?pattern")?.([pattern]);
                    let span = @local.span;
                    if (@local.init) {
                        let @init_span = @local.init.span.find_ancestor_inside_same_ctxt(@local.span);
                        if (@init_span) span = @local.span.with_hi(@init_span.hi());
                    }
                    let initializer = @local.init && self.mirror_expr(@local.init);
                    let stmt_ = {
                        kind: StmtKind.Let({
                            remainder_scope,
                            init_scope: region.Scope({ local_id: @hir_id.local_id, data: region.ScopeData.Node }),
                            pattern, initializer, else_block, hir_id: @local.hir_id, span,
                        }),
                    };
                    return [self.thir.stmts.push(stmt_)];
                }
                default: throw SyntaxError();
            }
        });
    }
}
${notes(0)}`;
}

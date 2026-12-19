import { hir, $hir, Block, FnDecl, FnContract, Option, None, assert_eq, Span, CoroutineMarker, rustc_attr_ir } from "../../../src/lowering";
import { LoweringContext as Base } from "./format.partial";

export class LoweringContext<hir> extends Base<hir> {
    record_body(params: $hir<[hir.Param<hir>]>, value: hir.Expr<hir>): hir.BodyId {
        let self = this;
        let body = { params, value: self.arena.alloc(value) };
        let id = hir.Body.id(body);
        assert_eq(id.hir_id.owner, self.curr_owner.owner_id());
        self.curr_owner.bodies.push({ local_id: id.hir_id.local_id, body: self.arena.alloc(body) });
        return id;
    }

    lower_body(f: (ctx: this) => {parameters: $hir<[hir.Param<hir>]>, result: hir.Expr<hir>}): hir.BodyId {
        let self = this;
        let prev_coroutine_kind = self.coroutine_kind;
        self.coroutine_kind = None;
        let task_context = self.task_context;
        self.task_context = None;
        let body_id;
        try {
            let {parameters, result} = f(self);
            body_id = self.record_body(parameters, result);
        } finally {
            self.task_context = task_context;
            self.coroutine_kind = prev_coroutine_kind;
        }
        return body_id;
    }

    lower_param(param: FnDecl["inputs"][number]): hir.Param<hir> {
        let hir_id = this.lower_node_id(param.id);
        if (param.attrs.length || param.has_const_keyword) throw SyntaxError();
        return { hir_id, pat: this.lower_pat(param.pat), ty_span: this.lower_span(param.ty.span), span: this.lower_span(param.span) };
    }

    lower_fn_body(decl: FnDecl, contract: Option<FnContract>, body: (ctx: this) => hir.Expr<hir>): hir.BodyId {
        let self = this;
        return self.lower_body(() => {
            if (contract) throw SyntaxError();
            let params: hir.Param<hir>[] = [];
            for (let x of hir.parameters(decl)) params.push(this.lower_param(x));
            return {parameters: this.arena.alloc_from_iter_params(params), result: body(this)};
        });
    }

    lower_fn_body_block(decl: FnDecl, body: Block, contract: Option<FnContract>): hir.BodyId {
        let self = this;
        return self.lower_fn_body(decl, contract, () => this.lower_block_expr(body));
    }

    lower_maybe_coroutine_body(
        fn_decl_span: Span,
        span: Span,
        fn_id: hir.HirId,
        decl: FnDecl,
        coroutine_marker: Option<CoroutineMarker>,
        body: Option<Block>,
        attrs: $hir<[rustc_attr_ir.Attribute]>,
        contract: Option<FnContract>,
    ): hir.BodyId {
        let self = this;
        if (!body) throw SyntaxError();
        if (!coroutine_marker) return self.lower_fn_body_block(decl, body, contract);
        throw SyntaxError();
    }
}

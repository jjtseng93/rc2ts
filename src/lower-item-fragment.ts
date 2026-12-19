import {resolve} from "node:path";
import {item,top} from "./fragment";
import {rustTokens} from "./rust";
import {modulePath} from "./modules";
import {macroUses} from "./mbe-fragment";
import {checkSimilarity} from "./similarity";

export async function lowerItemFragment(input?:string){
  const path="rustc_ast_lowering/src/item",file=resolve(import.meta.dir,"../compiler",path+".rs"),target=resolve(import.meta.dir,"../output",path+".partial.ts");
  const t=rustTokens(input??await Bun.file(file).text()),impl=item(t,"impl","LoweringContext");
  const source=macroUses(t,["Span","LoweringContext"]);
  const ast=t.indexOf("rustc_ast",t.indexOf("rustc_ast")+1),hir=t.indexOf("hir",t.indexOf("rustc_hir"));
  if(t.slice(ast-1,ast+4).join("")!=="userustc_ast::*;" || t.slice(hir-2,hir+1).join("")!=="selfashir")throw SyntaxError("item imports");
  source.unshift(t.slice(ast-1,ast+4).join(" "),"use rustc_hir::{"+t.slice(hir-2,hir+1).join(" ")+"};");
  function method(name:string,expected:string){
    const fn=item(impl.body,"fn",name);
    if(fn.body.join("")!==expected)throw SyntaxError("不支援的函式本體 "+name);
    return fn;
  }
  const record=method("record_body","letbody=hir::Body{params,value:self.arena.alloc(value)};letid=body.id();assert_eq!(id.hir_id.owner,self.curr_owner.owner_id());self.curr_owner.bodies.push((id.hir_id.local_id,self.arena.alloc(body)));id");
  const lower=method("lower_body","letprev_coroutine_kind=self.coroutine_kind.take();lettask_context=self.task_context.take();let(parameters,result)=f(self);letbody_id=self.record_body(parameters,result);self.task_context=task_context;self.coroutine_kind=prev_coroutine_kind;body_id");
  const param=method("lower_param","lethir_id=self.lower_node_id(param.id);self.lower_attrs(hir_id,&param.attrs,param.span,AstTarget::Param(param));hir::Param{hir_id,pat:self.lower_pat(&param.pat),ty_span:self.lower_span(param.ty.span),span:self.lower_span(param.span),}");
  const fn=method("lower_fn_body","self.lower_body(|this|{letparams=this.arena.alloc_from_iter(decl.inputs.iter().filter(|param|!param.is_const_param()).map(|x|this.lower_param(x)),);ifletSome(contract)=contract{(params,this.lower_contract(body,contract))}else{(params,body(this))}})");
  const block=method("lower_fn_body_block","self.lower_fn_body(decl,contract,|this|this.lower_block_expr(body))");
  const maybe=item(impl.body,"fn","lower_maybe_coroutine_body"),m=maybe.body;
  const first=top(m,";"),second=top(m,";",first+1);
  if(m.slice(0,8).join("")!=="letSome(body)=bodyelse" ||
     m.slice(first+1,second).join("")!=="letSome(coroutine_marker)=coroutine_markerelse{returnself.lower_fn_body_block(decl,body,contract);}")throw SyntaxError("coroutine branch");
  const b=fn.body;
  // Only the non-coroutine branch and the no-contract return are selected.
  source.push([...impl.head,"{",...record.tokens,...lower.tokens,...param.tokens,...fn.head,"{",...b.slice(0,b.indexOf("if")),...b.slice(b.indexOf("else")+2,-3),"} ) }",...block.tokens,...maybe.head,"{",...m.slice(0,7),";",...m.slice(first+1,second+1),"} }"].join(" "));
  const ts=`import { hir, $hir, Block, FnDecl, FnContract, Option, None, assert_eq, Span, CoroutineMarker, rustc_attr_ir } from "${modulePath(target,resolve(import.meta.dir,"lowering"))}";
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
`;
  const report=checkSimilarity(path+".rs 片段",source.join("\n"),ts);
  return {target,report,ts};
}
if(import.meta.main){
  const {target,report,ts}=await lowerItemFragment();
  console.log(report);
  await Bun.write(target,ts);
}

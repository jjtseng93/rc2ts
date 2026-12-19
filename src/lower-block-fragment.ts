import {methods,select} from "./projection";
import {resolve} from "node:path";
import {item,top} from "./fragment";
import {rustTokens,groupEnd} from "./rust";
import {macroUses} from "./mbe-fragment";
import {modulePath} from "./modules";
import {checkSimilarity} from "./similarity";

export async function lowerBlockFragment(input?:string){
  const path="rustc_ast_lowering/src/block",file=resolve(import.meta.dir,"../compiler",path+".rs"),target=resolve(import.meta.dir,"../output",path+".partial.ts");
  const t=rustTokens(input??await Bun.file(file).text()),impl=item(t,"impl","LoweringContext");
  const source=macroUses(t,["Block","BlockCheckMode","Local","LocalKind","Stmt","StmtKind","hir","LoweringContext","ImplTraitContext","ImplTraitPosition"]);
  const fn=(name:string)=>item(impl.body,"fn",name);
  const block=fn("lower_block"),inner=fn("lower_block_noalloc"),stmts=fn("lower_stmts"),mode=fn("lower_block_check_mode");
  const b=stmts.body,match=b.indexOf("match"),open=top(b,"{",match),end=groupEnd(b,open);
  const expr=top(b,"Expr",open+1)-2,empty=top(b,"Empty",open+1);
  const m=mode.body,defaultEnd=top(m,",",m.indexOf("Default"));
  function check(ok:unknown,t:string[]):asserts ok {
    if(!ok)throw SyntaxError("不支援的 HIR block "+t.slice(0,60).join(" "));
  }
  check(block.body.join("")==="lethir_id=self.lower_node_id(b.id);self.arena.alloc(self.lower_block_noalloc(hir_id,b,targeted_by_break))",block.body);
  check(inner.body.join("")==="let(stmts,expr)=self.lower_stmts(&b.stmts);letrules=self.lower_block_check_mode(&b.rules);hir::Block{hir_id,stmts,expr,rules,span:self.lower_span(b.span),targeted_by_break}",inner.body);
  check(b.slice(0,open+1).join("")==="letmutstmts=SmallVec::<[hir::Stmt<'hir>;8]>::new();letmutexpr=None;whilelet[s,tail@..]=ast_stmts{match&s.kind{" &&
    b.slice(end).join("")==="ast_stmts=tail;}(self.arena.alloc_from_iter(stmts),expr)",b);
  const arms=b.slice(expr,empty+4);
  const emitted=arms.flatMap((token,i)=>token==="StmtKind" && arms[i-2]==="hir"?[arms[i+2]]:[]);
  check(emitted.length===2 && emitted.every(tag=>tag==="Expr" || tag==="Semi"),arms);
  const emit=(tag:string)=>"lethir_id=self.lower_node_id(s.id);self.alias_attrs(hir_id,e.hir_id);letkind=hir::StmtKind::"+tag+"(e);letspan=self.lower_span(s.span);stmts.push(hir::Stmt{hir_id,kind,span});";
  check(arms.join("")==="StmtKind::Expr(e)=>{lete=self.lower_expr(e);iftail.is_empty(){expr=Some(e);}else{"+emit(emitted[0])+"}}"+
    "StmtKind::Semi(e)=>{lete=self.lower_expr(e);"+emit(emitted[1])+"}StmtKind::Empty=>{}",arms);
  check(m.slice(0,defaultEnd).join("")==="match*b{BlockCheckMode::Default=>hir::BlockCheckMode::DefaultBlock",m);
  check(m.slice(defaultEnd).join("")===",BlockCheckMode::Unsafe(u)=>{hir::BlockCheckMode::UnsafeBlock(self.lower_unsafe_source(u))}}",m);
  const local=select(b.slice(open+1,expr),
    "StmtKind::Let(local)=>{let hir_id=self.lower_node_id(s.id); let local=self.lower_local(local,&s);self.alias_attrs(hir_id,local.hir_id);let kind=hir::StmtKind::Let(local);let span=self.lower_span(s.span);stmts.push(hir::Stmt{hir_id,kind,span});}");
  const localSource:string[]=[],localOut:string[]=[];
  const method=methods(impl.body,localSource,localOut);
  method("lower_local","(l: Local, s: Stmt): $hir<hir.LetStmt<hir>>",[
    "let super_=l.super_.map(|span|self.lower_span(span));let ty=l.ty.as_ref().map(|t|{ self.lower_ty_alloc(t,self.impl_trait_in_bindings_ctxt(ImplTraitPosition::Variable)) });",
    "let init=l.kind.init().map(|init|self.lower_expr(init)); let hir_id=self.lower_node_id(l.id);let pat=self.lower_pat(&l.pat);let els=",
    "None",";let span=self.lower_span(l.span);let source=hir::LocalSource::Normal;self.lower_attrs(hir_id,&l.attrs,l.span,AstTarget::Statement(s));self.arena.alloc(hir::LetStmt{hir_id,super_,ty,pat,init,els,span,source})"],`
let super_ = l.super_ && self.lower_span(l.super_);
let ty = l.ty && self.lower_ty_alloc(l.ty, ImplTraitContext.Disallowed(ImplTraitPosition.Variable));
let init = l.kind.tag === "Init" ? self.lower_expr(l.kind.init) : None;
let hir_id = self.lower_node_id(l.id);
let pat = self.lower_pat(l.pat);
let els = None;
let span = self.lower_span(l.span);
let source = hir.LocalSource.Normal;
if (l.attrs.length) throw SyntaxError("unsupported local attribute");
return self.arena.alloc({ hir_id, super_, ty, pat, init, els, span, source });`);
  source.push([...impl.head,"{",...block.tokens,...inner.tokens,...stmts.head,"{",...b.slice(0,open+1),...local,...b.slice(expr,empty+4),...b.slice(end-1),"}",...localSource,...mode.tokens,"}"].join(" "));
  const ts=`import { hir, $hir, Block, BlockCheckMode, Local, ImplTraitContext, ImplTraitPosition, Expr, Stmt, Some, None, Option, bool } from "${modulePath(target,resolve(import.meta.dir,"lowering"))}";
import { LoweringContext as Base } from "./pat.partial";

export abstract class LoweringContext<hir> extends Base<hir> {
    abstract lower_expr(e: Expr): hir.Expr<hir>;

    lower_block(b: Block, targeted_by_break: bool): $hir<hir.Block<hir>> {
        let self = this;
        let hir_id = self.lower_node_id(b.id);
        return self.arena.alloc(self.lower_block_noalloc(hir_id, b, targeted_by_break));
    }

    lower_block_noalloc(hir_id: hir.HirId, b: Block, targeted_by_break: bool): hir.Block<hir> {
        let self = this;
        let {stmts, expr} = self.lower_stmts(b.stmts);
        let rules = self.lower_block_check_mode(b.rules);
        return { hir_id, stmts, expr, rules, span: self.lower_span(b.span), targeted_by_break };
    }

    lower_stmts(ast_stmts: Stmt[]): {stmts: $hir<[hir.Stmt<hir>]>, expr: Option<hir.Expr<hir>>} {
        let self = this;
        let stmts: hir.Stmt<hir>[] = [];
        let expr: Option<hir.Expr<hir>> = None;
        for (let i = 0; i < ast_stmts.length; i++) {
            let s = ast_stmts[i];
            if (!(s instanceof Stmt)) throw Error();
            switch (s.kind.tag) {
                case "Let": {
                    let hir_id = self.lower_node_id(s.id);
                    let local = self.lower_local(s.kind.local, s);
                    self.alias_attrs(hir_id, local.hir_id);
                    let kind = hir.StmtKind.Let(local);
                    let span = self.lower_span(s.span);
                    stmts.push(new hir.Stmt(hir_id, kind, span));
                    break;
                }
                case "Expr": {
                    let e = self.lower_expr(s.kind.expr);
                    if (i + 1 === ast_stmts.length) {
                        expr = Some(e);
                    } else {
                        let hir_id = self.lower_node_id(s.id);
                        self.alias_attrs(hir_id, e.hir_id);
                        let kind = hir.StmtKind.${emitted[0]}(e);
                        let span = self.lower_span(s.span);
                        stmts.push(new hir.Stmt(hir_id, kind, span));
                    }
                    break;
                }
                case "Semi": {
                    let e = self.lower_expr(s.kind.expr);
                    let hir_id = self.lower_node_id(s.id);
                    self.alias_attrs(hir_id, e.hir_id);
                    let kind = hir.StmtKind.${emitted[1]}(e);
                    let span = self.lower_span(s.span);
                    stmts.push(new hir.Stmt(hir_id, kind, span));
                    break;
                }
                case "Empty": break;
                default: throw SyntaxError();
            }
        }
        return {stmts:self.arena.alloc_from_iter_stmts(stmts), expr};
    }

${localOut.join("\n")}
    lower_block_check_mode(b: BlockCheckMode): hir.BlockCheckMode {
        let self = this;
        if (b.tag === "Default") return hir.BlockCheckMode.DefaultBlock;
        return hir.BlockCheckMode.UnsafeBlock(self.lower_unsafe_source(b.data));
    }
}
`;
  const report=checkSimilarity(path+".rs 片段",source.join("\n"),ts);
  return {target,report,ts};
}
if(import.meta.main){
  const {target,report,ts}=await lowerBlockFragment();
  console.log(report);
  await Bun.write(target,ts);
}

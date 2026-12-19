import {assignmentCases,operationCases,operationArms,operatorTables} from "./thir-operation";
import {select} from "./projection";
import {resolve} from "node:path";
import {item,top,parts} from "./fragment";
import {groupEnd,rustTokens} from "./rust";
import {macroUses} from "./mbe-fragment";
import {modulePath} from "./modules";
import {checkSimilarity} from "./similarity";

type Tokens=string[];
function check(ok:unknown,t:Tokens):asserts ok{
  if(!ok)throw SyntaxError("不支援的 THIR lowering "+t.slice(0,60).join(" "));
}
function context(t:Tokens,source:string[]){
  const body=item(t,"fn","thir_body"),cx=item(t,"struct","ThirBuildCx"),impl=item(t,"impl","ThirBuildCx"),init=item(impl.body,"fn","new");
  const b=body.body,n=init.body;
  const lookup=b.slice(b.indexOf("body")-1,b.indexOf("if",b.indexOf("body")));
  const result=b.slice(b.lastIndexOf("let"));
  check(lookup.join("")==="letbody=tcx.hir_body_owned_by(owner_def);letmutcx:ThirBuildCx<'tcx>=ThirBuildCx::new(tcx,owner_def);",lookup);
  check(result.join("")==="letexpr=cx.mirror_expr(body.value);Ok((tcx.alloc_steal_thir(cx.thir),expr))",result);
  const fields=parts(cx.body).filter(p=>["tcx","thir","typeck_results"].includes(p[0]));
  const branch=n.slice(n.indexOf("BodyTy"),n.indexOf("}",n.indexOf("BodyTy")));
  check(branch.join("")==="BodyTy::Fn(typeck_results.liberated_fn_sigs()[hir_id])",branch);
  check(n.slice(0,top(n,";")+1).join("")==="lettypeck_results=tcx.typeck(def);",n);
  const ret=n.slice(n.lastIndexOf("Self"));
  check(ret.join("").includes("thir:Thir::new(body_type),"),ret);
  const pattern=item(impl.body,"fn","pattern_from_hir"),annotation=item(impl.body,"fn","pattern_from_hir_with_annotation");
  select(pattern.body,"self.pattern_from_hir_with_annotation(pat,None)");
  select(annotation.body,"crate::thir::pattern::pat_from_hir(self,self.tcx,self.typing_env,self.typeck_results,pat,let_stmt_type,)");
  source.push([...body.head,"{",...lookup,...result,"}",...cx.head,"{",...fields.flatMap(f=>[...f,","]),"}",
    ...impl.head,"{",...init.head,"{",...n.slice(0,top(n,";")+1),"let body_type =",...branch,"; Self {",...ret.slice(2,ret.indexOf("typing_env")),"typeck_results, } }",...pattern.tokens,...annotation.tokens,"}"].join(" "));
  return `import { ThirBuildCx as Base } from "./expr.partial";
import { PatCtxt } from "../pattern/mod.partial";

export function thir_body<tcx>(tcx: TyCtxt<tcx>, owner_def: LocalDefId): Result<{thir: Steal<Thir<tcx>>, expr: ExprId}, ErrorGuaranteed> {
    let body = tcx.hir_body_owned_by(owner_def);
    let cx: ThirBuildCx<tcx> = ThirBuildCx.new(tcx, owner_def);
    let expr = cx.mirror_expr(body.value);
    return Ok({ thir: tcx.alloc_steal_thir(cx.thir), expr });
}

export class ThirBuildCx<tcx> extends Base<tcx> {
    constructor(tcx: TyCtxt<tcx>, thir: Thir<tcx>, typeck_results: TypeckResults) {
        super(tcx, thir, typeck_results);
    }
    static new<tcx>(tcx: TyCtxt<tcx>, def: LocalDefId) {
        let typeck_results = tcx.typeck(def);
        let body_type: BodyTy<tcx> = { tag:"Fn", data:typeck_results.liberated_fn_sigs() };
        return new ThirBuildCx(tcx, Thir.new(body_type), typeck_results);
    }

    pattern_from_hir(pat: hir.Pat<tcx>): Box<Pat<tcx>> {
        return this.pattern_from_hir_with_annotation(pat, None);
    }

    pattern_from_hir_with_annotation(pat: hir.Pat<tcx>, let_stmt_type: Option<hir.Ty<tcx>>): Box<Pat<tcx>> {
        let self = this;
        return PatCtxt.pat_from_hir(self, self.tcx, self.typeck_results, pat, let_stmt_type);
    }
}`;
}
function blocks(impl:ReturnType<typeof item>,source:string[]){
  const block=item(impl.body,"fn","mirror_block"),stmts=item(impl.body,"fn","mirror_stmts");
  const b=block.body,s=stmts.body;
  check(b.join("")==="letstmts=self.mirror_stmts(block.hir_id.local_id,block.stmts);letblock=Block{targeted_by_break:block.targeted_by_break,region_scope:region::Scope{local_id:block.hir_id.local_id,data:region::ScopeData::Node,},span:block.span,stmts,expr:block.expr.map(|expr|self.mirror_expr(expr)),safety_mode:matchblock.rules{hir::BlockCheckMode::DefaultBlock=>BlockSafety::Safe,hir::BlockCheckMode::UnsafeBlock(hir::UnsafeSource::CompilerGenerated)=>{BlockSafety::BuiltinUnsafe}hir::BlockCheckMode::UnsafeBlock(hir::UnsafeSource::UserProvided)=>{BlockSafety::ExplicitUnsafe(block.hir_id)}},};self.thir.blocks.push(block)",b);
  const open=s.indexOf("{",s.indexOf("match")),end=groupEnd(s,open);
  const selected=s.slice(open+1,top(s,"Let",open+1)-4);
  check(selected.join("")==="hir::StmtKind::Expr(expr)|hir::StmtKind::Semi(expr)=>{letstmt=Stmt{kind:StmtKind::Expr{scope:region::Scope{local_id:hir_id.local_id,data:region::ScopeData::Node,},expr:self.mirror_expr(expr),},};Some(self.thir.stmts.push(stmt))}hir::StmtKind::Item(..)=>{None}",selected);
  const local=select(s.slice(open,end),"hir::StmtKind::Let(local)=>{let remainder_scope=region::Scope{local_id:block_id,data:region::ScopeData::Remainder(region::FirstStatementIndex::new(index,)),};",
    "let else_block=local.els.map(|els|self.mirror_block(els));let pattern=self.pattern_from_hir_with_annotation(local.pat,local.ty);",
    "let span=match local.init{Some(init)if let Some(init_span)=init.span.find_ancestor_inside_same_ctxt(local.span)=>{local.span.with_hi(init_span.hi())}Some(_)|None=>local.span,};",
    "let initializer=local.init.map(|init|self.mirror_expr(init));let stmt=Stmt{kind:StmtKind::Let{remainder_scope,init_scope:region::Scope{local_id:hir_id.local_id,data:region::ScopeData::Node,},pattern,initializer,else_block,hir_id:local.hir_id,span,},};Some(self.thir.stmts.push(stmt))}");
  source.push([...impl.head,"{",...block.tokens,...stmts.head,"{",...s.slice(0,open+1),...selected,...local,...s.slice(end-1),"} }"].join(" "));
  return `export abstract class ThirBuildCx<tcx> extends Base<tcx> {
    mirror_block(block: hir.Block<tcx>): BlockId {
        let self = this;
        let stmts = self.mirror_stmts(block.hir_id.local_id, block.stmts);
        let block_ = {
            targeted_by_break: block.targeted_by_break,
            region_scope: region.Scope({ local_id: block.hir_id.local_id, data: region.ScopeData.Node }),
            span: block.span, stmts,
            expr: block.expr ? self.mirror_expr(block.expr) : null,
            safety_mode: block.rules.tag === hir.BlockCheckMode.DefaultBlock.tag ? BlockSafety.Safe
                : block.rules.source === hir.UnsafeSource.CompilerGenerated ? BlockSafety.BuiltinUnsafe
                : block.rules.source === hir.UnsafeSource.UserProvided ? BlockSafety.ExplicitUnsafe(block.hir_id) : invalid(),
        };
        return self.thir.blocks.push(block_);
    }

    mirror_stmts(block_id: hir.ItemLocalId, stmts: readonly hir.Stmt<tcx>[]): Box<[StmtId]> {
        let self = this;
        return stmts.flatMap((stmt, index) => {
            let hir_id = stmt.hir_id;
            switch (stmt.kind.tag) {
                case "Expr": case "Semi": {
                    let expr = stmt.kind.statement;
                    let stmt_ = {
                        kind: StmtKind.Expr({
                            scope: region.Scope({ local_id: hir_id.local_id, data: region.ScopeData.Node }),
                            expr: self.mirror_expr(expr),
                        }),
                    };
                    return [self.thir.stmts.push(stmt_)];
                }
                case "Item": return [];
                case "Let": {
                    let local = stmt.kind.local;
                    let remainder_scope = region.Scope({
                        local_id: block_id,
                        data: region.ScopeData.Remainder(region.FirstStatementIndex.new(index)),
                    });
                    let else_block = local.els && self.mirror_block(local.els);
                    let pattern = self.pattern_from_hir_with_annotation(local.pat, local.ty);
                    let span = local.span;
                    if (local.init) {
                        let init_span = local.init.span;
                        if (Span.contains(local.span, init_span) && Span.ctxt(local.span) === Span.ctxt(init_span)) {
                            span = Span.with_hi(local.span, init_span.hi);
                        }
                    }
                    let initializer = local.init && self.mirror_expr(local.init);
                    let stmt_ = {
                        kind: StmtKind.Let({
                            remainder_scope,
                            init_scope: region.Scope({ local_id: hir_id.local_id, data: region.ScopeData.Node }),
                            pattern, initializer, else_block, hir_id: local.hir_id, span,
                        }),
                    };
                    return [self.thir.stmts.push(stmt_)];
                }
                default: throw SyntaxError();
            }
        });
    }
}`;
}

export async function thirCxFragment(kind:"block"|"expr"|"mod",input?:string){
  const path="rustc_mir_build/src/thir/cx/"+kind,file=resolve(import.meta.dir,"../compiler",path+".rs"),target=resolve(import.meta.dir,"../output",path+".partial.ts");
  const t=rustTokens(input??await Bun.file(file).text());
  const names=kind==="block"?["hir","Idx","region","ThirBuildCx"]:kind==="expr"?["hir","HirId","Res","region","Span","ThirBuildCx","Ty","BinOp","AssignOp","UnOp"]:["LocalDefId","TyCtxt","Steal","ErrorGuaranteed"];
  const source=macroUses(t,names);
  const glob=t.findIndex((v,i)=>v==="thir" && t[i+2]==="*");
  check(glob>0,t);
  source.push(t.slice(glob-3,glob+4).join(" "));
  const impl=item(t,"impl","ThirBuildCx");
  const imports=kind==="block"?"hir, region, BlockId, BlockSafety, Box, StmtId, StmtKind, Base, invalid, Span":kind==="expr"?"Definition, Binding, hir, region, Ty, Res, Span, Expr, ExprId, ExprKind, Box, BinOp, AssignOp, UnOp, LogicalOp, LocalVarId, arms":"LocalDefId, TyCtxt, Thir, BodyTy, Result, Ok, Steal, ErrorGuaranteed, ExprId, TypeckResults, hir, Box, Option, Pat, None";
  const body=kind==="block"?blocks(impl,source):kind==="mod"?context(t,source):expressions(t,impl,source);
  const ts='import { '+imports+' } from "'+modulePath(target,resolve(import.meta.dir,"thir-cx"))+'";\n\n'+body+"\n";
  const report=checkSimilarity(path+".rs 片段",source.join("\n"),ts);
  return {target,ts,report};
}
if(import.meta.main){
  for(const kind of ["block","mod","expr"] as const){
    const {target,ts,report}=await thirCxFragment(kind);
    console.log(report);
    await Bun.write(target,ts);
  }
}

function expressions(t:Tokens,impl:ReturnType<typeof item>,source:string[]){
  const fn=(name:string)=>item(impl.body,"fn",name);
  const mirror=fn("mirror_expr"),make=fn("make_mirror_unadjusted"),path=fn("convert_path_expr"),convert=fn("convert_path");
  const h=mirror.body,b=make.body,c=convert.body;
  const scope=h.slice(0,top(h,";")+1);
  const unadjusted=h.slice(h.indexOf("make_mirror_unadjusted")-6,top(h,";",h.indexOf("make_mirror_unadjusted"))+1);
  const value=h.slice(h.indexOf("value")-8,top(h,";",h.indexOf("value"))+1);
  const wrap=h.slice(h.lastIndexOf("Expr")-2);
  check(scope.join("")==="letexpr_scope=region::Scope{local_id:hir_expr.hir_id.local_id,data:region::ScopeData::Node};",scope);
  check(unadjusted.join("")==="letmutexpr=self.make_mirror_unadjusted(hir_expr);",unadjusted);
  check(value.join("")==="letty=expr.ty;letvalue=self.thir.exprs.push(expr);",value);
  check(wrap.join("")==="expr=Expr{temp_scope_id:expr_scope.local_id,ty,span:hir_expr.span,kind:ExprKind::Scope{region_scope:expr_scope,value,hir_id:hir_expr.hir_id},};self.thir.exprs.push(expr)",wrap);
  const open=top(b,"{",top(b,"match")),end=groupEnd(b,open);
  const prefix=b.slice(top(b,";")+1,open+1);
  check(prefix.join("")==="letexpr_ty=self.typeck_results.expr_ty(expr);letmk_expr=|kind,ty|Expr{temp_scope_id:expr.hir_id.local_id,span:expr.span,ty,kind};letkind=matchexpr.kind{",prefix);
  function arm(tag:string){
    const i=top(b,tag,open+1),start=top(b,"=>",i)+1;
    check(i<end && b[i-2]==="ExprKind",b.slice(i-4,i+6));
    return b.slice(i-4,b[start]==="{"?groupEnd(b,start):top(b,",",start)+1);
  }
  const call=arm("Call"),block=arm("Block"),lit=arm("Lit"),qpath=arm("Path");
  const at=call.lastIndexOf("node_type"),args=call.lastIndexOf("else");
  const ordinary=[...call.slice(0,call.indexOf("if")),...call.slice(at-7,top(call,";",at)+1),
    "let args =",...call.slice(args+2,groupEnd(call,args+1)-1),";",...call.slice(groupEnd(call,args+1)+1,-3),"}"];
  check(ordinary.join("").replaceAll(" ","")==="hir::ExprKind::Call(fun,refargs)=>{letfn_ty=self.typeck_results.node_type(fun.hir_id);letargs=args.iter().map(|arg|self.mirror_expr(arg)).collect();ExprKind::Call{ty:fn_ty,fun:self.mirror_expr(fun),args,from_hir_call:true,fn_span:expr.span,}}",ordinary);
  check(block.join("")==="hir::ExprKind::Block(blk,_)=>ExprKind::Block{block:self.mirror_block(blk)},",block);
  const literal=/^hir::ExprKind::Lit\(lit\)=>ExprKind::Literal\{lit,neg:(true|false)\},$/.exec(lit.join(""));
  check(literal,lit);
  check(qpath.join("")==="hir::ExprKind::Path(refqpath)=>{letres=self.typeck_results.qpath_res(qpath,expr.hir_id);self.convert_path_expr(expr,res)}",qpath);
  check(b.slice(end).join("")===";mk_expr(kind,expr_ty)",b.slice(end));
  check(path.body.join("")==="self.convert_path(expr.hir_id,expr.hir_id.local_id,expr.span,res)",path.body);
  const start=c.indexOf("match"),arrow=top(c,"=>",start+3);
  const cases=c.slice(start+3,arrow);
  const zst=c.slice(arrow,groupEnd(c,arrow+1));
  check(zst.join("")==="=>{letuser_ty=self.user_args_applied_to_res(hir_id,res);ExprKind::ZstLiteral{user_ty}}",zst);
  check(cases.slice(0,21).join("")==="Res::Def(DefKind::Fn,_)|Res::Def(DefKind::AssocFn,_)",cases);
  const group=fn("mirror_exprs");
  select(group.body,"exprs.iter().map(|expr|self.mirror_expr(expr)).collect()");
  const {assignments,operations,tuple}=operationArms(b.slice(open,end));
  const local=select(c,"Res::Local(var_hir_id)=>self.convert_var(var_hir_id),");
  const variable=fn("convert_var");
  const direct=select(variable.body,"ExprKind::VarRef{id:LocalVarId(var_hir_id)}");
  source.push([...impl.head,"{",...group.tokens,...mirror.head,"{",...scope,...unadjusted,...value,...wrap,"}",
    ...make.head,"{",...prefix,...ordinary,...block,...assignments,...lit,...operations,...qpath,...tuple,...b.slice(end-1),"}",...path.tokens,
    ...convert.head,"{ match res {",...cases.slice(0,21),...zst,...local,"} }",...variable.head,"{",...direct,"} }"].join(" "));
  const tables=operatorTables(t,source);
  return `import { ThirBuildCx as Base } from "./block.partial";

export abstract class ThirBuildCx<tcx> extends Base<tcx> {
    mirror_exprs(exprs: readonly hir.Expr<tcx>[]): Box<[ExprId]> {
        let self = this;
        return exprs.map(expr => self.mirror_expr(expr));
    }

    mirror_expr(hir_expr: hir.Expr<tcx>): ExprId {
        let self = this;
        let expr_scope = region.Scope({ local_id: hir_expr.hir_id.local_id, data: region.ScopeData.Node });
        let expr = self.make_mirror_unadjusted(hir_expr);
        let ty = expr.ty;
        let value = self.thir.exprs.push(expr);
        expr = {
            temp_scope_id: expr_scope.local_id,
            ty,
            span: hir_expr.span,
            kind: ExprKind.Scope({ region_scope: expr_scope, value, hir_id: hir_expr.hir_id }),
        };
        return self.thir.exprs.push(expr);
    }

    make_mirror_unadjusted(expr: hir.Expr<tcx>): Expr<tcx> {
        let self = this;
        let expr_ty = self.typeck_results.expr_ty(expr);
        let mk_expr = (kind: ExprKind<tcx>, ty: Ty<tcx>) => ({
            temp_scope_id: expr.hir_id.local_id, span: expr.span, ty, kind,
        });
        let kind: ExprKind<tcx>;
        switch (expr.kind.tag) {
            case "Call": {
                let fun = expr.kind.callee;
                let fn_ty = self.typeck_results.node_type(fun.hir_id);
                let args = expr.kind.args.map(arg => self.mirror_expr(arg));
                if (self.typeck_results.isFlow(fn_ty)) {
                    kind = self.typeck_results.control(expr.hir_id, fn_ty, args);
                    break;
                }
                kind = ExprKind.Call({ ty: fn_ty, fun: self.mirror_expr(fun), args,
                    from_hir_call: true, fn_span: expr.span });
                break;
            }
            case "Block":
                kind = ExprKind.Block({ block: self.mirror_block(expr.kind.block) });
                break;
${assignmentCases}
            case "Lit":
                kind = ExprKind.Literal({ lit: expr.kind.literal, neg: ${literal[1]} });
                break;
${operationCases}
            case "Path": {
                let res = self.typeck_results.qpath_res(expr.kind.path, expr.hir_id);
                kind = self.convert_path_expr(expr, res);
                break;
            }
            case "Tup":
                kind = ExprKind.Tuple({ fields: self.mirror_exprs(expr.kind.tuple) });
                break;
            default: throw SyntaxError();
        }
        return mk_expr(kind, expr_ty);
    }

    convert_path_expr(expr: hir.Expr<tcx>, res: Res): ExprKind<tcx> {
        let self = this;
        return self.convert_path(expr.hir_id, expr.hir_id.local_id, expr.span, res);
    }

    convert_path(hir_id: hir.HirId, temp_scope_id: hir.ItemLocalId, span: Span, res: Res): ExprKind<tcx> {
        let self = this;
        if (res instanceof Binding) return self.convert_var(res.id);
        if (!(res instanceof Definition)) throw SyntaxError();
        if (res.kind === "Fn" || res.kind === "AssocFn") {
            let user_ty = self.user_args_applied_to_res(hir_id, res);
            return ExprKind.ZstLiteral({ user_ty });
        }
        throw SyntaxError();
    }

    convert_var(var_hir_id: hir.HirId): ExprKind<tcx> {
        return ExprKind.VarRef({ id: LocalVarId(var_hir_id) });
    }
}

${tables}`;
}

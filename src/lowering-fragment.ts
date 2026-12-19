import {lowerOperationArms,lowerOperations} from "./lower-operation";
import {lowerTypes} from "./lower-ty";
import {resolve} from "node:path";
import {groups,item,parts,top} from "./fragment";
import {rustTokens,groupEnd} from "./rust";
import {macroUses} from "./mbe-fragment";
import {modulePath} from "./modules";
import {checkSimilarity} from "./similarity";

type Tokens=string[];
function check(ok:unknown,t:Tokens):asserts ok {
  if(!ok)throw SyntaxError("不支援的 HIR lowering "+t.slice(0,50).join(" "));
}
function ty(t:Tokens){
  return t.join("").replaceAll("::",".").replaceAll("<'hir>","<hir>")
    .replaceAll(/&'hir(\[?hir\.\w+<hir>\]?)/g,"$hir<$1>").replace("Arc<[Symbol]>","readonly Symbol[]");
}
function expr(t:Tokens){
  check(t.every(v=>/^(?:\w+|::|[&.,:(){}\[\]])$/.test(v)),t);
  return t.join("").replaceAll("::",".").replaceAll("&","").replaceAll(/hir\.(?:ExprField|Expr|Block|Lit|PathSegment|Path|Ty|Stmt)\{/g,"{")
    .replaceAll("segments:self.arena.alloc_from_iter(","segments:self.arena.alloc_from_iter_segments(")
    .replaceAll("args.is_none()","args === None")
    .replaceAll(",",", ").replaceAll(":",": ").replaceAll("{","{ ").replaceAll("}"," }").replaceAll(/, +\}/g," }").replaceAll(/, +\)/g,")");
}
function signature(fn:ReturnType<typeof item>){
  const start=top(fn.head,"("),end=groupEnd(fn.head,start);
  const args=parts(fn.head.slice(start+1,end-1));
  const receiver=args.shift()?.join("");
  check((receiver==="&mutself" || receiver==="&self") && fn.head[end]==="->",fn.head);
  return "    "+fn.head[start-1]+"("+args.map(p=>p[0]+": "+ty(p.slice(2))).join(", ")+"): "+ty(fn.head.slice(end+1))+" {";
}
function method(fn:ReturnType<typeof item>){
  const {body}=fn;
  const out=[signature(fn),"        let self = this;"];
  const statements=parts(body,";");
  for(const stmt of statements.slice(0,-1)){
    check(stmt[0]==="let" && stmt[2]==="=",stmt);
    out.push("        let "+stmt[1]+" = "+expr(stmt.slice(3))+";");
  }
  out.push("        return "+expr(statements.at(-1)!)+";","    }","");
  return out;
}

function lowerExpressions(body:Tokens,source:string[]){
  const many=item(body,"fn","lower_exprs"),one=item(body,"fn","lower_expr"),mut=item(body,"fn","lower_expr_mut");
  check(many.body.join("")==="self.arena.alloc_from_iter(exprs.iter().map(|x|self.lower_expr_mut(x)))",many.body);
  check(one.body.join("")==="self.arena.alloc(self.lower_expr_mut(e))",one.body);
  const b=mut.body,begin=b.indexOf("expr_hir_id")-1,match=top(b,"{",begin),end=groupEnd(b,match);
  check(b.slice(0,top(b,";")+1).join("")==="letmutspan=self.lower_span(e.span);" &&
    b.slice(begin,match+1).join("")==="letexpr_hir_id=self.lower_node_id(e.id);self.lower_attrs(expr_hir_id,&e.attrs,e.span,AstTarget::Expression(e));letkind=match&e.kind{" &&
    b.slice(end).join("")===";hir::Expr{hir_id:expr_hir_id,kind,span}",b);
  function arm(tag:string){
    const i=top(b,tag,match+1),start=top(b,"=>",i)+1;
    check(i>match && i<end && b[i-2]==="ExprKind",b.slice(i-2,i+4));
    const stop=b[start]==="{"?groupEnd(b,start):top(b,",",start)+1;
    return b.slice(i-2,stop);
  }
  const block=arm("Block");
  check(block.join("")==="ExprKind::Block(blk,opt_label)=>{letblock_hir_id=self.lower_node_id(blk.id);letopt_label=self.lower_label(*opt_label,blk.id,block_hir_id);lethir_block=self.arena.alloc(self.lower_block_noalloc(block_hir_id,blk,opt_label.is_some(),));hir::ExprKind::Block(hir_block,opt_label)}",block);
  const call=arm("Call"),path=arm("Path"),fmt=arm("FormatArgs");
  const ordinary=[...call.slice(0,call.indexOf("if")),...call.slice(call.indexOf("else")+2,-1)];
  check(ordinary.join("")==="ExprKind::Call(f,args)=>{letf=self.lower_expr(f);hir::ExprKind::Call(f,self.lower_exprs(args))}",ordinary);
  check(path.join("")==="ExprKind::Path(qself,path)=>{letqpath=self.lower_qpath(e.id,qself,path,ParamMode::Optional,AllowReturnTypeNotation::No,ImplTraitContext::Disallowed(ImplTraitPosition::Path),None,);hir::ExprKind::Path(qpath)}",path);
  check(fmt.join("")==="ExprKind::FormatArgs(fmt)=>self.lower_format_args(e.span,fmt),",fmt);
  const ops=lowerOperationArms(b,begin);
  source.push(many.tokens.join(" "),one.tokens.join(" "),[...mut.head,"{",...b.slice(0,top(b,";")+1),...ops.paren,...b.slice(begin,match+1),...ordinary,...ops.tuple,...ops.binary,...block,...ops.assign,...path,...fmt,...b.slice(end-1),"}"].join(" "));
  return [`    abstract lower_format_args(sp: Span, fmt: FormatArgs): hir.ExprKind<hir>;

    lower_exprs(exprs: Expr[]): $hir<[hir.Expr<hir>]> {
        let self = this;
        if (!Array.isArray(exprs)) throw TypeError();
        return self.arena.alloc_from_iter(exprs.map(x => self.lower_expr_mut(x)));
    }

    lower_expr(e: Expr): $hir<hir.Expr<hir>> {
        let self = this;
        return self.arena.alloc(self.lower_expr_mut(e));
    }

    lower_expr_mut(e: Expr): hir.Expr<hir> {
        let self = this;
        if (!(e instanceof ast.Expr)) throw TypeError();
        let span = self.lower_span(e.span);
        if (e.attrs.length) throw SyntaxError();
        if (e.kind.tag === "Paren") {
            let ex = self.lower_expr_mut(e.kind.inner);
            if (Span.contains(e.span, ex.span)) {
                ex.span = self.lower_span(Span.with_ctxt(e.span, Span.ctxt(ex.span)));
            }
            return ex;
        }
        let expr_hir_id = self.lower_node_id(e.id);
        let kind;
        switch (e.kind.tag) {
            case "Call": {
                let f = self.lower_expr(e.kind.fun);
                kind = hir.ExprKind.Call(f, self.lower_exprs(e.kind.args));
                break;
            }
            case "Tup":
                kind = hir.ExprKind.Tup(self.lower_exprs(e.kind.args));
                break;
            case "Binary": {
                let binop = self.lower_binop(e.kind.one);
                let lhs = self.lower_expr(e.kind.two);
                let rhs = self.lower_expr(e.kind.three);
                kind = hir.ExprKind.Binary(binop, lhs, rhs);
                break;
            }
            case "Unary": {
                let op = self.lower_unop(e.kind.op);
                let ohs = self.lower_expr(e.kind.operand);
                kind = hir.ExprKind.Unary(op, ohs);
                break;
            }
            case "Lit":
                kind = hir.ExprKind.Lit(self.lower_lit(e.kind.lit, e.span));
                break;
            case "Block": {
                let blk = e.kind.first;
                let block_hir_id = self.lower_node_id(blk.id);
                let opt_label = e.kind.second;
                if (opt_label) throw SyntaxError();
                let hir_block = self.arena.alloc(self.lower_block_noalloc(block_hir_id, blk, opt_label !== None));
                kind = hir.ExprKind.Block(hir_block, opt_label);
                break;
            }
            case "Assign":
                kind = self.lower_expr_assign(e.kind.two, e.kind.three, e.kind.eq, e.span);
                break;
            case "AssignOp":
                kind = hir.ExprKind.AssignOp(
                    self.lower_assign_op(e.kind.one),
                    self.lower_expr(e.kind.two),
                    self.lower_expr(e.kind.three),
                );
                break;
            case "Path": {
                let qpath = self.lower_qpath(
                    e.id, e.kind.first, e.kind.second, ParamMode.Optional, AllowReturnTypeNotation.No,
                    ImplTraitContext.Disallowed(ImplTraitPosition.Path), None,
                );
                kind = hir.ExprKind.Path(qpath);
                break;
            }
            case "FormatArgs":
                kind = self.lower_format_args(e.span, e.kind.fmt);
                break;
            default: throw SyntaxError();
        }
        return { hir_id: expr_hir_id, kind, span };
    }
`];
}

export async function loweringFragment(kind:"lib"|"expr",input?:string){
  const path="rustc_ast_lowering/src/"+kind,file=resolve(import.meta.dir,"../compiler",path+".rs"),target=resolve(import.meta.dir,"../output",path+".partial.ts");
  const t=rustTokens(input??await Bun.file(file).text()),lib=kind==="lib";
  const names=lib?["LangItem","Res","LocalDefId","HirId","TyCtxt","Ident","Span","DesugaringKind","Symbol"]:["LangItem","Res","Ident","Span","Symbol","ByteSymbol","LoweringContext","hir"];
  const source=macroUses(t,names);
  const imports=lib?"Binding, hir, $hir, Span, LocalDefId, HirId, TyCtxt, LangItem, Res, Ident, Option, None, Some, bool, assert_ne, Symbol, DesugaringKind, mark_with_reason, with_parent, NodeId, DUMMY_NODE_ID, PartialRes, UnsafeSource, assert_eq, Block, BlockContext, PathContext, Ty, QSelf, Path, ParamMode, ImplTraitContext, AllowReturnTypeNotation":"hir, $hir, ast, Span, Symbol, ByteSymbol, LangItem, Res, Ident, None, Expr, FormatArgs, ParamMode, AllowReturnTypeNotation, ImplTraitContext, ImplTraitPosition, LitKind, token, UnOp, BinOp, AssignOp, respan";
  const out=['import { '+imports+' } from "'+modulePath(target,resolve(import.meta.dir,"lowering"))+'";',""];
  const impl=groups(t,"impl","LoweringContext").find(v=>v.head.join("")==="impl<'hir>LoweringContext<'_,'hir>")!;
  if(lib){
    const lower=item(t,"impl","SpanLowerer"),def=item(t,"struct","SpanLowerer");
    const fn=item(lower.body,"fn","lower");
    check(fn.body.join("")==="ifself.is_incremental{span.with_parent(Some(self.def_id))}else{span}",fn.body);
    const owner=item(t,"impl","PerOwnerLoweringState"),id=item(owner.body,"fn","owner_id"),init=item(owner.body,"fn","new");
    const i=init.body.indexOf("item_local_id_counter"),j=top(init.body,",",i);
    check(id.body.join("")==="hir::OwnerId{def_id:self.owner.def_id}" && init.body.slice(i,j).join("")==="item_local_id_counter:hir::ItemLocalId::new(1)",init.body.slice(i,j));
    // The resolver supplies the current owner. Retain only the fields used by expression lowering.
    const state=item(t,"struct","PerOwnerLoweringState"),context=item(t,"struct","LoweringContext");
    const selected=(body:Tokens,names:string[])=>names.map(name=>{
      const at=top(body,name);
      check(body[at+1]===":",body.slice(at));
      let end=at+2,depth=0;
      while(end<body.length){
        if(body[end]==="<")depth++;
        if(body[end]===">")depth--;
        if(!depth && body[end]===",")break;
        end++;
      }
      return body.slice(at,end+1).join(" ");
    }).join(" ");
    source.push(state.head.join(" ")+" { "+selected(state.body,["owner","attrs","bodies","item_local_id_counter","ident_and_label_to_local_id"])+" }");
    source.push(owner.head.join(" ")+" { "+id.tokens.join(" ")+" }",def.tokens.join(" "),lower.tokens.join(" "),context.head.join(" ")+" { "+selected(context.body,["tcx","curr_owner","arena","coroutine_kind","task_context"])+" }");
    out.push("class PerOwnerLoweringState<hir> {","    readonly bodies: {local_id: hir.ItemLocalId, body: hir.Body<hir>}[] = [];","    readonly attrs = new Map<number, readonly unknown[]>();","    item_local_id_counter = new hir.ItemLocalId("+init.body[i+8]+");",
      "    readonly ident_and_label_to_local_id = new Map<NodeId, hir.ItemLocalId>();","    constructor(readonly owner: hir.OwnerId) {}","    owner_id(): hir.OwnerId { return { def_id: this.owner.def_id }; }","}","",
      "class SpanLowerer {","    constructor(readonly is_incremental: bool, readonly def_id: LocalDefId) {}",
      "    lower(span: Span): Span {","        return this.is_incremental ? with_parent(span, this.def_id) : span;","    }","}","");
  }else out.push('import { LoweringContext as Base } from "./block.partial";',"");
  source.push(impl.head.join(" ")+" {");
  out.push("export "+(lib?"":"abstract ")+"class LoweringContext<hir>"+(lib?"":" extends Base<hir>")+" {");
  if(lib){
    out.push("    readonly curr_owner: PerOwnerLoweringState<hir>;","    coroutine_kind: Option<never> = None;","    task_context: Option<HirId> = None;","    readonly arena: hir.Arena;",
      "    constructor(readonly tcx: TyCtxt, owner: hir.OwnerId) {","        this.curr_owner = new PerOwnerLoweringState(owner);","        this.arena = tcx.hir_arena;","    }","");
  }
  if(!lib){
    out.push(...lowerExpressions(impl.body,source));
    lowerOperations(impl.body,source,out);
  }
  else lowerTypes(impl.body,source,out);
  const methods=lib?["next_id","alias_attrs","lower_unsafe_source","lower_node_id","get_partial_res","expect_full_res","make_lang_item_qpath","make_lang_item_path","mark_span_with_reason","span_lowerer","lower_span","lower_ident","ty","ty_tup","stmt","stmt_expr","block_expr","block_all","lower_block_expr"]
    :["expr_unit","expr_str","expr_byte_str","expr_call_mut","expr_call","expr_call_lang_item_fn_mut","expr_call_lang_item_fn","expr_lang_item_path","expr_lang_item_type_relative","expr_block","block_expr_block","expr","expr_field"];
  for(const name of methods){
    const fn=item(impl.body,"fn",name),raw=fn.body.join("");
    if(name==="lower_node_id"){
      const prefix=fn.body.slice(0,top(fn.body,"if"));
      check(prefix.join("")==="assert_ne!(ast_node_id,DUMMY_NODE_ID);letowner=self.curr_owner.owner_id();letlocal_id=self.curr_owner.item_local_id_counter;assert_ne!(local_id,hir::ItemLocalId::ZERO);self.curr_owner.item_local_id_counter.increment_by(1);lethir_id=HirId{owner,local_id};" && fn.body.at(-1)==="hir_id",prefix);
      source.push([...fn.head,"{",...prefix,"hir_id","}"].join(" "));
      out.push(signature(fn),"        let self = this;","        assert_ne(ast_node_id, DUMMY_NODE_ID);",
        "        let owner = self.curr_owner.owner_id();","        let local_id = self.curr_owner.item_local_id_counter;",
        "        assert_ne(local_id.index(), hir.ItemLocalId.ZERO.index());",
        "        self.curr_owner.item_local_id_counter = new hir.ItemLocalId(local_id.index() + 1);",
        "        let hir_id = { owner, local_id };","        return hir_id;","    }","");
      continue;
    }
    if(name==="get_partial_res"){
      check(raw.endsWith("None=>self.resolver.partial_res_map.get(&id).copied(),}"),fn.body);
      source.push([...fn.head,"{",...fn.body.slice(fn.body.indexOf("None")+2,-2),"}"].join(" "));
      out.push(signature(fn),"        let self = this;","        return self.tcx.partial_res_map.get(id) ?? None;","    }","");
      continue;
    }
    source.push(fn.tokens.join(" "));
    if(name==="lower_block_expr"){
      check(raw==="letblock=self.lower_block(b,false);self.expr_block(block)",fn.body);
      const lines=method(fn);
      lines[0]=lines[0].replace("(b: &Block", "(this: BlockContext<hir>, b: Block");
      out.push(...lines);
    }else if(name==="alias_attrs"){
      check(raw==="assert_eq!(id.owner,self.curr_owner.owner_id());assert_eq!(target_id.owner,self.curr_owner.owner_id());ifletSome(&a)=self.curr_owner.attrs.get(&target_id.local_id){assert!(!a.is_empty());self.curr_owner.attrs.insert(id.local_id,a);}",fn.body);
      out.push(`    alias_attrs(id: HirId, target_id: HirId) {
        let self = this;
        assert_eq(id.owner, self.curr_owner.owner_id());
        assert_eq(target_id.owner, self.curr_owner.owner_id());
        let a = self.curr_owner.attrs.get(target_id.local_id.index());
        if (a) {
            if (!a.length) throw Error();
            self.curr_owner.attrs.set(id.local_id.index(), a);
        }
    }
`);
    }else if(name==="lower_unsafe_source"){
      check(raw==="matchu{CompilerGenerated=>hir::UnsafeSource::CompilerGenerated,UserProvided=>hir::UnsafeSource::UserProvided,}",fn.body);
      out.push(signature(fn),"        return u === UnsafeSource.CompilerGenerated ? hir.UnsafeSource.CompilerGenerated : hir.UnsafeSource.UserProvided;","    }","");
    }else if(name==="expect_full_res"){
      check(raw==="self.get_partial_res(id).map_or(Res::Err,|pr|pr.expect_full_res())",fn.body);
      out.push(signature(fn),"        let self = this;","        return self.get_partial_res(id)?.expect_full_res() ?? Res.Err;","    }","");
    }else if(name==="next_id"){
      check(raw==="letowner=self.curr_owner.owner_id();letlocal_id=self.curr_owner.item_local_id_counter;assert_ne!(local_id,hir::ItemLocalId::ZERO);self.curr_owner.item_local_id_counter.increment_by(1);HirId{owner,local_id}",fn.body);
      out.push(signature(fn),"        let self = this;","        let owner = self.curr_owner.owner_id();",
        "        let local_id = self.curr_owner.item_local_id_counter;","        assert_ne(local_id.index(), hir.ItemLocalId.ZERO.index());",
        "        self.curr_owner.item_local_id_counter = new hir.ItemLocalId(local_id.index() + 1);","        return { owner, local_id };","    }","");
    }else if(name==="span_lowerer"){
      check(raw==="SpanLowerer{is_incremental:self.tcx.sess.opts.incremental.is_some(),def_id:self.curr_owner.owner_id().def_id,}",fn.body);
      out.push(signature(fn),"        let self = this;","        return new SpanLowerer(self.tcx.sess.opts.incremental !== null, self.curr_owner.owner_id().def_id);","    }","");
    }else if(name==="mark_span_with_reason"){
      check(raw==="self.tcx.with_stable_hashing_context(|hcx|{span.mark_with_reason(allow_internal_unstable,reason,self.curr_owner.owner_id().def_id,span.edition(),hcx,)})",fn.body);
      out.push(signature(fn),"        let self = this;","        return mark_with_reason(span, reason, self.curr_owner.owner_id().def_id);","    }","");
    }else out.push(...method(fn));
  }
  source.push("}");
  const ts=[...out,"}",""].join("\n");
  const report=checkSimilarity(path+".rs 片段",source.join("\n"),ts);
  return {target,report,ts};
}
if(import.meta.main){
  for(const kind of ["lib","expr"] as const){
    const {target,report,ts}=await loweringFragment(kind);
    console.log(report);
    await Bun.write(target,ts);
  }
}

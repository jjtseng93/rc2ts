import {LoweringContext} from "../output/rustc_ast_lowering/src/item.partial";
import {TyCtxt,HirId} from "../src/lowering";
import {expr_to_spanned_string} from "../output/rustc_builtin_macros/src/util.partial";
import {ExtCtxt} from "../src/expand";
import {DUMMY_NODE_ID} from "../src/ast";
import {compile_declarative_macro,expand} from "../output/rustc_expand/src/mbe/macro_rules.partial";
import {span,AstFragmentKind} from "../src/rules";
import {Session,CompilerInput,StripTokens,new_parser_from_file} from "../src/interface";
import {Parser,Edition,token,exp} from "../src/quoted";
import {Crate,Expr,PathSegment,Stmt,MacCall} from "../output/rustc_ast/src/ast.partial";
import {parse} from "../output/rustc_interface/src/passes.partial";
import {expand_format_args,expand_format_args_nl,parse_args} from "../output/rustc_builtin_macros/src/format.partial";

const [,,path,inputPath,mode]=process.argv;
const file=String(path??"examples/rules.rs");
const sess=new Session({input:CompilerInput.File(file)});
const p=await new_parser_from_file(sess.psess,file,StripTokens.Nothing,null);
if(!(p instanceof Parser) || p.parse_ident().name!=="macro_rules" || !p.eat(exp.Bang))throw Error("macro");
const ident=p.parse_ident();
const body=p.parse_delim_args();
if(body.need_semicolon()&&!p.eat(exp.Semi))throw Error("semi");
if(p.token.kind!==token.Eof)throw Error("eof");
const expander=compile_declarative_macro(sess,null,{body,macro_rules:true,eii_declaration:null},ident,span(body.dspan),DUMMY_NODE_ID,Edition.Edition2024);
const code=new Session({input:CompilerInput.File(String(inputPath??"examples/forward.rs"))});
const krate=await parse(code);
if(!(krate instanceof Crate))throw Error("crate");
let ownerIndex=0,nodeIndex=0;
for(const item of krate.items){
  const fn_id=HirId.make_owner({local_def_index:++ownerIndex});
  const lowering=new LoweringContext(new TyCtxt(),fn_id.owner);
  const block=item.kind.item.body;
  if(!block)throw Error("body");
  block.id=++nodeIndex;
  const expandedStmts:Stmt[]=[];
  for(const stmt of block.stmts){
    if(!(stmt instanceof Stmt) || stmt.kind.tag!=="MacCall" || !stmt.kind.data)throw Error("stmt");
    const call=stmt.kind.data.mac;
    const segments=call.path.segments;
    const last=segments[segments.length-1];
    if(!(last instanceof PathSegment) || last.ident.name!==expander.name.name)throw Error("name");
    const cx=new ExtCtxt(code,{id:1,lint_node_id:DUMMY_NODE_ID,is_trailing_mac:false});
    const result=expand(expander,cx,call.span(),call.args.tokens);
    const fragment=result.make(AstFragmentKind.Stmts);
    if(fragment.tag!=="Stmts")throw Error("fragment");
    for(const outer of fragment.stmts){
      if(!(outer instanceof Stmt))throw Error("outer");
      if(outer.kind.tag==="MacCall"){
        console.log(outer.kind.data.mac.path.segments[0].ident.name);
        continue;
      }
      if(outer.kind.tag!=="Expr" || outer.kind.expr.kind.tag!=="Block")throw Error("block");
      outer.id=++nodeIndex;
      outer.kind.expr.id=++nodeIndex;
      const block=outer.kind.expr.kind.first;
      block.id=++nodeIndex;
      if(stmt.has_trailing_semicolon())outer.add_trailing_semicolon();
      let complete=true;
      for(const statement of block.stmts){
        if(!(statement instanceof Stmt))throw Error("stmt");
        if(statement.kind.tag==="MacCall"){
          complete=false;
          console.log(statement.kind.data.mac.path.segments[0].ident.name);
          continue;
        }
        if(statement.kind.tag!=="Semi")throw Error("semi");
        statement.id=++nodeIndex;
        const kind=statement.kind.expr.kind;
        if(kind.tag!=="Call" || kind.fun.kind.tag!=="Path")throw Error("call");
        statement.kind.expr.id=++nodeIndex;
        kind.fun.id=++nodeIndex;
        for(const segment of kind.fun.kind.second.segments)segment.id=++nodeIndex;
        if(!Array.isArray(kind.args))throw Error("args");
        for(let i=0;i<kind.args.length;i++){
          const arg=kind.args[i];
          if(!(arg instanceof Expr)||arg.kind.tag!=="MacCall")throw Error("arg");
          const mac=arg.kind.mac;
          if(!(mac instanceof MacCall))throw Error("mac");
          for(const segment of mac.path.segments)console.log(segment.ident.name);
          if(mode==="--parse-only"){
            const input=parse_args(cx,mac.span(),mac.args.tokens);
            if(!input.is_direct_literal)throw Error("literal");
            console.log(expr_to_spanned_string(cx,input.fmtstr,"format argument must be a string literal").symbol);
            for(const item of input.args.all_args())console.log(item.kind.tag,item.original_span.lo,item.original_span.hi);
            continue;
          }
          const name=mac.path.segments[mac.path.segments.length-1].ident.name;
          if(name!=="format_args_nl" && name!=="format_args" && name!=="const_format_args")throw Error("format");
          const expanded=name==="format_args_nl"
            ?expand_format_args_nl(cx,mac.span(),mac.args.tokens)
            :expand_format_args(cx,mac.span(),mac.args.tokens);
          const expr=expanded.make_expr();
          if(!(expr instanceof Expr) || expr.kind.tag!=="FormatArgs")throw Error("format expression");
          kind.args.splice(i,1,expr);
          expr.id=++nodeIndex;
        }
      }
      if(complete)expandedStmts.push(outer);
    }
  }
  if(mode==="--parse-only" || !expandedStmts.length)continue;
  block.stmts=expandedStmts;
  const fn=item.kind.item;
  const id=lowering.lower_maybe_coroutine_body(fn.sig.span,item.span,fn_id,fn.sig.decl,
    fn.sig.header.coroutine_marker,block,[],fn.contract);
  let entry;
  for(const b of lowering.curr_owner.bodies){
    if(b.local_id.index()===id.hir_id.local_id.index())entry=b;
  }
  if(!entry || entry.body.value.kind.tag!=="Block")throw Error("HIR body");
  const main=entry.body.value.kind.block;
  const expressions=[];
  for(const stmt of main.stmts){
    if(stmt.kind.tag!=="Semi" && stmt.kind.tag!=="Expr")throw Error("HIR statement");
    expressions.push(stmt.kind.statement);
  }
  if(main.expr)expressions.push(main.expr);
  for(const expression of expressions){
    const outer=expression.kind;
    if(outer.tag!=="Block")throw Error("HIR block");
    for(const inner of outer.block.stmts){
      if(inner.kind.tag!=="Semi")throw Error("HIR semi");
      const callHIR=inner.kind.statement.kind;
      if(callHIR.tag!=="Call" || callHIR.callee.kind.tag!=="Path")throw Error("outer call");
      const target=callHIR.callee.kind.path;
      if(target.tag!=="Resolved")throw Error("outer path");
      for(const segment of target.resolved.segments)console.log(segment.ident.name);
      for(const arg of callHIR.args){
        const lowered=arg.kind;
        if(lowered.tag!=="Call" || lowered.callee.kind.tag!=="Path")throw Error("HIR call");
        const path=lowered.callee.kind.path;
        if(path.tag!=="TypeRelative" || path.ty.kind.tag!=="Path")throw Error("HIR path");
        const base=path.ty.kind.path;
        if(base.tag!=="Resolved")throw Error("HIR type");
        const resolved=base.resolved;
        const res=resolved.res;
        if(res.tag!=="Def")throw Error("HIR type");
        console.log(String(res.id),String(path.segment.ident.name));
        if(!Array.isArray(lowered.args))throw Error();
        for(const param of lowered.args){
          if(param.kind.tag!=="Lit")throw Error("HIR argument");
          console.log(String(param.kind.literal.node.first));
        }
      }
    }
  }
}

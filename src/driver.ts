import {functionItem} from "./ast";
import {Decl,Parameter} from "./parse-element";
import {Signature,scalarType} from "./scalar";
import {Definition} from "./lowering";
import {PatternSource,LateResolutionVisitor} from "../output/rustc_resolve/src/late.partial";
import {Resolver} from "./late";
import {RealFileLoader} from "../output/rustc_span/src/source_map.partial";
import {bindMacroPath,builtinMacro,macroDefinition,forwardedMacro} from "./macro-resolver";
import {LoweringContext} from "../output/rustc_ast_lowering/src/item.partial";
import {TyCtxt,HirId} from "./lowering";
import {expr_to_spanned_string} from "../output/rustc_builtin_macros/src/util.partial";
import {ExtCtxt} from "./expand";
import {DUMMY_NODE_ID} from "./ast";
import {compile_declarative_macro,expand} from "../output/rustc_expand/src/mbe/macro_rules.partial";
import {span,AstFragmentKind} from "./rules";
import {Session,CompilerInput,StripTokens,new_parser_from_source_str} from "./interface";
import {Parser,Edition,token,exp} from "./quoted";
import {type Block,Ty,Crate,Expr,PathSegment,Stmt,MacCall} from "../output/rustc_ast/src/ast.partial";
import {parse} from "../output/rustc_interface/src/passes.partial";
import {expand_format_args,expand_format_args_nl,parse_args} from "../output/rustc_builtin_macros/src/format.partial";

import type {Body,BodyId} from "../output/rustc_hir/src/hir.partial";

export type LoweredFunction={signatures?:Map<string,Signature>,name:string,id:BodyId,body:Body<unknown>};
export class LoweredCrate {
  readonly functions:LoweredFunction[]=[];
}

// An explicit macro file is used only by the macro expansion probes.
export async function lowerCrate(input:string,macroFile?:string,mode?:string){
  const code=new Session({input:CompilerInput.File(input)});
  const krate=await parse(code);
  const custom=macroFile===undefined?"":await new RealFileLoader().read_file(macroFile);
  return lowerParsed(code,krate,macroFile,custom,mode);
}

export function lowerParsed(code:Session,krate:Crate,macroFile?:string,custom="",mode?:string){
  const output=new LoweredCrate();
  const standard=macroFile===undefined;
  function compileMacro(name:string){
    const source=standard?macroDefinition(name):custom;
    const filename=standard?"std::"+name:macroFile!;
    const sess=new Session({input:CompilerInput.Str(filename,source)});
    const p=new_parser_from_source_str(sess.psess,filename,source,StripTokens.Nothing);
    if(!(p instanceof Parser) || p.parse_ident().name!=="macro_rules" || !p.eat(exp.Bang))throw Error("macro");
    const ident=p.parse_ident();
    const body=p.parse_delim_args();
    if(body.need_semicolon()&&!p.eat(exp.Semi))throw Error("semi");
    if(p.token.kind!==token.Eof)throw Error("eof");
    return compile_declarative_macro(sess,null,{body,macro_rules:true,eii_declaration:null},ident,span(body.dspan),DUMMY_NODE_ID,Edition.Edition2024);
  }
  if(!(krate instanceof Crate))throw Error("crate");
  const signatures=new Map<string,Signature>();
  for(const reader of code.files.dispatch.readers.values()){
    signatures.set("crate::"+reader.symbol,new Signature(["usize",reader.result],reader.result));
  }
  for(const [name,sig] of code.files.dispatch.fileCalls){
    signatures.set("crate::"+name,new Signature(sig.inputs,sig.output));
  }
  function scalar(ty:Ty,allowUnit=false){
    if(!(ty instanceof Ty))throw TypeError("invalid scalar type");
    const kind=ty.kind;
    if(allowUnit && kind.tag==="Tup" && !kind.arg.length)return "()";
    if(kind.tag==="Path" && kind.second.segments.length===1){
      const name=kind.second.segments[0].ident.name;
      const prefix=code.files.dispatch.filePrefix;
      if(prefix&&name===prefix+"str")return "&str";
      if(scalarType(name).width)return name;
    }
    throw SyntaxError("expected scalar type at byte "+ty.span.lo);
  }
  for(const item of krate.items){
    const {ident,sig}=functionItem(item.kind);
    if(!(sig.decl instanceof Decl))throw TypeError();
    const ret=sig.decl.output;
    const output=ret.tag==="Default"?"()":scalar(ret.ret,true);
    const name="crate::"+ident.name;
    if(signatures.has(name))throw SyntaxError("E0428: duplicate function "+ident.name);
    const inputs:string[]=[];
    if(!Array.isArray(sig.decl.inputs))throw TypeError();
    for(const param of sig.decl.inputs){
      if(!(param instanceof Parameter))throw TypeError();
      inputs.push(scalar(param.ty));
    }
    signatures.set(name,new Signature(inputs,output));
  }
  let ownerIndex=0,nodeIndex=0;
  for(const item of krate.items){
    const fn_id=HirId.make_owner({local_def_index:++ownerIndex});
    const lowering=new LoweringContext(new TyCtxt(),fn_id.owner);
    const fn=functionItem(item.kind);
    const block=fn.body;
    if(!block)throw Error("body");
    function expandNested(expr:Expr){
      if(!(expr instanceof Expr))throw TypeError("expected AST expression");
      const k=expr.kind;
      switch(k.tag){
        case "Block":expandBlock(k.first);break;
        case "Binary":case "Assign":case "AssignOp":expandNested(k.two);expandNested(k.three);break;
        case "Paren":expandNested(k.inner);break;
        case "Unary":expandNested(k.operand);break;
        case "Call":case "Tup":for(let i=0;i<k.args.length;i++)expandNested(k.args[i]);break;
      }
    }
    function expandBlock(block:Block){
      block.id=++nodeIndex;
      const expandedStmts:Stmt[]=[];
      for(const stmt of block.stmts){
        if(!(stmt instanceof Stmt))throw Error("stmt");
        if(stmt.kind.tag!=="MacCall"){
          const kind=stmt.kind;
          if(kind.tag==="Expr" || kind.tag==="Semi")expandNested(kind.expr);
          if(kind.tag==="Let" && kind.local.kind.tag==="Init")expandNested(kind.local.kind.init);
          expandedStmts.push(stmt);
          continue;
        }
        const call=stmt.kind.data.mac;
        const segments=call.path.segments;
        const last=segments[segments.length-1];
        if(!(last instanceof PathSegment) || (standard && segments.length!==1))throw Error("name");
        const expander=compileMacro(last.ident.name);
        if(last.ident.name!==expander.name.name)throw Error("name");
        const cx=new ExtCtxt(code,{id:1,lint_node_id:DUMMY_NODE_ID,is_trailing_mac:false});
        const result=expand(expander,cx,call.span(),call.args.tokens);
        let fragment=result.make(AstFragmentKind.Stmts);
        if(fragment.tag!=="Stmts")throw Error("fragment");
        if(standard && fragment.stmts.length===1){
          const first=fragment.stmts[0];
          if(first instanceof Stmt && first.kind.tag==="MacCall"){
            const forwarded=first.kind.data.mac;
            const nested=compileMacro(forwardedMacro(forwarded.path));
            fragment=expand(nested,cx,forwarded.span(),forwarded.args.tokens).make(AstFragmentKind.Stmts);
            if(fragment.tag!=="Stmts")throw Error("forwarded fragment");
          }
        }
        for(const outer of fragment.stmts){
          if(!(outer instanceof Stmt))throw Error("outer");
          if(outer.kind.tag==="MacCall"){
            if(standard)throw SyntaxError("unexpanded macro");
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
              if(standard)throw SyntaxError("unexpanded inner macro");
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
            if(standard)bindMacroPath(lowering.tcx,kind.fun.id,kind.fun.kind.second);
            if(!Array.isArray(kind.args))throw Error("args");
            for(let i=0;i<kind.args.length;i++){
              const arg=kind.args[i];
              if(!(arg instanceof Expr)||arg.kind.tag!=="MacCall")throw Error("arg");
              const mac=arg.kind.mac;
              if(!(mac instanceof MacCall))throw Error("mac");
              if(!standard)for(const segment of mac.path.segments)console.log(segment.ident.name);
              if(mode==="--parse-only"){
                const input=parse_args(cx,mac.span(),mac.args.tokens);
                if(!input.is_direct_literal)throw Error("literal");
                console.log(expr_to_spanned_string(cx,input.fmtstr,"format argument must be a string literal").symbol);
                for(const item of input.args.all_args())console.log(item.kind.tag,item.original_span.lo,item.original_span.hi);
                continue;
              }
              const name=standard?builtinMacro(mac.path):mac.path.segments[mac.path.segments.length-1].ident.name;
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
      block.stmts=expandedStmts;
    }
    expandBlock(block);
    if(mode==="--parse-only" || (!standard && !block.stmts.length))continue;
    if(standard){
      const resolver=new Resolver(lowering.tcx,nodeIndex);
      const visitor=new LateResolutionVisitor(resolver);
      const scope=visitor.ribs[0].last_mut().bindings;
      for(const id of ["$if","$while","$loop","$return","$break","$continue","$unreachable"])scope.map.set(id,new Definition("Fn",id));
      for(const name of code.files.dispatch.readers.keys())scope.map.set(name,new Definition("Fn","crate::"+name));
      for(const name of code.files.dispatch.fileCalls.keys())scope.map.set(name,new Definition("Fn","crate::"+name));
      for(const sibling of krate.items){
        const name=functionItem(sibling.kind).ident.name;
        scope.map.set(name,new Definition("Fn","crate::"+name));
      }
      const names=new Set<string>();
      const decl=fn.sig.decl;
      if(!(decl instanceof Decl))throw TypeError();
      const inputs=decl.inputs;
      if(!Array.isArray(inputs))throw TypeError();
      for(const param of inputs){
        if(!(param instanceof Parameter))throw TypeError();
        param.id=++resolver.nodeIndex;
        param.pat.id=++resolver.nodeIndex;
        if(param.pat.kind.tag==="Ident"){
          const name=param.pat.kind.ident.name;
          if(names.has(name))throw SyntaxError("E0415: duplicate parameter "+name);
          names.add(name);
        }
        visitor.resolve_pattern_top(param.pat,PatternSource.FnParam);
      }
      visitor.visit_block(block);
      nodeIndex=resolver.nodeIndex;
    }
    const id=lowering.lower_maybe_coroutine_body(fn.sig.span,item.span,fn_id,fn.sig.decl,
      fn.sig.header.coroutine_marker,block,[],fn.contract);
    let entry;
    for(const b of lowering.curr_owner.bodies){
      if(b.local_id.index()===id.hir_id.local_id.index())entry=b;
    }
    if(!entry || entry.body.value.kind.tag!=="Block")throw Error("HIR body");
    output.functions.push({signatures,name:fn.ident.name,id,body:entry.body});
  }
  return output;
}

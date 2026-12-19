import {Definition} from "../src/lowering";
import {Pair} from "../src/stream";
import {lowerCrate,LoweredCrate} from "../src/driver";

const [,,path,inputPath,mode]=process.argv;
const standard=!!path && !inputPath;
const input=String(standard?path:inputPath??"examples/forward.rs");
const output=await lowerCrate(input,standard?undefined:String(path??"examples/rules.rs"),mode);
if(!(output instanceof LoweredCrate))throw Error("crate");
for(const entry of output.functions){
  if(entry.body.value.kind.tag!=="Block")throw Error("HIR body");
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
      if(standard){
        const res=target.resolved.res;
        if(!(res instanceof Definition) || res.kind!=="Fn")throw Error("unresolved callee");
        console.log(res.id);
      }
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
        if(!(res instanceof Definition))throw Error("HIR type");
        console.log(String(res.id),String(path.segment.ident.name));
        if(!Array.isArray(lowered.args))throw Error();
        for(const param of lowered.args){
          if(!param || !("kind" in param) || !("literal" in param.kind) || param.kind.tag!=="Lit" || !(param.kind.literal.node instanceof Pair))throw Error("HIR argument");
          console.log(String(param.kind.literal.node.first));
        }
      }
    }
  }
}

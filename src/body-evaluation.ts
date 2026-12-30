// A postfix ? introduces statements that exit the enclosing Rust function.
// A preceding sibling must already have run when that happens. Mark only
// those earlier operands whose value would otherwise still be unevaluated
// in the final JS expression. Nested closures have their own return scope.
import type {Expr} from "./body-syntax";
import {ensure} from "./body-inputs";
export class EvaluationOrder{
  private readonly checked=new WeakMap<Expr,boolean>();
  private readonly save=new WeakSet<Expr>();
  beforeExit(x:Expr){return this.save.has(x);}
  private ordered(list:Expr[]){
    let exit=false;
    for(let i=list.length-1;i>=0;i--){
      const arg=list[i];
      if(exit&&arg.kind!=="literal")this.save.add(arg);
      exit=this.exits(arg)||exit;
    }
    return exit;
  }
  exits(x:Expr):boolean{
    const prev=this.checked.get(x);
    if(prev!==undefined)return prev;
    const result=this.visit(x);
    this.checked.set(x,result);
    return result;
  }
  private visit(x:Expr):boolean{
    switch(x.kind){
      case "try":this.exits(x.value);return true;
      case "group":return this.exits(x.inner);
      case "cast":case "unary":case "bind":case "attributed":return this.exits(x.value);
      case "field":return this.exits(x.base);
      case "index":return this.ordered([x.base,x.index]);
      case "binary":{
        if(x.op==="&&"||x.op==="||"){
          const a=this.exits(x.lhs),b=this.exits(x.rhs);
          return a||b;
        }
        if(x.op.endsWith("=")&&!["==","!=","<=",">="].includes(x.op)){
          ensure(!this.exits(x.lhs),"try in assignment place");
          const exit=this.exits(x.rhs);
          if(exit)ensure(x.lhs.kind==="path","try with computed assignment place");
          return exit;
        }
        return this.ordered([x.lhs,x.rhs]);
      }
      case "tuple":case "array":return this.ordered(x.items);
      case "call":return this.ordered(x.callee.kind==="field"?[x.callee.base,...x.args]:x.args);
      case "struct":{
        const fields=x.fields.flatMap(f=>f.value?[f.value]:[]);
        const exit=this.ordered(fields);
        if(exit)ensure(x.fields.length===fields.length&&!x.base,"try with implicit record operands");
        return exit;
      }
      case "range":return this.ordered([...x.start?[x.start]:[],...x.stop?[x.stop]:[]]);
      // Expressions in these constructs have their own statement list or
      // a deferred evaluation rule. They can't exit via this operand.
      default:return false;
    }
  }
}

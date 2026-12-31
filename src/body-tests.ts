// Rust tests are free functions, collected only for a test crate. Keep
// the function callable when imported, and its harness at the entry point.
import type {FnItem} from "./body-declarations";
import {ensure} from "./body-inputs";
import {ident,type BodyValues} from "./body-values";
import type {Row} from "./item-syntax";
import {stringToken} from "./record-code";

const attrs=new Set(["test","ignore","should_panic"]);
type Case={ignore:boolean;panic:boolean;expected?:string};
export class TestFunctions{
  private cases=new Map<FnItem,Case>();
  has(fn:FnItem){return this.cases.has(fn);}
  attribute(fn:FnItem,a:Row){return this.has(fn)&&attrs.has(a[0]);}
  collect(fn:FnItem,space:Pick<BodyValues,"ctx">){
    if(!fn.attrs.some(a=>a[0]==="test"))return;
    ensure(fn.body&&!fn.args.length&&!fn.receiver&&!fn.variadic&&!fn.modifiers.length&&
      !fn.params.length&&!fn.predicates.length&&(!fn.result||fn.result.row.join("")==="()"),
      "test must be a top-level non-generic fn() -> ()");
    const seen=new Set<string>(),c:Case={ignore:false,panic:false};
    for(const a of fn.attrs){
      const [key,next,arg,eq,msg]=a;
      if(!attrs.has(key))continue;
      ensure(!seen.has(key)&&!space.ctx.scope.macro([key]),"duplicate or shadowed test attribute "+key);
      seen.add(key);
      if(key==="test")ensure(a.length===1,"invalid test attribute");
      if(key==="ignore"){
        ensure(a.length===1||a.length===3&&next==="="&&stringToken(arg)!==undefined,"invalid ignore attribute");
        c.ignore=true;
      }
      if(key==="should_panic"){
        c.panic=true;
        if(a.length===1)continue;
        ensure((a.length===6||a.length===7&&a[5]===",")&&next==="("&&arg==="expected"&&eq==="="&&a.at(-1)===")",
          "invalid should_panic attribute");
        c.expected=stringToken(msg);
        ensure(c.expected!==undefined,"expected a panic message");
      }
    }
    this.cases.set(fn,c);
  }
  main(space:Pick<BodyValues,"helper">){
    const calls:Row=[];
    for(const [fn,c] of this.cases){
      if(c.ignore)continue;
      const id=ident(fn.name);
      if(!c.panic){calls.push(id+"();");continue;}
      const message=c.expected===undefined?"":", "+JSON.stringify(c.expected);
      // Direct calls keep a native call site for each distinct test.
      // A successful return is itself a harness failure, never a Rust panic.
      const check=space.helper("expect_panic");
      calls.push("try { "+id+"(); "+check+"(); } catch (e) { "+check+"(e"+message+"); }");
    }
    return calls;
  }
}

import {walk_types,type SpannedTypeVisitor} from "../output/rustc_ty_walk/src/lib";
import type {Span} from "../output/rustc_ty_walk/src/@lib";
import {VisitorResultForControlFlow,VisitorResultForResult,Unit} from "../output/rustc_ast_ir/src/visit";
import {Query,track,item,lines,configure,stopped,aliasReads,type Node} from "./spanned-query";
import {DefKind} from "../output/rustc_hir/src/def.DefKind";
import {ControlFlow,Err} from "../src/compat";

const flow=VisitorResultForControlFlow<number>(),error=VisitorResultForResult<string>();
// Canonicalize the three results at the caller boundary so one visitor
// can process signatures with different return types in a single binary.
const visitor={
  Result:VisitorResultForControlFlow<string|number>(),
  mode:0,
  visit(where:Span,value:Node){
    track(where,value);
    if(this.mode===0)return Unit.branch(Unit.output());
    if(this.mode===1)return flow.branch(where.lo===12?ControlFlow.Break(0):flow.output());
    return error.branch(where.lo===7?Err("中止🦀"):error.output());
  }
} satisfies SpannedTypeVisitor<void,ControlFlow<string|number>,string|number>&{mode:number};
for(const tag of [DefKind.Struct,DefKind.Impl,DefKind.Trait,DefKind.OpaqueTy,DefKind.Fn,DefKind.TyAlias,DefKind.AnonConst,DefKind.Mod]){
  walk_types(new Query(tag),item,visitor);
  console.log(lines.join(","));
  lines.length=0;
}
configure(true,true);
for(const tag of [DefKind.Fn,DefKind.TyAlias,DefKind.AnonConst])walk_types(new Query(tag),item,visitor);
console.log(lines.length,aliasReads,stopped);
configure(false,false);
visitor.mode=1;
const early=walk_types(new Query(DefKind.Fn),item,visitor);
if(typeof early!=="number")throw Error();
console.log(flow.from_branch(early),stopped,lines.join(","));
lines.length=0;
visitor.mode=2;
const tail=walk_types(new Query(DefKind.Const),item,visitor);
if(typeof tail!=="string")throw Error();
const bad=error.from_branch(tail);
console.log(bad.ok?"ok":bad.error,lines.join(","));

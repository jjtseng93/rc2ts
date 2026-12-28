import {walk_types} from "../output/rustc_ty_walk/src/lib";
import {VisitorResultForControlFlow} from "../output/rustc_ast_ir/src/visit";
import {Query,track,item,lines,stopped} from "./spanned-query";
import {DefKind} from "../output/rustc_hir/src/def.DefKind";
import {ControlFlow} from "../src/compat";

const flow=walk_types(new Query(DefKind.Fn),item,{
  Result:VisitorResultForControlFlow<number>(),
  visit(where,value){track(where,value);return where.lo===12?ControlFlow.Break(0):ControlFlow.Continue();}
});
console.log(flow,stopped,lines.join(","));

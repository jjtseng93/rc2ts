import type {Span} from "../output/rustc_ty_walk/src/@lib";
import {walk_types} from "../output/rustc_ty_walk/src/lib";
import {VisitorResultForResult} from "../output/rustc_ast_ir/src/visit";
import {Query,track,item,lines,type Node} from "./spanned-query";
import {DefKind} from "../output/rustc_hir/src/def.DefKind";

const result=VisitorResultForResult<string>();
const fail=result.from_residual("中止🦀"),success=result.output();
const visitor={
  Result:result,
  visit(where:Span,value:Node){track(where,value);return where.lo===7?fail:success;}
};
const bad=walk_types(new Query(DefKind.Const),item,visitor);
console.log(bad.ok?"ok":bad.error,lines.join(","));
console.log(walk_types(new Query(DefKind.Trait),item,visitor).ok,lines.join(","));

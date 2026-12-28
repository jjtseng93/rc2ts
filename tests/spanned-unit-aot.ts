import {walk_types,type SpannedTypeVisitor} from "../output/rustc_ty_walk/src/lib";
import {Unit} from "../output/rustc_ast_ir/src/visit";
import {Query,track,item,lines,stopped} from "./spanned-query";
import {DefKind} from "../output/rustc_hir/src/def.DefKind";

const visitor:SpannedTypeVisitor<void>={Result:Unit,visit:track};
walk_types(new Query(DefKind.Fn),item,visitor);
console.log(stopped,lines.join(","));

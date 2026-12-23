import {LintCheckKind,sym} from "../output/rustc_attr_ir/src/lint";

for(const level of [LintCheckKind.Allow,LintCheckKind.Warn,LintCheckKind.Deny,LintCheckKind.Forbid,LintCheckKind.Expect]){
  console.log(sym(level));
}

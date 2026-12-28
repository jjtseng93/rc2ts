import {Unit,VisitorResultForControlFlow,VisitorResultForResult,walk_list,walk_visitable_list,visit_opt,try_visit} from "../output/rustc_ast_ir/src/visit";

export function verify(){
  const flow=VisitorResultForControlFlow<string>(),result=VisitorResultForResult<string>();
  const branch=flow.branch(flow.from_residual("錯誤🦀"));
  const bad=result.from_branch(branch),ok=result.from_branch(flow.branch(flow.output()));
  if(!ok.ok||bad.ok||bad.error!=="錯誤🦀"||result.branch(ok)!==undefined||
    flow.from_branch(result.branch(result.from_residual("停")))!=="停")throw Error("residual");
  if(!result.output().ok||Unit.branch(Unit.output())!==undefined||Unit.from_branch(undefined)!==undefined)
    throw Error("continue");
  if(!try_visit("ast","node.接收()").includes("ast::visit::VisitorResult::branch(node.接收())")||
    !visit_opt("ast","a+b","讀取","Some(字)",["f(1,2)",'"🦀值"']).includes("(a+b).讀取(x ,f(1,2),\"🦀值\",)")||
    !walk_list("ast","v","visit","items").includes("(v).visit(elem )")||
    !walk_visitable_list("ast","v","items",[]).includes("::rustc_type_ir::TypeVisitable::visit_with(elem, v ,)"))
    throw Error("expansion");
}
if(import.meta.main)verify();

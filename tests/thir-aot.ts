import {Scalar} from "../src/ast";
import {lowerCrate,LoweredCrate} from "../src/driver";
import {TyCtxt} from "../src/thir-cx";
import {thir_body} from "../output/rustc_mir_build/src/thir/cx/mod.partial";

const [,,input]=process.argv;
const krate=await lowerCrate(String(input??"tests/fixtures/hello.rs"));
if(!(krate instanceof LoweredCrate))throw Error("crate");
for(const fn of krate.functions){
  const {thir,expr}=thir_body(new TyCtxt(fn),fn.id.hir_id.owner.def_id);
  console.log(fn.name,expr,thir.blocks.raw.length,thir.stmts.raw.length);
  for(const node of thir.exprs.raw){
    const kind=node.kind;
    if(kind.tag==="Literal"){
      const value=kind.lit.node;
      if(!(value instanceof Scalar))throw TypeError("literal");
      console.log(kind.tag,node.ty,value.first);
    }
    if(kind.tag==="Call")console.log(kind.tag,kind.ty,node.ty,kind.fun,kind.args.length);
  }
}

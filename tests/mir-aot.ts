import {Constant, Move, Argument} from "../src/mir-builder";
import {Builder} from "../output/rustc_mir_build/src/builder/expr/into.partial";
import {lowerCrate,LoweredCrate} from "../src/driver";
import {TyCtxt} from "../src/thir-cx";
import {thir_body} from "../output/rustc_mir_build/src/thir/cx/mod.partial";

const [,,input]=process.argv;
const krate=await lowerCrate(String(input??"tests/fixtures/hello.rs"));
if(!(krate instanceof LoweredCrate))throw Error("crate");
for(const fn of krate.functions){
  const {thir,expr}=thir_body(new TyCtxt(fn),fn.id.hir_id.owner.def_id);
  const mir=new Builder(thir).build(expr);
  console.log(fn.name,mir.basic_blocks.raw.length,mir.local_decls.length);
  for(const bb of mir.basic_blocks.raw){
    const kind=bb.terminator.kind;
    if(kind.tag==="Call" && kind.func instanceof Constant){
      console.log(String(kind.func.data.const_.ty),Number(kind.destination.local),Number(kind.target));
      for(const arg of kind.args){
        if(!(arg instanceof Argument))throw TypeError();
        const op=arg.node;
        if(op instanceof Constant)console.log(String(op.data.const_.value));
        if(op instanceof Move)console.log(String(op.tag),Number(op.data.local));
      }
    }else console.log(kind.tag);
  }
}

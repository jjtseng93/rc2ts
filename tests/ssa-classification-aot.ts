import {analyze,SsaKind,SsaKindImpl} from "../output/rustc_codegen_cranelift/src/analyze";
import {IndexVec,type FunctionCx,type Local,type StatementKind,type Ty} from "../output/rustc_codegen_cranelift/src/analyze.imports";
import {ThinVec,OwnedVec} from "../src/collections";

class Presence{
  constructor(private known:boolean){}
  is_some(){return this.known;}
}
export class Context implements FunctionCx<number>{
  first=0;
  pairs=0;
  mir={
    local_decls:new IndexVec<Local,{ty:Ty<number>}>([{ty:[0]},{ty:[1]},{ty:[2]},{ty:[3]}]),
    basic_blocks:OwnedVec.new<{statements:ThinVec<{kind:StatementKind}>}>(),
  };
  add(list:StatementKind[]){
    const statements=ThinVec.new<{kind:StatementKind}>();
    for(const kind of list)statements.push({kind});
    this.mir.basic_blocks.push({statements});
  }
  clif_type(ty:Ty<number>){this.first++;return new Presence(ty[0]===0);}
  clif_pair_type(ty:Ty<number>){this.pairs++;return new Presence(ty[0]===1);}
}

export function verify(){
  const fx=new Context();
  fx.add([{tag:"Nop"},
    {tag:"Assign",pair:[{local:1},{tag:"Ref",place:{local:0}}]},
    {tag:"Assign",pair:[{local:0},{tag:"Use"}]}]);
  fx.add([{tag:"Assign",pair:[{local:1},{tag:"RawPtr",place:{local:3}}]},
    {tag:"Assign",pair:[{local:2},{tag:"Ref",place:{local:0}}]}]);
  const flags=analyze(fx);
  if(flags.raw.join()!=="0,1,1,0")throw Error("wrong local");
  if(SsaKindImpl.is_ssa(SsaKind.NotSsa,fx,[0])||
    !SsaKindImpl.is_ssa(SsaKind.MaybeSsa,fx,[0])||
    !SsaKindImpl.is_ssa(SsaKind.MaybeSsa,fx,[1])||
    SsaKindImpl.is_ssa(SsaKind.MaybeSsa,fx,[2]))throw Error("layout");
  return flags.raw.join()+"/"+fx.first+"/"+fx.pairs;
}

if(import.meta.main)console.log(verify());

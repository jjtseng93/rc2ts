import {add_args_header_comment,add_arg_comment,add_locals_header_comment,add_local_place_comments} from "../output/rustc_codegen_cranelift/src/abi/comments";
import type {CPlace,FunctionCx,TyAndLayout,PassMode} from "../output/rustc_codegen_cranelift/src/abi/@comments";
import {Align,Size} from "../output/rustc_abi/src/lib.scalars";
class DebugTy { debug(){return "🌕";} }
class DebugPass implements PassMode { constructor(readonly enabled:boolean){} debug(){if(!this.enabled)throw Error("disabled");return "Ignore";} }
export function render(enabled:boolean,params:number[],local:number|null,field:number|null,extra:string){
  const lines:string[]=[];
  const fx:FunctionCx={clif_comments:{enabled(){return enabled;}},add_global_comment(line){lines.push(line);}};
  const layout:TyAndLayout<1>={ty:new DebugTy(),layout:{size:Size.from_bytes(42n),align:Align.FOUR}};
  const place:CPlace<1>={layout(){if(!enabled)throw Error("disabled");return layout;},debug_comment(){return ["addr",extra];}};
  const mode:PassMode=new DebugPass(enabled);
  add_args_header_comment(fx);
  add_arg_comment(fx,"arg",local,field,params,mode,layout);
  add_locals_header_comment(fx);
  add_local_place_comments(fx,place,0);
  return lines;
}
if(import.meta.main){
  for(const values of [[],[1],[2,3],[4,5,6]])console.log(render(true,values,0,0,"🧵").join("\n"));
}

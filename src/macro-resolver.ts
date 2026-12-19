import sysroot from "../output/@deps/sysroot-std/macros.data";
import {Definition,PartialRes,type TyCtxt} from "./lowering";
import type {Path} from "../output/rustc_ast/src/ast.partial";

export function macroDefinition(name:string){
  for(const entry of sysroot.macros)if(entry.name===name)return entry.source;
  throw SyntaxError("unknown std macro "+name);
}

export function bindMacroPath(tcx:TyCtxt,id:number,path:Path){
  const segments=path.segments;
  if(segments.length<2 || segments[0].ident.name!=="$crate")throw SyntaxError("expected $crate");
  tcx.partial_res_map.set(segments[0].id,new PartialRes(new Definition("Mod","std")));
  let name="";
  for(let i=1;i<segments.length;i++){
    const segment=segments[i];
    name+=(i===1?"":"::")+segment.ident.name;
    let found=false;
    for(const entry of sysroot.paths){
      if(entry.kind==="Macro" || entry.path!==name)continue;
      const res=new PartialRes(new Definition(entry.kind,entry.id));
      tcx.partial_res_map.set(segment.id,res);
      if(i+1===segments.length)tcx.partial_res_map.set(id,res);
      found=true;
      break;
    }
    if(!found)throw SyntaxError("unresolved $crate::"+name);
  }
}

export function builtinMacro(path:Path){
  const segments=path.segments;
  if(segments.length===2 && segments[0].ident.name==="$crate"){
    const name=segments[1].ident.name;
    for(const entry of sysroot.paths){
      if(entry.kind==="Macro" && entry.path===name && entry.id==="core::macros::builtin::"+name)return name;
    }
  }
  throw SyntaxError("unknown builtin macro");
}

export function forwardedMacro(path:Path){
  const segments=path.segments;
  if(segments.length===2 && segments[0].ident.name==="$crate"){
    const name=segments[1].ident.name;
    for(const entry of sysroot.paths){
      if(entry.kind==="Macro" && entry.path===name && entry.id.startsWith("std::"))return name;
    }
  }
  throw SyntaxError("unknown forwarded macro");
}

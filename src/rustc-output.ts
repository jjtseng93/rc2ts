import type {MirBody} from "./rustc";
import {Body} from "./mir-pretty";
import {MirWriter} from "../output/rustc_middle/src/mir/pretty.partial";

export function emitMir(body:MirBody,include_extra_comments=false){
  const output=["// WARNING: This output format is intended for human consumers only\n"];
  new MirWriter({include_extra_comments}).write_mir_fn(new Body(body),output);
  return output.join("");
}

export function depInfo(input:string,outputs:string[]){
  const source=input==="-"?"":input.replaceAll(" ","\\ ");
  return outputs.map(path=>path+": "+source+"\n\n").join("")+(source?source+":\n":"");
}

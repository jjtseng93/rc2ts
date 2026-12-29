import type {MirBody} from "./rustc";
import {Body} from "./mir-pretty";
import {MirWriter} from "../output/rustc_middle/src/mir/pretty.partial";

export function emitMir(body:MirBody,include_extra_comments=false){
  const output=["// WARNING: This output format is intended for human consumers only\n"];
  if(body.siblings)for(const fn of body.siblings)new MirWriter({include_extra_comments}).write_mir_fn(new Body(fn),output);
  new MirWriter({include_extra_comments}).write_mir_fn(new Body(body),output);
  return output.join("");
}

export function depInfo(input:string,outputs:string[],dependencies:string[]=[]){
  const paths=input==="-"?dependencies:[input,...dependencies];
  const sources=Array.from(new Set(paths),path=>path.replaceAll(" ","\\ "));
  return outputs.map(path=>path+": "+sources.join(" ")+"\n\n").join("")+
    sources.map(path=>path+":\n").join("");
}

import checkedSource from "./std-checked" with {type:"text"};
import strSource from "./std-str" with {type:"text"};
import memSource from "./std-mem" with {type:"text"};
import printSource from "./std-print" with {type:"text"};
import argsSource from "./std-args" with {type:"text"};

// Only the native library body is exempt from the caller similarity gate.
export const checkedPrelude=String(checkedSource).replace(/^export /gm,"").trim();
export const argumentPrelude=String(argsSource).replace("export default $std;","").trim();

export const strPrelude=String(strSource).replace("export default $str;","").trim();
export function withoutNativeLibrary(ts:string){
  for(const body of [argumentPrelude,strPrelude,memPrelude,printPrelude,checkedPrelude])ts=ts.replace(body,"");
  return ts;
}

export function argumentCall(type:string,index:string,fallback:string){
  const access=type==="&str"||type==="str"?"as_deref()":'and_then(s => s.parse("'+type+'").ok())';
  return "$std.env.args().nth("+index+")."+access+".unwrap_or("+fallback+")";
}
export const printPrelude=String(printSource).replace("export {};","").trim();
export const memPrelude=String(memSource).replace("export {};","").trim();

import argsSource from "./std-args" with {type:"text"};

// Only the native library body is exempt from the caller similarity gate.
export const argumentPrelude=String(argsSource).replace("export default $std;","").trim();
export function withoutArgumentRuntime(ts:string){
  return ts.replace(argumentPrelude,"");
}

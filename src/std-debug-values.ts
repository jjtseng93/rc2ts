// Rust's Debug spelling is distinct from Display for strings, nested
// options, OS paths and I/O errors. Values reach this boundary only after
// the emitter verifies a concrete supported Rust representation.
import {$quoted} from "./std-debug";
export type Debug=string|number|bigint|boolean|{debug():string};
function debugValue(v:Debug):string{
  if(typeof v==="string")return $quoted(v);
  if(typeof v==="object")return v.debug();
  return String(v);
}
function debugOption(v:Debug|null){
  return v===null?"None":"Some("+debugValue(v)+")";
}
function debugList(values:readonly Debug[]){
  const parts:string[]=[];
  for(const v of values)parts.push(debugValue(v));
  return "["+parts.join(", ")+"]";
}
export const Debug={value:debugValue,option:debugOption,list:debugList};

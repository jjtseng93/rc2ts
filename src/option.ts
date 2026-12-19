export {Some,None,type Option,type str,type bool} from "./compat";

// Exact patterns for Option<&str>. None denotes a flag with no explicit value.
export function matches(value:string|null,...choices:(string|null)[]){
  return choices.includes(value);
}

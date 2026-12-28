// The caller has already parsed the fragments. No JS evaluation, splitting
// on commas, or substitution inside the arguments of a different capture.
export type ident=string;
export type expr=string;
export function extra(args?:expr[]){
  if(!args)return "";
  let out=",";
  for(const arg of args)out+=arg+",";
  return out;
}

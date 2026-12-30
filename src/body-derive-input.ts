// Prove only the requested derived operation on a borrowed input. Other
// derives need their own implementations when translating the owner itself.
import type {DataItem} from "./body-derives";
import {parts} from "./item-syntax";
import type {RecordScope} from "./record-index";

const builtin=new Map([
  ["Copy","marker"],["Clone","clone"],["PartialEq","cmp"],["Eq","cmp"],
  ["PartialOrd","cmp"],["Ord","cmp"],["Default","default"],["Hash","hash"],["Debug","fmt"],
]);
export function standardDerive(scope:RecordScope,name:string){
  const module=builtin.get(name);
  if(!module)return false;
  const path=[name],definition=scope.find(path),macro=scope.macro(path);
  if(definition?definition.kind!=="trait"||definition.external?.replace(/^std::/,"core::")!=="core::"+module+"::"+name:
      !scope.prelude(name))return false;
  return !macro||macro.name===name&&macro.owner.id==="core::"+module+"::macros"&&!macro.owner.local;
}
export function derivesInput(scope:RecordScope,d:DataItem,trait:string){
  if(!standardDerive(scope,trait))return false;
  let matched=false;
  for(const a of d.attrs){
    if(a[0]!=="derive")continue;
    if(a[1]!=="("||a.at(-1)!==")")return false;
    for(const p of parts(a.slice(2,-1))){
      if(p.at(-1)!==trait)continue;
      if(matched||p.length!==1)return false;
      matched=true;
    }
  }
  return matched;
}

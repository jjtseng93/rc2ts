// A Rust equality operator borrows both operands. Use the same evidence
// as #[derive(PartialEq)] and keep arbitrary Rust expressions single-shot.
import {equalFields} from "./body-derives";
import {derivesInput} from "./body-derive-input";
import {exact} from "./body-iter";
import {bool,plain,primitive,value,type Value,type Term} from "./body-values";
import type {StandardBindings} from "./body-standard-bindings";

function comparable(space:StandardBindings,t:Term){
  if(t.borrow==="mut"||t.pointee||t.parameter||t.indexed||t.binding?.indexType||t.binding?.symbolType)return false;
  const d=t.def;
  if(!d)return !t.binding&&!t.container&&["Option","tuple","array","slice","Vec","Box"].includes(t.name);
  if(d.kind!=="struct"&&(d.kind!=="enum"||d.cases.every(c=>c.form==="unit")))return false;
  return t.binding?d.kind==="struct"&&derivesInput(t.binding.owner,d,"PartialEq"):
    space.derives.get(t.name)?.has("PartialEq");
}
const variable=/^[$_\p{ID_Start}][$\p{ID_Continue}]*$/u;
function direct(t:Term){
  return !t.binding&&!t.def&&!t.parameter&&!t.container&&!t.indexed&&!t.pointee&&
    t.borrow!=="mut"&&(primitive(t.name)||t.name==="String");
}
export function derivedEquality(space:StandardBindings,left:Value,op:"=="|"!=",right:Value){
  const t=left.type;
  if(!comparable(space,t))return;
  exact(t,right.type);
  const a=left.ts,b=right.ts,ty=plain(t);
  // Only a non-nullable primitive has the exact same JS equality once
  // wrapped. All other payloads require evidence for a recursive operation.
  if(!ty.def&&!ty.binding&&(ty.name==="Option"||ty.name==="Box")&&direct(ty.args[0])){
    return value(bool,a+" "+op+"= "+b);
  }
  let expr:string;
  if(variable.test(a)&&variable.test(b)){
    expr=equalFields(space,ty,a,b);
  }else{
    const type=space.spelling(t),test=equalFields(space,ty,"$left","$right");
    expr="(($left: "+type+", $right: "+type+") => "+test+")("+a+", "+b+")";
  }
  return value(bool,op==="=="?expr:"!("+expr+")");
}

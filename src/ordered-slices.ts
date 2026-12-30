// Shared grammar for the numeric subset of Ord. Keep a bound variable
// distinct from a concrete integer until the call supplies a type.
import {identifierToken,tsName} from "./rust-tokens";
import type {Groups} from "./source-groups";
import {parts,type Row} from "./item-syntax";

export function orderedOperations(row:Row){
  let borrowed=false,literal=false;
  for(let i=1;i<row.length;i++){
    if(row[i]==="Ord"&&row[i-1]===":"||row[i]==="swap"&&row[i-1]==="."&&row[i+1]?.startsWith("("))return true;
    if(row[i]==="mut"&&row[i-1]==="&"){
      // A fixed-size array reference such as &mut [u8; N] is not a
      // slice parameter. Only the single-element grammar is handled.
      if(row[i+1]==="["?row[i+3]==="]":row[i+1]?.startsWith("["))return true;
      borrowed=true;
    }
    if(row[i]==="["&&row[i-1]==="=")literal=true;
  }
  // A binary using a sibling crate sees only the call and the literal.
  return borrowed&&literal&&row.includes("use")&&row.includes("main");
}

export function orderParameter(params:Row[],predicates:Row[]=[]){
  let name="";
  for(const param of params){
    if(param.length===1&&param[0].startsWith("'"))continue;
    const bound=param.length===1?predicates[0]:param;
    if(name||!identifierToken(param[0])||tsName(param[0])!==param[0]||param[0]==="_"||
       !bound||bound.length!==3||bound[0]!==param[0]||bound[1]!==":"||bound[2]!=="Ord")
      throw SyntaxError("expected one Ord type parameter");
    name=param[0];
    if(param.length===1)predicates=predicates.slice(1);
  }
  if(predicates.length)throw SyntaxError("unsupported where clause");
  return name;
}

export function orderedNumber(ty:string){
  return ty==="i32"||ty==="u32"||ty==="usize"||ty==="u8";
}

// A fixed-size array literal can use the same scalar slots as a vector.
// Check its length before erasing the array type at this boundary.
export function arrayElement(g:Groups,spec:Row,init:Row){
  if(spec.length!==1||!spec[0].startsWith("["))return "";
  const type=g.body(spec[0]);
  if(type.length!==3||type[1]!==";"||!orderedNumber(type[0]))return "";
  if(!/^\d[\d_]*$/.test(type[2])||init.length!==1||!init[0].startsWith("["))
    throw SyntaxError("expected a fixed-size array literal");
  if(parts(g.body(init[0]),true).length!==Number(type[2].replaceAll("_","")))
    throw SyntaxError("E0308 incorrect array length");
  return type[0];
}

// An ordinary &[u8] retains its byte ABI. A mutable numeric slice (or a
// slice of the bound type) borrows the original vector slots, even for u8.
export function orderedSlice(g:Groups,row:Row,bound:string){
  if(row[0]!=="&")return "";
  let at=row[1]?.startsWith("'")?2:1;
  const mutable=row[at]==="mut";
  if(mutable)at++;
  const group=row[at];
  if(!group?.startsWith("[")||row.length!==at+1)return "";
  const element=g.body(group);
  if(element.length!==1)return "";
  return element[0]===bound||mutable&&orderedNumber(element[0])?element[0]:"";
}

export function orderedArgument(previous:string,actual:string){
  if(!orderedNumber(actual)&&actual!=="integer"&&actual!=="number")
    throw SyntaxError("E0277 expected a numeric Ord argument, got "+actual);
  if(actual==="integer"||actual==="number")return previous||actual;
  if(previous&&previous!=="integer"&&previous!=="number"&&previous!==actual)
    throw SyntaxError("E0308 incompatible Ord arguments "+previous+" and "+actual);
  return actual;
}

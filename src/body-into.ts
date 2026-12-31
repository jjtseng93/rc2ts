// The standard blanket Into<U> for T applies to any T for which U: From<T>.
// Require both the resolved trait and the two implementations; the spelling
// of an impl parameter alone is not a conversion witness.
import {groupEnd,rustTokens} from "./rust";
import {bodyDeclaration} from "./body-declarations";
import {metadataAttribute} from "./item-attributes";
import {ensure} from "./body-inputs";
import type {BodyInference,InferredTerm} from "./body-inference";
import type {Term} from "./body-values";
import type {Row} from "./item-syntax";
import type {RecordBinding,RecordScope} from "./record-index";

const checked=new WeakMap<RecordScope,boolean>();
const attributes=new Set(["must_use","inline","track_caller","stable","rustc_diagnostic_item","lang","rustc_conversion_suggestion"]);
function methodBody(row:Row){
  const code:Row=[];
  for(let i=0;i<row.length;i++){
    if(row[i]==="#"&&row[i+1]==="["){
      if(!attributes.has(row[i+2]))return;
      i=groupEnd(row,i+1)-1;
    }else code.push(row[i]);
  }
  return code.join(" ");
}
function blanket(scope:RecordScope){
  const known=checked.get(scope);
  if(known!==undefined)return known;
  const row=scope.libraryTokens?.();
  if(!row)return false;
  const required=[
    "trait Into<T>:Sized{fn into(self)->T;}",
    "trait From<T>:Sized{fn from(value:T)->Self;}",
    "impl<T,U> Into<U> for T where U:[const] From<T>,{fn into(self)->U{U::from(self)}}",
    "impl<T> From<T> for T{fn from(t:T)->T{t}}",
  ].map(s=>rustTokens(s).join(" "));
  const counts=required.map(()=>0);
  const nonConst=rustTokens("impl<T,U> Into<U> for T where U:From<T>,{fn into(self)->U{U::from(self)}}").join(" ");
  for(let i=0;i<row.length;i++){
    if(["(","[","{"].includes(row[i])){i=groupEnd(row,i)-1;continue;}
    if(row[i]!=="impl"&&row[i]!=="trait")continue;
    if(row[i]==="trait"&&row[i-1]!=="pub"&&!(row[i-1]==="const"&&row[i-2]==="pub"))continue;
    let open=i+1;
    while(open<row.length&&row[open]!=="{"&&row[open]!==";")open++;
    if(row[open]!=="{")continue;
    const end=groupEnd(row,open);
    const code=methodBody(row.slice(i,end));
    if(code){
      const which=code===nonConst?2:required.indexOf(code);
      if(which>=0)counts[which]++;
    }
    i=end-1;
  }
  const ok=counts.every(n=>n===1);
  checked.set(scope,ok);
  return ok;
}
export function standardInto(scope:RecordScope,path:Row,binding:RecordBinding|undefined){
  let trait=binding;
  if(!trait&&path.length===1&&path[0]==="Into"&&scope.prelude("Into")&&
      scope.libraryItem?.("Into")==="core::convert::Into")trait=scope.find(["core","convert","Into"]);
  if(trait?.kind!=="trait"||trait.external!=="core::convert::Into"||trait.name!=="Into"||
    trait.owner.local||trait.owner.id!=="core::convert")return;
  const from=trait.owner.find(["From"]);
  if(from?.kind==="trait"&&from.external==="core::convert::From"&&from.owner===trait.owner&&blanket(trait.owner))return trait;
}
export function standardFrom(trait:RecordBinding){
  return trait.kind==="trait"&&trait.name==="From"&&!trait.owner.local&&trait.owner.id==="core::convert"&&
    trait.external==="core::convert::From"&&blanket(trait.owner);
}

const strings=new WeakMap<RecordScope,boolean>();
function displayToString(scope:RecordScope){
  const known=strings.get(scope);
  if(known!==undefined)return known;
  const row=scope.libraryTokens?.();
  if(!row||scope.find(["fmt","Display"])?.external!=="core::fmt::Display")return false;
  let intro=0,blanket=0;
  for(let i=0;i<row.length;i++){
    if(["(","[","{"].includes(row[i])){i=groupEnd(row,i)-1;continue;}
    if(row[i]==="pub"&&row[i+1]==="trait"&&row[i+2]==="ToString"&&row[i+3]==="{"){
      const end=groupEnd(row,i+3);
      if(methodBody(row.slice(i+4,end-1))==="fn to_string ( & self ) -> String ;")intro++;
    }
    if(row[i]!=="impl"||row[i+1]!=="<")continue;
    const t=row[i+2];
    if(row.slice(i,i+15).join(" ")!=="impl < "+t+" : fmt :: Display + ? Sized > ToString for "+t+" {")continue;
    const end=groupEnd(row,i+14);
    if(methodBody(row.slice(i+15,end-1))==="fn to_string ( & self ) -> String { < Self as SpecToString > :: spec_to_string ( self ) }")
      blanket++;
  }
  const ok=intro===1&&blanket===1;
  strings.set(scope,ok);
  return ok;
}
export function standardToString(scope:RecordScope,path:Row,trait?:RecordBinding){
  if(!trait&&path.length===1&&path[0]==="ToString"&&scope.prelude("ToString")&&
      scope.libraryItem?.("ToString")==="alloc::string::ToString")
    trait=scope.find(["std","string","ToString"])??scope.find(["alloc","string","ToString"]);
  if(trait?.external==="alloc::string::ToString"&&trait.kind==="trait"&&
      trait.owner.id==="alloc::string"&&!trait.owner.local&&displayToString(trait.owner))return trait;
}

export function forwardedInput(binding?:RecordBinding){
  return binding?.external==="core::convert::Into"||binding?.external==="alloc::string::ToString";
}

// The receiver of an imported method accepts the original input, and
// decides when (or if) to invoke Into. No eager conversion at a call site.
export function proveFrom(reader:BodyInference,trait:RecordBinding,target:Term,input:InferredTerm,
    equal:(a:Term,b:Term)=>boolean){
  const from=trait.owner.find(["From"]);
  ensure(from&&standardFrom(from)&&target.binding?.owner.local&&!target.borrow&&
    !input.parameter&&(!input.borrow||input.borrow==="shared"&&input.lifetime?.name==="$static")&&
    !input.pointee&&input.name!=="!",
    "unverified From input "+input.name);
  const hit=reader.implementation(target,from,[input]);
  ensure(hit,"no From<"+input.name+"> for "+target.name);
  const d=bodyDeclaration(hit.impl,{signaturesOnly:true}),method=d.kind==="impl"&&d.items[0];
  ensure(d.kind==="impl"&&!d.negative&&!d.vis&&!d.modifiers.length&&!d.params.length&&!d.predicates.length&&
    d.items.length===1&&d.attrs.every(a=>metadataAttribute(a))&&method&&method.kind==="fn"&&method.name==="from"&&
    !method.modifiers.length&&!method.params.length&&!method.receiver&&!method.variadic&&!method.vis&&
    !method.predicates.length&&method.attrs.every(a=>metadataAttribute(a))&&method.args.length===1&&
    method.row.at(-1)==="}"&&method.row.at(-2)!=="{"&&
    equal(input,reader.resolve(method.args[0].type,hit.vars,hit.owner))&&
    equal(target,reader.resolve(method.result,hit.vars,hit.owner)),
    "invalid From<"+input.name+"> for "+target.name);
}

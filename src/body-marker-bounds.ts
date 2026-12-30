// Marker supertraits provide no callable slots. Prove them on the actual
// impl receiver before using a trait signature from another module.
import type {RecordScope} from "./record-index";
import type {BodyBound} from "./body-type";
import type {BodyInference} from "./body-inference";
import {argumentsOf,type Definition,type Term} from "./body-values";
import {ensure} from "./body-inputs";
import {isStatic} from "./body-bound-default";

type Marker="Sized"|"PointeeSized"|"static";
function builtin(b:BodyBound,scope:RecordScope):Marker|undefined{
  if(b.kind==="lifetime")return b.name==="static"?"static":undefined;
  if(b.kind!=="trait"||b.binders.length||b.negative||b.optional||b.async||b.constant)return;
  const p=b.path;
  if(p.call||p.qualifier||p.args.some(g=>g.length))return;
  const binding=scope.find(p.segments);
  if(!binding)return p.segments.join("::")==="Sized"&&scope.prelude("Sized")?"Sized":undefined;
  if(binding.kind!=="trait")return;
  switch(binding.external?.replace(/^std::/,"core::")){
    case "core::marker::Sized":return "Sized";
    case "core::marker::PointeeSized":return "PointeeSized";
  }
}
export function markerBounds(bounds:BodyBound[],scope:RecordScope,name:string){
  const markers=new Set<Marker>();
  for(const b of bounds){
    const marker=builtin(b,scope);
    ensure(marker&&!markers.has(marker),"unsupported supertrait or alias "+name);
    markers.add(marker);
  }
  return markers;
}
function sized(t:Term,reader:BodyInference,seen:Set<Definition>):boolean{
  if(t.borrow)return true;
  if(t.parameter)return true; // ?Sized is checked separately on the impl header.
  if(t.def?.kind==="type")t=reader.representation(t);
  const d=t.def;
  if(!d){
    if(t.name==="tuple")return t.args.every(a=>sized(a,reader,seen));
    return !t.region&&!["str","slice","_","dyn"].includes(t.name);
  }
  if(d.kind==="enum")return true;
  if(!t.binding||d.kind!=="struct"||seen.has(d))return false;
  const last=d.fields.at(-1);
  if(!last||last.type.kind==="reference"||last.type.kind==="pointer")return true;
  if(last.type.kind==="slice"||last.type.kind==="dyn")return false;
  seen.add(d);
  const tail=reader.resolve(last.type,argumentsOf(t),t.binding.owner);
  try{return sized(tail,reader,seen);}
  finally{seen.delete(d);}
}
export function verifyMarkers(markers:ReadonlySet<Marker>,receiver:Term,reader:BodyInference){
  if(markers.has("Sized"))ensure(sized(receiver,reader,new Set()),"unsized receiver "+receiver.name);
  if(markers.has("static"))ensure(isStatic(receiver),"non-static receiver "+receiver.name);
  if(markers.has("PointeeSized"))ensure(receiver.def?.kind==="struct"||receiver.def?.kind==="enum",
    "unverified PointeeSized receiver "+receiver.name);
}

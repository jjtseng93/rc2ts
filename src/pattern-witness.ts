import {read} from "./choice-head";
import {definition} from "./expansion-bridge";
import {signature} from "./lint-handler";
import type {RecordIndex,RecordScope} from "./record-index";
import {groupEnd} from "./rust";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";

// Preserve the nominal alias already consumed by the diagnostics module.
// The data constructor below is just storage. Construction, recursive
// cloning and wildcard selection belong to the checked Rust projection.
export function witness(ctx:RecordIndex,env:RecordScope,pat:RecordScope){
  const base=definition(pat,"PatCx","trait",env.id);
  definition(pat,"PrivateUninhabitedField","struct",base.id);
  const ctor=definition(pat,"Constructor","enum",base.id+"::constructor");
  signature(base,"pub struct PrivateUninhabitedField(pub bool);");
  signature(base,"fn ctor_sub_tys(&self,ctor:&Constructor<Self>,ty:&Self::Ty,)->impl Iterator<Item=(Self::Ty,PrivateUninhabitedField)> + ExactSizeIterator;");
  signature(base,"fn ctors_for_ty(&self,ty:&Self::Ty)->Result<ConstructorSet<Self>,Self::Error>;");
  signature(ctor,"pub(crate) fn all_empty(&self)->bool{");
  signature(ctor,"impl<Cx:PatCx> Clone for Constructor<Cx>{fn clone(&self)->Self{");
  for(const name of ["Never","Wildcard"]){
    signature(ctor,"Constructor::"+name+"=>Constructor::"+name+",");
    const v=pat.variant([name]);
    need(v?.owner===ctor&&v.name==="Constructor"&&v.variant===name,"unit constructor "+name);
  }
  signature(pat,"use self::Constructor::*;");
  signature(pat,"use crate::constructor::{Constructor,Slice,SliceKind};");
  signature(pat,"use crate::{PatCx,PrivateUninhabitedField};");
  const tokens=pat.source().tokens;
  const start=tokens.findIndex((t,i)=>t==="WitnessPat"&&tokens[i-1]==="struct"&&tokens[i-2]==="pub");
  const last=tokens.indexOf("wild_from_ctor",start);
  need(start>=2&&last>start,"witness projection");
  const selected=tokens.slice(start-2,groupEnd(tokens,tokens.indexOf("{",last))).concat("}");
  read(selected,`pub struct WitnessPat<Cx:PatCx>{
    ctor:Constructor<Cx>,pub(crate) fields:Vec<WitnessPat<Cx>>,ty:Cx::Ty,
  }
  impl<Cx:PatCx> Clone for WitnessPat<Cx>{
    fn clone(&self)->Self{Self{ctor:self.ctor.clone(),fields:self.fields.clone(),ty:self.ty.clone()}}
  }
  impl<Cx:PatCx> WitnessPat<Cx>{
    pub(crate) fn new(ctor:Constructor<Cx>,fields:Vec<Self>,ty:Cx::Ty)->Self{Self{ctor,fields,ty}}
    pub(crate) fn wildcard(cx:&Cx,ty:Cx::Ty)->Self{
      let is_empty=cx.ctors_for_ty(&ty).is_ok_and(|ctors|ctors.all_empty());
      let ctor=if is_empty{Never}else{Wildcard};
      Self::new(ctor,Vec::new(),ty)
    }
    pub(crate) fn wild_from_ctor(cx:&Cx,ctor:Constructor<Cx>,ty:Cx::Ty)->Self{
      if matches!(ctor,Wildcard){return Self::wildcard(cx,ty);}
      let fields=cx.ctor_sub_tys(&ctor,&ty)
        .filter(|(_,PrivateUninhabitedField(skip))|!skip)
        .map(|(ty,_)|Self::wildcard(cx,ty)).collect();
      Self::new(ctor,fields,ty)
    }
  }`);
  const rust="use self::Constructor::*;use crate::constructor::Constructor;use crate::{PatCx,PrivateUninhabitedField};"+selected.join(" ");
  const ts=`import {Constructor,record,Wildcard,Never,PatCx,PrivateUninhabitedField,Vec,matches,map,clone} from "./pat.api"
export interface WitnessPat<Cx extends PatCx>{
    ctor:Constructor<Cx>,
    fields:Vec<WitnessPat<Cx>>,
    ty:Cx["Ty"],
}
export function impl<Cx extends PatCx>(){
    type Self=WitnessPat<Cx>
    const Self={
        clone(self:Self):Self{
            return record({ctor:clone(self.ctor),fields:map(self.fields,Self.clone),ty:self.ty.clone()})
        },
        new(ctor:Constructor<Cx>, fields:Vec<Self>, ty:Cx["Ty"]):Self{
            return record({ctor,fields,ty})
        },
        wildcard(cx:Cx,ty:Cx["Ty"]):Self{
            let is_empty=cx.ctors_for_ty(ty).is_ok_and(ctors=>ctors.all_empty())
            let ctor=is_empty?Never:Wildcard
            return Self.new(ctor,Vec.new(),ty)
        },
        wild_from_ctor(cx:Cx,ctor:Constructor<Cx>,ty:Cx["Ty"]):Self{
            if(matches(ctor,Wildcard)){
                return Self.wildcard(cx,ty)
            }
            let fields=cx.ctor_sub_tys(ctor,ty)
                .filter(({skip})=>!PrivateUninhabitedField(skip))
                .map(({ty})=>Self.wildcard(cx,ty)).collect()
            return Self.new(ctor,fields,ty)
        },
    }
    return Self
}
`;
  checkSimilarity(pat.id+"::WitnessPat",rust,ts);
  ctx.provide(pat,"api",`import type {WitnessPat as Opaque} from "./@diagnostics";
import type {WitnessPat} from "./pat.witness";
import {Tag} from "./pat.wild";
import {Types,Terminal} from "@rc2ts/collections/columns";
export {Types,map,clone,matches} from "@rc2ts/collections/columns";
import {Vec} from "@rc2ts/compat";
export {Vec};
export type Constructor<Cx>={tag:Tag;clone():Constructor<Cx>};
interface Clone{clone():this}
export interface PatCx{
  readonly P:unknown; readonly T:unknown;
  readonly Ty:Clone;
  ctors_for_ty(ty:this["Ty"]):{is_ok_and(f:(ctors:{all_empty():boolean})=>boolean):boolean};
  ctor_sub_tys(ctor:Constructor<this>,ty:this["Ty"]):Types<Pair<this["Ty"]>>;
}
declare module "./pat.witness" {
  interface WitnessPat<Cx extends PatCx> extends Opaque<Cx["P"],Cx["T"]>{}
}
export interface Data<Cx extends PatCx> extends Opaque<Cx["P"],Cx["T"]>{}
export class Data<Cx extends PatCx>{
  constructor(readonly ctor:Constructor<Cx>,readonly fields:WitnessPat<Cx>[],readonly ty:Cx["Ty"]){}
}
export function record<Cx extends PatCx>({ctor,fields,ty}:Pick<WitnessPat<Cx>,"ctor"|"fields"|"ty">){
  return new Data<Cx>(ctor,fields,ty);
}
export const Wildcard=new Terminal(Tag.Wildcard),Never=new Terminal(Tag.Never);
export function PrivateUninhabitedField(field:{_0:boolean}){return field._0;}
type Pair<T>={ty:T;skip:{_0:boolean}};
`);
  ctx.provide(pat,"witness",ts);
}

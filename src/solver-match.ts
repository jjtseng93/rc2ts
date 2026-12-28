// A matcher consumes only named discriminants. Payload slots covered by
// wildcards stay entirely in the external interner.
class Pattern {
  constructor(readonly name:string,readonly child:string|null=null){}
}
export const _=null;
export const ty={
  Infer(value:Pattern){return new Pattern("Infer",value.name);},
  TyVar(_:null){return new Pattern("TyVar");},
  IntVar(_:null){return new Pattern("IntVar");},
  FloatVar(_:null){return new Pattern("FloatVar");},
  Float(_:null){return new Pattern("Float");},
  Int(_:null){return new Pattern("Int");},
  Uint(_:null){return new Pattern("Uint");},
  Error(_:null){return new Pattern("Error");},
  FnPtr(_:null){return new Pattern("FnPtr");},
};
export function matches(kind:{tag:string;value?:{tag:string}},...patterns:Pattern[]){
  for(const pattern of patterns){
    if(!(pattern instanceof Pattern))throw TypeError("invalid pattern");
    if(kind.tag===pattern.name&&(pattern.child===null||kind.value?.tag===pattern.child))return true;
  }
  return false;
}
class Payload {}
export function payload<T extends {tag:number}>(value:T){return Object.assign(new Payload(),value);}

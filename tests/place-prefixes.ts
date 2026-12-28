import type {InputPlace,Prefix,LocalDecls} from "../output/rustc_mir_transform/src/deref_separator.api";
import type * as m from "../output/rustc_middle/src/mir/mod.mut";
import {Local} from "../output/rustc_mir_transform/src/patch.inputs";

type T=unknown;
type Elem=m.PlaceElem<T>;
class Base implements Prefix<T>{
  constructor(readonly local:m.Local,readonly projection:readonly Elem[]){}
  ty(locals:LocalDecls<T>){
    const field=this.projection[this.projection.length-1];
    if(!locals[this.local>>>0])throw Error("unknown local");
    if(field.kind!=="Field")throw Error("expected a field before deref");
    return {ty:field.Field[1]};
  }
}
class Prefixes{
  constructor(readonly local:m.Local,readonly projection:readonly Elem[]){}
  enumerate(){
    const pairs:{idx:number,p_ref:Base,p_elem:Elem}[]=[];
    for(let i=0;i<this.projection.length;i++){
      pairs.push({idx:i,p_ref:new Base(this.local,this.projection.slice(0,i)),p_elem:this.projection[i]});
    }
    return pairs;
  }
}
export class Projected implements InputPlace<T>{
  visits=0;
  local=Local.new(0);
  constructor(public projection:readonly Elem[]){}
  iter_projections(){this.visits++;return new Prefixes(this.local,this.projection);}
}

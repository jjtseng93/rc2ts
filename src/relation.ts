import { TypeVariableTable } from "../output/rustc_infer/src/infer/type_variable.partial";
import { structurally_relate_tys, relate_args_invariantly } from "../output/rustc_type_ir/src/relate.partial";

import {Ty} from "./generic-types";
export class TypeRelation {
  vars=new TypeVariableTable();
  cx(){return this;}
  mk_args_from_iter(args:Ty[]){return args;}
  mk_type_list_from_iter(args:Ty[]){return args;}
  variable(name:string){return new Ty(name,[],this.vars.new_var(0,name));}
  shallow_resolve(t:Ty){
    if(!t.is_ty_var())return t;
    return this.vars.probe(t.vid).value??t;
  }
  resolve(t:Ty):Ty{
    t=this.shallow_resolve(t);
    if(t.is_ty_var())throw TypeError("E0282 cannot infer "+this.vars.var_origin(t.vid));
    if(!t.args.length)return t;const args:Ty[]=[];for(const v of t.args)args.push(this.resolve(v));return new Ty(t.identText,args);
  }
  occurs(id:number,t:Ty):boolean{
    t=this.shallow_resolve(t);
    if(t.is_ty_var())return this.vars.root_var(t.vid)===this.vars.root_var(id);
    for(const x of t.args)if(this.occurs(id,x))return true;return false;
  }
  relate(a:Ty,b:Ty):Ty{
    a=this.shallow_resolve(a);
    if(!(a instanceof Ty))throw TypeError("expected type");
    b=this.shallow_resolve(b);
    if(!(b instanceof Ty))throw TypeError("expected type");
    if(!a.is_ty_var()&&!b.is_ty_var())return structurally_relate_tys(this,a,b);
    if(!a.is_ty_var())return this.relate(b,a);
    if(b.is_ty_var())this.vars.equate(a.vid,b.vid);
    else{
      if(this.occurs(a.vid,b))throw TypeError("E0308 cyclic type");
      this.vars.instantiate(a.vid,b);
    }
    return b;
  }
  // No lifetimes or subtyping in the ground types accepted here.
  relate_with_variance(_:number,_info:number,a:Ty,b:Ty){return this.relate(a,b);}
  relate_ty_args(_:Ty,_other:Ty,_name:string,a:Ty[],b:Ty[],make:(args:Ty[])=>Ty){
    return make(relate_args_invariantly(this,a,b));
  }
}


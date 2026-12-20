import { TypeVariableTable } from "../output/rustc_infer/src/infer/type_variable.partial";
import { structurally_relate_tys } from "../output/rustc_type_ir/src/relate.partial";

import * as projected from "../output/rustc_infer/src/infer/relate/type_relating.partial";
import {Ty} from "./generic-types";
import {Invariant, type Variance} from "./variance";
export class TypeRelation {
  ambient_variance=Invariant;
  get infcx(){return this;}
  get inner(){return this;}
  get tcx(){return this;}
  borrow_mut(){return this;}
  type_variables(){return this.vars;}
  variances_of(_id:string):number[]{throw Error("only invariant ADTs are supported");}
  vars=new TypeVariableTable();
  cx():TypeRelation{return projected.cx(this);}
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
    if(!t.args.length)return t;
    const args:Ty[]=[];
    for(const v of t.args)args.push(this.resolve(v));
    return new Ty(t.identText,args);
  }
  occurs(id:number,t:Ty):boolean{
    t=this.shallow_resolve(t);
    if(t.is_ty_var())return this.vars.root_var(t.vid)===this.vars.root_var(id);
    for(const x of t.args)if(this.occurs(id,x))return true;
    return false;
  }
  instantiate_ty_var(_rel:TypeRelation,_left:boolean,id:number,_variance:Variance,t:Ty){
    if(this.occurs(id,t))throw TypeError("E0308 cyclic type");
    this.vars.instantiate(id,t);
  }
  super_combine_tys(rel:TypeRelation,a:Ty,b:Ty){return structurally_relate_tys(rel,a,b);}
  relate(a:Ty,b:Ty):Ty{return projected.tys(this,a,b);}
  relate_with_variance(v:number,info:number,a:Ty,b:Ty):Ty{return projected.relate_with_variance(this,v,info,a,b);}
  relate_ty_args(a:Ty,b:Ty,id:string,aa:Ty[],bb:Ty[],_make:(args:Ty[])=>Ty):Ty{
    return projected.relate_ty_args(this,a,b,id,aa,bb);
  }
}

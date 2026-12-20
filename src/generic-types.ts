import type {TypeRelation} from "./relation";
export type {TypeRelation};
// Type handles for the closed, region-free subset. Const arguments are
// ground leaves, so they participate in the same structural equality test.
export class Ty {
  static is_ref(t:Ty){return t.identText==="&";}
  readonly identText:string;
  constructor(name:string,readonly args:Ty[]=[],readonly vid=-1){this.identText=String(name);}
  kind():[string,Ty[]]{return [this.identText,this.args];}
  is_ty_var(){return this.vid>=0;}
  is_array(){return this.identText==="[]";}
  static new_adt(_:TypeRelation,name:string,args:Ty[]){return new Ty(name,args);}
  static new_array_with_const_len(_:TypeRelation,t:Ty,n:Ty){return new Ty("[]",[t,n]);}
  typeKey():string{
    if(this.is_ty_var())return "?"+this.vid;
    if(!this.args.length)return this.identText;
    const list:string[]=[];for(const t of this.args){if(!(t instanceof Ty))throw Error("type");list.push(t.typeKey());}return this.identText+"<"+list.join(",")+">";
  }
}
export class TypeVariableValue {
  constructor(readonly universe:number,readonly value?:Ty){}
  static Unknown(data:{universe:number}){return new TypeVariableValue(data.universe);}
  static Known(data:{value:Ty}){return new TypeVariableValue(0,data.value);}
  is_unknown(){return !this.value;}
}
class Equations {
  parent=new Map<number,number>();
  values=new Map<number,TypeVariableValue>();
  new_key(v:TypeVariableValue){
    const vid=this.values.size;
    this.parent.set(vid,vid);
    this.values.set(vid,v);
    return {vid};
  }
  find(vid:number){
    let root=vid;
    while(true){
      const next=Number(this.parent.get(root));
      if(next===root)break;
      if(!Number.isInteger(next))throw Error("invalid variable");
      root=next;
    }
    this.parent.set(vid,root);
    return {vid:root};
  }
  union(a:number,b:number){this.parent.set(this.find(a).vid,this.find(b).vid);}
  union_value(id:number,v:TypeVariableValue){this.values.set(this.find(id).vid,v);}
  inlined_probe_value(id:number){
    const value=this.values.get(this.find(id).vid);
    if(!(value instanceof TypeVariableValue))throw Error("unknown variable");
    return value;
  }
}
export class TypeVariableStorage {
  values=new Origins();
  eq_relations=new Equations();
}
export function debug_assert(ok:boolean,msg="invalid type variable"){if(!ok)throw Error(msg);}
export const Invariant=0,Contravariant=1;
export const VarianceDiagInfo={None:0,default(){return 0;}};
export const ExpectedFound={
  new(a:unknown,b:unknown){return ("E0308 expected "+(a instanceof Ty?a.typeKey():String(a))+", found "+(b instanceof Ty?b.typeKey():String(b)));}
};
export const iter={
  zip(a:Ty[],b:Ty[]){
    if(a.length!==b.length)throw TypeError("E0107 generic argument count mismatch");
    const pairs:[Ty,Ty][]=[];
    for(let i=0;i<a.length;i++)pairs.push([a[i],b[i]]);
    return pairs;
  }
};
export class FnSig {
  constructor(readonly types:Ty[],readonly fn_sig_kind="Rust"){}
  inputs(){return this.types.slice(0,-1);}
  output(){return this.types[this.types.length-1];}
  abi(){return this.fn_sig_kind;}
  safety(){return "safe";}
  c_variadic(){return false;}
  splatted(){return false;}
}
export function substitute(t:Ty,env:Map<string,Ty>):Ty{
  if(!t.args.length)return env.get(t.identText)??t;
  const args:Ty[]=[];for(const a of t.args)args.push(substitute(a,env));return new Ty(t.identText,args);
}
export class GenericParamDef {
  constructor(readonly identText:string,readonly constant=false,readonly bounds:Ty[]=[],readonly fallback?:Ty){}
  default_value(tcx:Generics){
    const t=this.fallback;
    return t?new Binder(tcx,t):null;
  }
}
class Binder {
  constructor(readonly params:Generics,readonly t:Ty){}
  instantiate(_:Generics,args:Ty[]){return substitute(this.t,this.params.env(args));}
}
export class Generics {
  synthetic=0;
  constructor(readonly params:GenericParamDef[],readonly result:Ty){}
  own_arg_pos_consts():number[]{return [];}
  counts(ps:GenericParamDef[]){
    let consts=0;for(const p of ps)if(p.constant)consts++;
    return {types:ps.length-consts,consts,lifetimes:0};
  }
  own_counts(){return this.counts(this.params);}
  own_defaults(){const ps:GenericParamDef[]=[];for(const p of this.params)if(p.fallback)ps.push(p);return this.counts(ps);}
  env(args:Ty[]){
    const env=new Map<string,Ty>();
    for(let i=0;i<args.length;i++)env.set(this.params[i].identText,args[i]);
    return env;
  }
  type_of(_:string){return new Binder(this,this.result);}
  clauses_of(_:string){
    return {instantiate:(tcx:Generics,args:Ty[])=>{
      const env=tcx.env(args),bounds:Ty[]=[];
      for(let i=0;i<args.length;i++){
        for(const b of tcx.params[i].bounds){const params=[args[i]];for(const t of substitute(b,env).args)params.push(t);bounds.push(new Ty(b.identText,params));}
      }
      return bounds;
    }};
  }
}
export class PathSegment {
  constructor(readonly count:number,readonly infer_args:boolean){}
  args(){return this;}
  num_generic_params(){return this.count;}
  num_lifetime_args(){return 0;}
}
export const GenericArgsInfo={
  ExcessTypesOrConsts(info:{num_redundant_args:number,num_default_params:number,args_offset:number,synth_provided:boolean}){
    return TypeError("E0107 excess generic arguments: "+info.num_redundant_args);
  },
  MissingTypesOrConsts(info:{num_missing_args:number,num_default_params:number,args_offset:number}){
    return TypeError("E0107 missing generic arguments: "+(info.num_missing_args-info.num_default_params));
  }
};
export const ObligationCauseCode={
  WhereClauseInExpr(def:string,span:string,hir:string,idx:number){return def+" bound #"+idx+" in "+hir+" at "+span;}
};
export const traits={
  predicates_for_generics(cause:(idx:number,span:string)=>string,normalize:(t:Ty)=>Ty,env:string,bounds:Ty[]){
    return new Obligations(bounds.map((t,i)=>(new Predicate(cause(i,env),normalize(t)))));
  }
};
export class FnCtxt {
  get fcx(){return this;}
  get param_env(){return this.span;}
  constructor(readonly tcx:Generics,readonly rel:TypeRelation,readonly span:string,
    readonly register_predicate:(o:{span:string,predicate:Ty})=>void){}
  var_for_def(_:string,p:GenericParamDef){return this.rel.variable(p.identText);}
  normalize(_:string,t:Ty){return this.rel.resolve(t);}
  cause(_:string,code:string){return code;}
}
class Predicate {constructor(readonly span:string,readonly predicate:Ty){}}
class Obligations {
  constructor(readonly list:Predicate[]){}
  forEach(register:(o:Predicate)=>void){
    for(let i=0;i<this.list.length;i++)register(this.list[i]);
  }
}
export type TyVid=number;
class Origins {
  list:string[]=[];
  push(v:{origin:string}){return this.list.push(v.origin);}
  get length(){return this.list.length;}
  get(vid:number){return {origin:String(this.list.at(vid))};}
}

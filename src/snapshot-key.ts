// Canonical hash identity for a pair of interned lists, an enum
// discriminant and two u32 indices. Keep buckets weakly tied to both lists.
const slots=new WeakMap<object,WeakMap<object,Map<string,object>>>();
type Term={readonly kind:{readonly tag:string;readonly def_id:{readonly krate:number;readonly index:number}};readonly args:object;readonly _use_alias_new_instead:undefined};
type Bounds={readonly caller_bounds:object};
function u32(n:number){
  if(!Number.isInteger(n)||n<0||n>0xffffffff)throw RangeError("invalid index");
  return n;
}
export class InternedKey<A extends Term,B extends Bounds>{
  readonly identity:object;
  readonly term:{
    readonly kind:{readonly tag:A["kind"]["tag"];readonly def_id:Term["kind"]["def_id"]};
    readonly args:A["args"];
    readonly _use_alias_new_instead:undefined;
  };
  readonly param_env:{readonly caller_bounds:B["caller_bounds"]};
  constructor(term:A,param_env:B){
    const {kind}=term,args:A["args"]=term.args,caller_bounds:B["caller_bounds"]=param_env.caller_bounds;
    const tag:A["kind"]["tag"]=kind.tag;
    if(typeof tag!=="string"||term._use_alias_new_instead!==undefined)throw TypeError("invalid enum value");
    const def_id={krate:u32(kind.def_id.krate),index:u32(kind.def_id.index)};
    Object.freeze(def_id);
    this.term=Object.freeze({kind:Object.freeze({tag,def_id}),args,_use_alias_new_instead:undefined});
    this.param_env=Object.freeze({caller_bounds});
    const id=tag+":"+def_id.krate+":"+def_id.index;
    let env=slots.get(args);
    if(!env)slots.set(args,env=new WeakMap());
    let row=env.get(caller_bounds);
    if(!row)env.set(caller_bounds,row=new Map());
    let slot=row.get(id);
    if(!slot)row.set(id,slot={});
    this.identity=slot;
    Object.freeze(this);
  }
}

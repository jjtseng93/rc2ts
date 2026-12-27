import {OpaqueTypeKey} from "../output/rustc_type_ir/src/opaque_ty";
import {GenericArgKind} from "../output/rustc_type_ir/src/generic_arg";
import type {Region,Interner} from "../output/rustc_type_ir/src/opaque_ty.imports";
import {Variance} from "../output/rustc_type_ir/src/lib.Variance.enum";
class Slice<T extends {}>{
  constructor(readonly data:T[]){}
  iter(){return this.data;}
}
class VarianceSlice{constructor(readonly data:Variance[]){} iter(){return this.data;}}
class LocalId{into(){return 4;}}
class Cx implements Interner<Cx>{
  declare readonly Ty:string;
  declare readonly LocalOpaqueTyId:LocalId;
  declare readonly GenericArg:Arg;
  declare readonly GenericArgs:Slice<Arg>;
  constructor(readonly variances:Variance[]){}
  variances_of(id:unknown){if(id!==4)throw Error("id");return new VarianceSlice(this.variances);}
  mk_args_from_iter(items:{next():Arg|null}){
    const dst:Arg[]=[];
    for(let a=items.next();a!==null;a=items.next())dst.push(a);
    return new Slice(dst);
  }
}
const kind=new GenericArgKind<Cx>();
let visits=0;
class Lifetime{
  constructor(readonly name:string){}
  value(){return this as unknown as Region<Cx>;}
  into(){return new Arg(this.name,{v0:this.value()});}
}
class Arg{
  constructor(readonly name:string,readonly k:{v0:Region<Cx>}|{v1:string}){}
  kind(){visits++;return this.k;}
}
const id=new LocalId(),lifetime=new Lifetime("🦀"),type=new Arg("ty",kind.Type("資料"));
const first=lifetime.into(),lifetimeRef=lifetime.into();
const def:OpaqueTypeKey<Cx>={def_id:id,args:new Slice([first,type,lifetimeRef,type])};
const cx=new Cx([Variance.Bivariant,Variance.Invariant,Variance.Invariant]);
const iter=OpaqueTypeKey.iter_captured_args(def,cx);
console.log(visits);
console.log(iter.next()?.[0],iter.next()?.[1]===lifetimeRef,iter.next()===null,visits);
const changed=OpaqueTypeKey.fold_captured_lifetime_args(def,cx,lt=>{
  if(lt!==lifetime.value())throw Error("wrong lifetime");
  return new Lifetime("🍀").value();
});
console.log(changed.def_id===id,changed.args.data.length,changed.args.data[0]===first,changed.args.data[1]===type,changed.args.data[2]!==lifetimeRef,visits);
const invalid=OpaqueTypeKey.iter_captured_args(def,new Cx([Variance.Covariant]));
try{invalid.next();}catch(error){console.log(String(error));}

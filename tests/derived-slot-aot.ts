import {GenericArgKind} from "../output/rustc_type_ir/src/generic_arg";
import type {Const,Region,Eq} from "../output/rustc_type_ir/src/generic_arg.imports";
import type {Variant} from "../src/compat";

type Ctx={Ty:string|null};
const kinds=new GenericArgKind<Ctx>(),other=new GenericArgKind<Ctx>();
const region={} as Region<Ctx>,constant={} as Const<Ctx>;
const lt=kinds.Lifetime(region),ty=kinds.Type("型別🌿"),ct=kinds.Const(constant),empty=other.Type(null);
const args:Variant<typeof kinds>[]=[lt,ty,ct,empty];
const mapped:Eq<typeof kinds>["Self"][]=args;
console.log(lt.v0===region,ty.v1,ct.v2===constant,"v1" in mapped[3],empty.v1===null);
console.log(other.Type===kinds.Type,other.Type(null)!==empty,kinds.Lifetime(region)!==lt);

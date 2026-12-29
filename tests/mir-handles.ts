// The pointer and box passes query the type. The edit queue itself only
// compares handles by identity, so other callers can supply opaque handles.
import type {AdtDef,Ty as ValueTy} from "../output/rustc_mir_transform/src/elaborate_box_derefs.api";
import type {Span,Ty as Handle,Region} from "../output/rustc_middle/src/mir/mod.mut";
type T=unknown;
type Value=ValueTy<T>;
export interface Kind extends Handle<T>{}
export class Kind{
    asTy():Value{return this;}
    constructor(private def:AdtDef<T>|null=null,readonly inner:Value|null=null,readonly isBox=false){}
    into(){return {ty:this.asTy()};}
    kind():ReturnType<Value["kind"]>{return this.def&&this.inner?{tag:"Adt" as const,Adt:{adt:this.def,args:[{ty:this.inner}]}}:{tag:"Other" as const};}
    boxed_ty(){return this.isBox?this.inner:null;}
    ty_adt_def(){return this.def;}
    is_enum(){return false;}
    skip_norm_wip(){return this.asTy();}
    instantiate_identity(){return this;}
}
export const span={} as Span,ty={} as Handle<T>,region={} as Region<unknown>;

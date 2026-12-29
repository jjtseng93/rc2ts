export function contextInputs({tables,results}:{tables:string;results:string},bounds:string){
    return `import {HirIdMap as OwnerTable} from "@rc2ts/collections";
import type {Data,HirId,LocalDefId} from "${tables}";
import type * as engine from "${bounds}";
import {FulfillmentEngine as Runtime} from "${bounds}";
import {TypeckResults} from "${results}";
export {Cell,None,type Option} from "@rc2ts/compat";
import {RefCell} from "@rc2ts/sync";
export {LocalDefIdMap,type Vec} from "@rc2ts/collections";
export type {HirId,LocalDefId} from "${tables}";
export type {Ty,InferCtxt} from "${bounds}";
export type LocalModId=readonly [LocalDefId];
export type Span=bigint;
export type TyVid=number;
export type OpaqueTypeStorageEntries=Data<"OpaqueTypeStorageEntries">;
export type DeferredCallResolution<C>=Data<"DeferredCallResolution",C>;
export type FulfillmentError<C>=Data<"FulfillmentError",C>;
export type FulfillmentEngine<C,E>=engine.FulfillmentEngine<C>;
export const FulfillmentEngine=Runtime;
export type HirIdMap<T>=OwnerTable<HirId,T>;
export const HirIdMap=OwnerTable;
export namespace ty{
    export type TypeckResults<C>=import("${results}").TypeckResults<C>;
    export type Const<C>=Data<"Const",C>;
}
export const ty={TypeckResults};
export namespace hir{
    export type InlineAsm<C>=Data<"InlineAsm",C>;
    export type Expr<C>=Data<"Expr",C>;
}
export namespace cast{export type CastCheck<C>=Data<"CastCheck",C>;}
export namespace traits{
    export type ObligationCauseCode<C>=Data<"ObligationCauseCode",C>;
    export interface PredicateObligation<C> extends engine.PredicateObligation<C>{
        has_escaping_bound_vars():boolean;
        debug():string;
    }
}
export interface InferOk<C,T>{
    value:T;
    obligations:readonly traits.PredicateObligation<C>[];
}
interface InferBuilder<C> extends engine.InferCtxtBuilder<C>{
    ignoring_regions():InferBuilder<C>;
    in_hir_typeck():InferBuilder<C>;
}
export interface TyCtxt<C> extends engine.TyCtxt<C>{
    parent_module_from_def_id(id:LocalDefId):LocalModId;
    local_def_id_to_hir_id(id:LocalDefId):HirId;
    infer_ctxt():InferBuilder<C>;
    opaque_types_and_coroutines_defined_by(id:LocalDefId):readonly LocalDefId[];
}
export function span_bug(span:Span,msg:string,obligation:{debug():string}):never{
    const detail=obligation.debug();
    throw Error(msg.split("{:?}").join(detail),{cause:{span,detail}});
}
`;
}

import {members} from "./receiver-types";
import {FieldTypes,recordInit} from "./default-fields";
import {bind,read,print} from "./choice-head";
import type {RecordIndex,RecordScope} from "./record-index";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";
import {definition} from "./expansion-bridge";
import {signature} from "./lint-handler";

function associated(owner:RecordScope,header:string,name:string){
    const rows=[];
    for(const d of owner.source().implementations){
        const open=d.row.indexOf("{",d.start);
        if(!bind(d.row.slice(d.start,open),header))continue;
        for(const m of members(d.row,open))if(m.row[m.start]==="fn"&&m.row[m.start+1]===name&&m.vis==="pub")rows.push(m.row);
    }
    need(rows.length===1,"unresolved constructor "+name);
    return rows[0];
}

export function bodyMode(ctx:RecordIndex){
    const sty=definition(ctx.scope,"TypingMode","type","rustc_middle::ty::sty");
    signature(sty,"pub type TypingMode<'tcx,S=MayBeErased>=ir::TypingMode<TyCtxt<'tcx>,S>;");
    const mode=definition(sty,"ir::TypingMode","enum","rustc_type_ir::infer_ctxt");
    signature(mode,"Typeck{defining_opaque_types_and_generators:I::LocalDefIds}");
    const interner=definition(mode,"Interner","trait","rustc_type_ir::interner");
    signature(interner,"fn opaque_types_and_coroutines_defined_by(self,defining_anchor:Self::LocalDefId,)->Self::LocalDefIds;");
    const header="impl<I:Interner> TypingMode<I,CantBeErased>";
    const row=associated(mode,header,"typeck_for_body");
    const a=read(row,`pub fn typeck_for_body(@cx:I,@id:I::LocalDefId)->TypingMode<I>{
        TypingMode::Typeck{defining_opaque_types_and_generators:@cx.opaque_types_and_coroutines_defined_by(@id),}
    }`);
    const ts=print(a,`import {Interner,TypingMode,LocalDefId} from "./infer_ctxt.anchor";
export function typeck_for_body<I extends Interner>(@cx:I,@id:LocalDefId):TypingMode<I>{
    return TypingMode.Typeck<I>({defining_opaque_types_and_generators:@cx.opaque_types_and_coroutines_defined_by(@id)});
}
`);
    checkSimilarity(mode.id,"use crate::Interner;"+header+"{"+row.join(" ")+"}",ts);
    ctx.provide(mode,"anchor",`export interface LocalDefId{readonly local_def_index:number}
export interface Interner{
    opaque_types_and_coroutines_defined_by(id:LocalDefId):readonly LocalDefId[];
}
export interface TypingMode<I extends Interner>{
    readonly kind:"Typeck";
    readonly defining_opaque_types_and_generators:readonly LocalDefId[];
}
export const TypingMode={
    Typeck<I extends Interner>(data:Pick<TypingMode<I>,"defining_opaque_types_and_generators">):TypingMode<I>{
        return {kind:"Typeck",defining_opaque_types_and_generators:data.defining_opaque_types_and_generators};
    },
};
`);
    return ctx.provide(mode,"body",ts);
}

const resultImports=`
use rustc_abi::{FieldIdx,VariantIdx};
use rustc_data_structures::fx::{FxIndexMap,FxIndexSet};
use rustc_data_structures::unord::UnordSet;
use rustc_errors::ErrorGuaranteed;
use rustc_hir::def::DefKind;
use rustc_hir::def_id::{DefId,LocalDefId,LocalDefIdMap};
use rustc_hir::{BindingMode,HirId,ItemLocalMap,ItemLocalSet,OwnerId};
use rustc_span::Span;
use crate::hir::place::Place as HirPlace;
use crate::mir::FakeReadCause;
use crate::traits::ObligationCause;
use crate::ty::{self,CanonicalPolyFnSig,ClosureSizeProfileData,GenericArgs,Ty};`;

export function bodyResults(ctx:RecordIndex){
    const s=ctx.scope,owner=definition(s,"ty::TypeckResults","struct","rustc_middle::ty::typeck_results");
    const hir=definition(owner,"OwnerId","struct","rustc_hir_id");
    signature(hir,"pub struct OwnerId{pub def_id:LocalDefId,}");
    signature(hir,"pub struct HirId{pub owner:OwnerId,pub local_id:ItemLocalId,}");
    const row=owner.source().items.get("TypeckResults")!.row;
    const rec=read(row.slice(row.indexOf("pub")),"pub struct TypeckResults<'tcx> @@fields");
    const header="impl<'tcx> TypeckResults<'tcx>";
    const init=associated(owner,header,"new");
    const a=read(init,`pub fn new(hir_owner:OwnerId)->TypeckResults<'tcx>{ TypeckResults @@values }`);
    const types=new FieldTypes("tcx");
    const model=types.model("TypeckResults",rec.fields);
    for(const type of types.types){
        if(["Option","Result","Vec"].includes(type))continue;
        need(owner.find(type.split("::")),"missing typeck record type "+type);
    }
    const defaults=recordInit(a.values,model.fields,new Set(["hir_owner"]),({type},expr)=>{
        const t=type[0],value=expr.join("");
        if(t==="Option"&&value==="None")return value;
        need(value==="Default::default()","non-default field value");
        if(t==="ty"&&type[2]==="MinCaptureInformationMap")return "new LocalDefIdMap()";
        if(["ItemLocalMap","ItemLocalSet","LocalDefIdMap","FxIndexMap","FxIndexSet"].includes(t))return "new "+t+"()";
        if(t==="UnordSet")return t+".default()";
        need(t==="Vec","unresolved default for "+t);
        return "[]";
    });
    const imports=[...new Set([...types.types].map(n=>n.split("::")[0]))];
    const ts=`import {${imports.join(",")},None} from "./typeck_results.tables";

${model.ts}
export class TypeckResults<tcx> {
    static new<tcx>(hir_owner:OwnerId):TypeckResults<tcx>{
        return {
${defaults}
        };
    }
}
`;
    checkSimilarity(owner.id,[resultImports,row.join(" "),header+"{"+init.join(" ")+"}"].join("\n"),ts);
    const aliases=ctx.provide(owner,"tables",resultsApi);
    return {tables:aliases,results:ctx.provide(owner,"body",ts)};
}

const resultsApi=`import {LocalDefIdMap} from "@rc2ts/collections";
export {LocalDefIdMap,UnordSet,type Vec} from "@rc2ts/collections";
export {type Result,type Option,None} from "@rc2ts/compat";
export type LocalDefId={readonly local_def_index:number};
export type OwnerId={readonly def_id:LocalDefId};
export type HirId={readonly owner:OwnerId;readonly local_id:{index():number}};
export type DefId={readonly krate:number;readonly index:number};
export type FieldIdx=number;
export type VariantIdx=number;
export type Span=bigint;
export type Ty<C>=object&{readonly interner?:C};
declare const data:unique symbol;
export type Data<K,C=never>={readonly [data]:readonly [K,C]};
export type ErrorGuaranteed=Data<"ErrorGuaranteed">;
export type DefKind=Data<"DefKind">;
export type BindingMode=Data<"BindingMode">;
export type FakeReadCause=Data<"FakeReadCause">;
export type Rust2024IncompatiblePatInfo=Data<"Rust2024IncompatiblePatInfo">;
export type CanonicalUserType<C>=Data<"CanonicalUserType",C>;
export type CanonicalPolyFnSig<C>=Data<"CanonicalPolyFnSig",C>;
export type ClosureSizeProfileData<C>=Data<"ClosureSizeProfileData",C>;
export type GenericArgs<C>=Data<"GenericArgs",C>;
export type HirPlace<C>=Data<"HirPlace",C>;
export type SplattedDef<C>=Data<"SplattedDef",C>;
export type ObligationCause<C>=Data<"ObligationCause",C>;
export type RawHandleData<C>=Data<"RawHandleData",C>;
export namespace ty{
    export namespace adjustment{
        export type Adjustment<C>=Data<"Adjustment",C>;
        export type PatAdjustment<C>=Data<"PatAdjustment",C>;
    }
    export type FnSig<C>=Data<"FnSig",C>;
    export type DefinitionSiteHiddenType<C>=Data<"DefinitionSiteHiddenType",C>;
    export type MinCaptureInformationMap<C>=LocalDefIdMap<Data<"RootVariableMinCaptureList",C>>;
    export type Predicate<C>=Data<"Predicate",C>;
}
export type ItemLocalMap<V>=Map<number,V>;
export const ItemLocalMap=Map;
export type ItemLocalSet=Set<number>;
export const ItemLocalSet=Set;
export class FxIndexMap<K extends LocalDefId,V extends {}> extends LocalDefIdMap<V,K>{}
// Only default construction and size observation are needed. No JS
// identity-based membership is exposed for pairs of solver predicates.
export class FxIndexSet<T>{
    private readonly entries=new Set<T>();
    len(){return this.entries.size;}
    is_empty(){return this.entries.size===0;}
}
`;

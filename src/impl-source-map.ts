import {variantFunctions} from "./debug-variants";
import {bind,print,type Captures} from "./choice-head";
import {definition,distinct} from "./expansion-bridge";
import {members} from "./receiver-types";
import {shape} from "./record-repetitions";
import {signature} from "./lint-handler";
import type {RecordIndex,RecordScope} from "./record-index";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";

// Keep the nested mapper in rustc_middle. The generic tuple-variant
// constructor and match table are derived from the checked data layout.
export function implSourceMap(ctx:RecordIndex,traits:RecordScope){
  const item=`pub enum ImplSource<'tcx, N> {
    UserDefined(ImplSourceUserDefinedData<'tcx, N>),
    Param(ThinVec<N>),
    Builtin(BuiltinImplSource, ThinVec<N>),
}`;
  const record=`pub struct ImplSourceUserDefinedData<'tcx, N> {
    pub impl_def_id: DefId,
    pub args: GenericArgs<'tcx>,
    pub nested: ThinVec<N>,
}`;
  const method=`fn map<M, F>(self, @f: F) -> ImplSource<'tcx, M>
    where
        F: FnMut(N) -> M,
    {
        match self {
            ImplSource::UserDefined(@i) => ImplSource::UserDefined(ImplSourceUserDefinedData {
                impl_def_id: @i.impl_def_id,
                args: @i.args,
                nested: @i.nested.into_iter().map(@f).collect(),
            }),
            ImplSource::Param(@n) => ImplSource::Param(@n.into_iter().map(@f).collect()),
            ImplSource::Builtin(@source, @others) => {
                ImplSource::Builtin(@source, @others.into_iter().map(@f).collect())
            }
        }
    }`;
  signature(traits,item);
  signature(traits,record);
  const found:Captures[]=[];
  for(const {row,start} of traits.source().implementations){
    const open=row.indexOf("{",start);
    if(!shape(row.slice(start,open),"impl<'tcx,N> ImplSource<'tcx,N>"))continue;
    for(const d of members(row,open)){
      const a=d.vis==="pub"&&bind(d.row.slice(d.start),method);
      if(a)found.push(a);
    }
  }
  need(found.length===1,"implementation mapper");
  const [a]=found;
  for(const keys of [["i"],["n"],["source","others"]]){
    distinct(["self","ImplSource",a.f[0],...keys.map(k=>a[k][0])]);
  }
  definition(traits,"DefId","struct","rustc_span::def_id");
  definition(traits,"GenericArgs","struct","rustc_middle::ty::generic_args");
  const builtin=traits.find(["BuiltinImplSource"]);
  need(builtin?.kind==="enum"&&builtin.owner.id==="rustc_type_ir::solve","builtin implementation origin");
  signature(traits,"use thin_vec::ThinVec;");
  const def=ctx.typeImport(ctx.scope,["rustc_span","def_id","DefId"],true);
  const bi=ctx.typeImport(ctx.scope,["rustc_middle","traits","BuiltinImplSource"],true);
  const args="tcx,N";
  const fields=new Map([
    ["UserDefined",{params:["ImplSourceUserDefinedData<tcx,N>"],nested:"ImplSourceUserDefinedData"}],
    ["Param",{params:["ThinVec<N>"]}],
    ["Builtin",{params:["BuiltinImplSource","ThinVec<N>"]}],
  ]);
  const table=variantFunctions({name:"ImplSource",param:args,fields},true,true);
  ctx.provide(traits,"impl.inputs",`import type * as source from "./mod.impl";
import type {BuiltinImplSource} from "${bi}";
import type {ThinVec} from "@rc2ts/collections";
import {variant,type Variant,type Arms} from "@rc2ts/host";
export type {ThinVec,BuiltinImplSource,Variant};
export type {DefId} from "${def}";
export type Slot<T,K extends string>=T extends Record<K,infer V>?V:never;
export type GenericArgs<T>=Slot<T,"GenericArgs">;
export type FnMut<N,M>=(item:N)=>M;
${table.join("\n")}`);
  const source=`use rustc_hir::def_id::DefId;
use thin_vec::ThinVec;
pub use crate::traits::solve::BuiltinImplSource;
use crate::ty::GenericArgs;
${item}
impl<'tcx,N> ImplSource<'tcx,N>{
    pub ${print(a,method)}
}
${record}`;
  const ts=print(a,`import {DefId,ThinVec,BuiltinImplSource,GenericArgs,Variant,FnMut,matchImplSource,ImplSource} from "./mod.impl.inputs";
export type ImplSource<tcx,N>=Variant<{
    UserDefined:[ImplSourceUserDefinedData<tcx,N>],
    Param:[ThinVec<N>],
    Builtin:[BuiltinImplSource,ThinVec<N>],
},"UserDefined">;

export function map<tcx,N,M>(self:ImplSource<tcx,N>,@f:FnMut<N,M>):ImplSource<tcx,M>{
    return matchImplSource(self,{
        UserDefined:@i=>ImplSource.UserDefined({
            impl_def_id:@i.impl_def_id,
            args:@i.args,
            nested:@i.nested.into_iter().map(@f).collect(),
        }),
        Param:@n=>ImplSource.Param(@n.into_iter().map(@f).collect()),
        Builtin:(@source,@others)=>ImplSource.Builtin(@source,@others.into_iter().map(@f).collect()),
    });
}
export interface ImplSourceUserDefinedData<tcx,N>{
    impl_def_id:DefId;
    args:GenericArgs<tcx>;
    nested:ThinVec<N>;
}
`);
  checkSimilarity(traits.id+"::ImplSource",source,ts);
  return ctx.provide(traits,"impl",ts);
}

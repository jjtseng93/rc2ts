// The mutable walks require indexed MIR loans and the actual upstream
// inverse. The latter belongs to IndexSlice, separate from the JS rows.
import {moduleSpec,publishPortions} from "./collection-graph";
import {visitorLoop} from "./filter-visitors";
import {unitImpl,flowTrait} from "./flow-traits";
import {signature} from "./lint-handler";
import {remapVisitor} from "./mut-locals";
import {find,same} from "./query-contract";
import type {RecordIndex,RecordBinding,Declaration} from "./record-index";
import {shape,requireShape} from "./record-repetitions";
import {members} from "./receiver-types";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";
import type {Use} from "./use";

function inverse(ctx:RecordIndex,b:RecordBinding){
  const s=b.owner;
  const candidates=s.source().implementations.filter(impl=>
    shape(impl.row.slice(impl.start,impl.row.indexOf("{")),"impl<I:Idx,J:Idx> IndexSlice<I,J>"));
  const methods=candidates.flatMap(impl=>[...members(impl.row,impl.row.indexOf("{"))].filter(item=>item.row[item.start+1]==="invert_bijective_mapping"));
  need(methods.length===1&&methods[0].vis==="pub","ambiguous inversion");
  const item=methods[0],row=item.row.slice(item.start);
  requireShape(row,`
    fn invert_bijective_mapping(&self)->IndexVec<J,I>{
        debug_assert_eq!(
            self.iter().map(|x| x.index() as u128).sum::<u128>(),
            (0..self.len() as u128).sum::<u128>(),
            "The values aren't 0..N in input {self:?}",
        );
        let mut inverse=IndexVec::from_elem_n(Idx::new(0), self.len());
        for (i1,&i2) in self.iter_enumerated(){inverse[i2]=i1;}
        debug_assert_eq!(
            inverse.iter().map(|x| x.index() as u128).sum::<u128>(),
            (0..inverse.len() as u128).sum::<u128>(),
            "The values aren't 0..N in result {self:?}",
        );
        inverse
    }`,{});
  same(s,"IndexVec",find(ctx.scope,"IndexVec"));
  same(s,"Idx",find(ctx.scope,"rustc_index::Idx"));
  need(s.prelude("debug_assert_eq"),"shadowed debug_assert_eq");
  const source="impl<I:Idx,J:Idx> IndexSlice<I,J>{pub "+row.join(" ")+"}";
  const ts=`import { Idx, IndexSlice, debug_assert_eq, range, u128 } from "@rc2ts/idx";

export class IndexVec<I extends Idx, J extends Idx> extends IndexSlice<I, J> {
    public invert_bijective_mapping(): IndexSlice<J, I> {
        let self = this;
        debug_assert_eq(
            self.iter().map(x => u128(Idx.index(x))).sum<u128>(),
            range(0, u128(self.len())).sum<u128>(),
            "The values aren't 0..N in input {self:?}", self,
        );

        let inverse = IndexVec.from_elem_n<J, I>(Idx.new(0), self.len());
        for (let [i1, i2] of self.iter_enumerated()) {
            inverse.set(i2, i1);
        }

        debug_assert_eq(
            inverse.iter().map(x => u128(Idx.index(x))).sum<u128>(),
            range(0, u128(inverse.len())).sum<u128>(),
            "The values aren't 0..N in result {self:?}", self,
        );
        return inverse;
    }
}
`;
  checkSimilarity(s.id+"::invert_bijective_mapping",source,ts);
  const path=moduleSpec(s)+"/inverse";
  ctx.provide(s,"inverse",ts,path);
  return path;
}

export function permutationInputs(ctx:RecordIndex,uses:Use[],passes:Declaration[]){
  const s=ctx.scope,mir=find(s,"Body").owner;
  const imports=new Set(["rustc_index::bit_set::DenseBitSet","rustc_index::IndexSlice","rustc_index::IndexVec",
    "rustc_middle::mir::visit::MutVisitor","rustc_middle::mir::visit::PlaceContext","rustc_middle::mir::visit::Visitor",
    "rustc_middle::mir","rustc_middle::ty::TyCtxt","crate::PassPolicy"]);
  for(const u of uses){
    const path=u.path.join("::");
    need(!u.vis&&!u.extern&&u.glob===(path==="rustc_middle::mir")&&imports.delete(path)&&
      (u.glob||u.local===u.path.at(-1)),"unresolved permutation import "+path);
  }
  need(!imports.size&&mir.id==="rustc_middle::mir"&&s.prelude("debug_assert_eq"),"incomplete permutation prelude");
  for(const k of ["Terminator","Location","BasicBlock","Local","START_BLOCK"])same(s,k,find(mir,k));
  for(const k of ["MutVisitor","PlaceContext","Visitor"])same(s,k,find(mir,"visit::"+k));
  const pass=passes.map(d=>unitImpl(s,d));
  const model=flowTrait(ctx,pass[0],visitorLoop);
  need(pass.every(p=>p.trait.owner===pass[0].trait.owner&&p.receiver.binding?.owner===find(s,"TyCtxt").owner)&&
    !model.reads.length&&s.parent?.()===pass[0].trait.via,"inconsistent pass scopes");
  publishPortions(ctx,model.portions);
  const bits=find(s,"DenseBitSet").owner,blocks=find(mir,"BasicBlocks").owner;
  signature(bits,"pub fn new_empty(domain_size:usize)->DenseBitSet<T>");
  signature(bits,"pub fn insert(&mut self,value:T)->bool");
  signature(find(s,"TyCtxt").owner,"place_elems:pub mk_place_elems(PlaceElem<'tcx>),");
  signature(mir,"pub arg_count:usize,");
  signature(mir,"pub fn return_ty(&self)->Ty<'tcx>{self.local_decls[RETURN_PLACE].ty}");
  signature(blocks,"pub fn reverse_postorder(&self)->&[BasicBlock]");
  for(const name of ["as_mut","as_mut_preserves_cfg"])
    signature(blocks,"pub fn "+name+"(&mut self)->&mut IndexVec<BasicBlock,BasicBlockData<'tcx>>");
  signature(mir.child("terminator"),"pub fn successors_mut<'a>(&'a mut self,f:impl FnMut(&'a mut BasicBlock)){self.kind.successors_mut(f)}");
  const index=find(mir,"Local");
  need(index.indexMax&&index.indexType,"missing local bounds");
  need(!!find(s,"BasicBlock").indexMax,"unresolved block index");
  const path=inverse(ctx,find(s,"IndexSlice"));
  const api=moduleSpec(mir)+"/permute";
  const paths=remapVisitor(ctx,find(s,"MutVisitor"),api);
  const data=moduleSpec(mir)+"/walk";
  ctx.provide(s,"api",`import { Idx, CopyIndices, Rows } from "@rc2ts/idx";
import { IndexVec as Permutation } from "${path}";
import type * as walk from "${data}";
import type { BasicBlock } from "${data}";
import type {TyCtxt as Context} from "./@pass_manager";
export { Cow, type mut, DenseBitSet, Rows, usize, std, IndexSlice } from "@rc2ts/idx";
export type * as rustc_index from "@rc2ts/idx";
export { type BasicBlock, START_BLOCK, Location } from "${data}";
export type Local=walk.Local;
import {newtype_index} from "@rc2ts/collections";
const local = newtype_index<walk.Local>(${index.indexMax});
export const Local={from_usize:(n:number)=>local.from_usize(n)};
export type IndexVec<I extends Idx,J extends Idx>=Permutation<I,J>;
export const IndexVec={
    new<I extends Idx,J extends Idx>(){return new Permutation<I,J>();},
    from<I extends Idx>(slice:readonly I[]){return new CopyIndices(slice,Permutation<I,I>);}
};
export type TyCtxt<T>=Context<T> & {
    mk_place_elems(elems:readonly walk.PlaceElem<T>[]):readonly walk.PlaceElem<T>[];
};
export type Terminator<T>=walk.Terminator<T> & {
    successors_mut(f:(succ:{value:BasicBlock})=>void):void;
};
export type Block<T>=walk.BasicBlockData<T> & {terminator:Terminator<T>};
export interface BasicBlocks<T>{
    reverse_postorder():readonly BasicBlock[];
    as_mut():Rows<BasicBlock,Block<T>>;
    as_mut_preserves_cfg():Rows<BasicBlock,Block<T>>;
    iter_enumerated():{index:BasicBlock,value:Block<T>}[];
}
export type Body<T>=Omit<walk.Body<T>,"local_decls"|"basic_blocks"> & {
    basic_blocks:BasicBlocks<T>;
    local_decls:Rows<walk.Local,walk.LocalDecl<T>>;
    arg_count:number;
    return_ty():walk.Ty<T>;
};

export {debug_assert_eq} from "@rc2ts/collections";
`,api);
  return {...paths,api:ctx.relative(s,"api"),root:ctx.relative(pass[0].trait.via,"api",true)};
}

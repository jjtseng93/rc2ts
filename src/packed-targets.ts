import {definition} from "./expansion-bridge";
import {signature} from "./lint-handler";
import {same,find} from "./query-contract";
import type {RecordIndex,RecordScope} from "./record-index";
import {project} from "./temp-projections";
import {need} from "./traversal-model";

export function packedTargets(ctx:RecordIndex,mir:RecordScope){
  const term=mir.child("terminator"),syntax=mir.child("syntax");
  need(term&&syntax,"terminator methods");
  same(term,"SwitchTargets",find(mir,"SwitchTargets"));
  same(term,"BasicBlock",find(mir,"BasicBlock"));
  signature(syntax,"#[derive(Debug, Clone, TyEncodable, TyDecodable, StableHash, PartialEq)] pub struct SwitchTargets{pub(super) values:SmallVec<[Pu128;1]>,pub(super) targets:SmallVec<[BasicBlock;2]>,}");
  const packed=definition(term,"Pu128","struct","rustc_data_structures::packed");
  signature(packed,"pub struct Pu128(pub u128);");
  signature(packed,"impl Pu128{#[inline] pub fn get(self)->u128{self.0}}");
  // Pu128 is repr(packed) around a u128. get() and *bb are both
  // identity reads, so the wrapper is a lazy zip of two native slices.
  signature(term,"pub struct SwitchTargetsIter<'a>{inner:iter::Zip<slice::Iter<'a,Pu128>,slice::Iter<'a,BasicBlock>>,}");
  signature(term,`impl<'a> Iterator for SwitchTargetsIter<'a>{
      type Item=(u128,BasicBlock);
      #[inline] fn next(&mut self)->Option<Self::Item>{
        self.inner.next().map(|(val,bb)|(val.get(),*bb))
      }
      #[inline] fn size_hint(&self)->(usize,Option<usize>){self.inner.size_hint()}
  }`);
  ctx.provide(term,"vec",`import {Pu128, SmallVec} from "@rc2ts/mir";
export {Pu128, SmallVec, type SwitchSlice as Slice, SwitchIterator as Iterator, switchIter as iter, smallvec, switchBug as bug} from "@rc2ts/mir";
import type {SwitchTargets} from "types/rustc_middle/mir/syntax";
import type {BasicBlock} from "types/rustc_middle/mir";
export type {BasicBlock};
export type {u128} from "@rc2ts/compat";
export interface Table extends SwitchTargets {}
export class Table {
    protected values:SmallVec<Pu128>;
    protected targets:SmallVec<BasicBlock>;
    protected constructor(data:{values:SmallVec<Pu128>;targets:SmallVec<BasicBlock>}){
        this.values=data.values;
        this.targets=data.targets;
    }
}
`);
  return project(ctx,term,"table",[
    `use rustc_data_structures::packed::Pu128;`,
    `use rustc_span::bug;`,
    `use smallvec::{SmallVec, smallvec};`,
    `use super::*;`,
    ["impl SwitchTargets",
      `pub fn new(targets: impl Iterator<Item = (u128, BasicBlock)>, otherwise: BasicBlock) -> Self { let (values, mut targets): (SmallVec<_>, SmallVec<_>) = targets.map(|(v, t)| (Pu128(v), t)).unzip(); targets.push(otherwise); Self { values, targets } }`,
      `pub fn static_if(value: u128, then: BasicBlock, else_: BasicBlock) -> Self { Self { values: smallvec![Pu128(value)], targets: smallvec![then, else_] } }`,
      `pub fn otherwise(&self) -> BasicBlock { *self.targets.last().unwrap() }`,
      `pub fn iter(&self) -> SwitchTargetsIter<'_> { SwitchTargetsIter { inner: iter::zip(&self.values, &self.targets) } }`,
      `pub fn all_targets(&self) -> &[BasicBlock] { &self.targets }`,
      `pub fn all_targets_mut(&mut self) -> &mut [BasicBlock] { &mut self.targets }`,
      `pub fn all_values(&self) -> &[Pu128] { &self.values }`,
      `pub fn all_values_mut(&mut self) -> &mut [Pu128] { &mut self.values }`,
      `pub fn target_for_value(&self, value: u128) -> BasicBlock { self.iter().find_map(|(v, t)| (v == value).then_some(t)).unwrap_or_else(|| self.otherwise()) }`,
      `pub fn add_target(&mut self, value: u128, bb: BasicBlock) { let value = Pu128(value); if self.values.contains(&value) { bug!("target value {:?} already present", value); } self.values.push(value); self.targets.insert(self.targets.len() - 1, bb); }`,
    ],
  ],`import {Pu128,bug,SmallVec,smallvec,iter,BasicBlock,u128,Iterator,Slice,Table} from "./terminator.vec";
export class SwitchTargets extends Table{
    static new(targets_:Iterator<{v:u128,t:BasicBlock}>,otherwise:BasicBlock){
        let [values,targets]:[SmallVec<Pu128>,SmallVec<BasicBlock>]=targets_.map(({v,t})=>[Pu128(v),t]).unzip();
        targets.push(otherwise);
        return new this({values,targets})
    }
    static static_if(value:u128,then:BasicBlock,else_:BasicBlock){
        return new this({values:smallvec(Pu128(value)),targets:smallvec(then,else_)})
    }
    public otherwise():BasicBlock{
        return this.targets.last().unwrap()
    }
    clone(){return new SwitchTargets({values:this.values.clone(),targets:this.targets.clone()})}
    public iter():iter.Zip<Pu128,BasicBlock>{
        return iter.zip(this.values,this.targets)
    }
    public all_targets():Slice<BasicBlock>{
        return this.targets
    }
    public all_targets_mut():SmallVec<BasicBlock>{
        return this.targets
    }
    public all_values():Slice<Pu128>{
        return this.values
    }
    public all_values_mut():SmallVec<Pu128>{
        return this.values
    }
    public target_for_value(value:u128):BasicBlock {
        return this.iter().find_map(({v,t})=>BigInt(v)==value?t:null).unwrap_or_else(()=>this.otherwise())
    }

    public add_target(value_:u128,bb:BasicBlock){
        let self=this; let value=Pu128(value_);
        if(self.values.contains(value)){
            bug("target value {:?} already present",value);
        }
        self.values.push(value);
        self.targets.insert(self.targets.len()-1,bb);
    }
}
`);
}

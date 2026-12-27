// Bind each edge variant to the MIR definition. The client supplies the
// terminator and predecessor cache, while the branching and propagation run
// in the generated implementations of the direction trait.
import {binding} from "./flow-bindings";
import {item} from "./fragment";
import {sameBinding} from "./input-shapes";
import {signature} from "./lint-handler";
import type {RecordIndex} from "./record-index";
import {requireShape,type Capture} from "./record-repetitions";
import {checkSimilarity} from "./similarity";
import {publicField} from "./visitor-body";
import {substitute} from "./visitor-walker";

export function directionInputs(ctx:RecordIndex,n:Capture,effect:string){
  const s=ctx.scope,owner=binding(s,n.edgeType,"enum").owner;
  const root=binding(s,n.index,"struct").owner;
  const visitor=binding(s,n.visitor,"trait"),analysis=binding(s,n.analysisType,"trait");
  const switchType=binding(s,n.targetIndex,"enum");
  if(analysis.owner!==switchType.owner||!sameBinding(visitor.owner.find([n.analysisType]),analysis)||
    !sameBinding(visitor.owner.find([n.index]),binding(s,n.index))||
    !sameBinding(visitor.owner.find([n.location]),binding(s,n.location))||
    !sameBinding(s.find([n.module,n.edgeType]),binding(s,n.edgeType))||
    !ctx.recordExport?.(visitor.owner,n.visitor,"export class "+n.visitor+"<")||
    binding(s,"bug","macro").owner.id!=="rustc_span::macros")
    throw SyntaxError("unverified direction inputs");
  const code=(line:string)=>substitute(line,n);
  const def=item(owner.source().tokens,"enum",n.edgeType);
  requireShape(def.tokens,`pub enum @edgeType<'@borrow,'@life>{
    None,Single(@index),Double(@index,@index),
    AssignOnReturn{return_:SmallVec<[@index;1]>,cleanup:Option<@index>,place:CallReturnPlaces<'@borrow,'@life>,},
    SwitchInt{targets:&'@borrow SwitchTargets,discr:&'@borrow Operand<'@life>},
  }`,n);
  const key=item(switchType.owner.source().tokens,"enum",n.targetIndex);
  requireShape(key.tokens,"pub enum @targetIndex { Normal(usize), Otherwise, }",n);
  const target=code('export type @targetIndex = { Normal: number } | "Otherwise";\n');
  checkSimilarity(switchType.owner.id+"::"+n.targetIndex,key.tokens.join(" "),target);
  const targetSpec=ctx.provide(switchType.owner,n.targetIndex,target);
  const body=binding(root,n.bodyType,"struct"),entry=binding(root,n.entry,"struct");
  requireShape(publicField(body,n.blocks).type,"@storage<'@life>",n);
  requireShape(publicField(entry,n.statements).type,"ThinVec<Statement<'@life>>",n);
  requireShape(publicField(entry,n.header).type,"Terminator<'@life>",n);
  const store=binding(root,n.storage,"struct").owner;
  signature(store,code("pub type Predecessors=IndexVec<@index,SmallVec<[@index;4]>>;"));
  signature(store,"pub fn predecessors(&self)->&Predecessors{self.cache.predecessors(self)}");
  signature(root,code("pub struct @location{pub @block:@index,pub @offset:usize,}"));
  signature(owner,code("pub fn edges(&self)->@edgeType<'_,'@life>{self.kind.edges()}"));
  signature(owner,code("type Item=(u128,@index);"));
  signature(owner,code("pub fn otherwise(&self)->@index"));
  signature(owner,code("pub fn all_targets(&self)->&[@index]"));
  signature(owner,"pub fn iter(&self)->SwitchTargetsIter<'_>");
  signature(analysis.owner,code("type @domain: Clone + JoinSemiLattice;"));
  signature(analysis.owner,code("fn bottom_value(&self,body:&mir::@bodyType<'@life>)->Self::@domain;"));
  signature(analysis.owner,code("fn get_terminator_edges<'@borrow>(&self,_state:&Self::@domain,terminator:&'@borrow mir::Terminator<'@life>,_location:@location,)->@edgeType<'@borrow,'@life>"));
  signature(analysis.owner,code("fn apply_call_return_effect(&self,_state:&mut Self::@domain,_block:@index,_return_places:CallReturnPlaces<'_,'@life>,)"));
  signature(analysis.owner,code("fn get_switch_int_data(&self,_block:mir::@index,_targets:&mir::SwitchTargets,_discr:&mir::Operand<'@life>,)->Option<Self::SwitchIntData>"));
  signature(analysis.owner,code("fn apply_switch_int_edge_effect(&self,_state:&mut Self::@domain,_data:&Self::SwitchIntData,_target_idx:@targetIndex,)"));
  const callbacks:string[]=[];
  for(const stage of ["early","primary"])for(const input of ["statement","terminator"]){
    const method="apply_"+stage+"_"+input+"_effect",t=input==="statement"?"Statement":"Terminator";
    const p=method==="apply_primary_statement_effect"?"":"_";
    signature(analysis.owner,code("fn "+method+"(&self,"+p+"state:&mut Self::@domain,"+p+input+":&mir::"+t+"<'@life>,"+p+"location:@location,)"));
    callbacks.push('    '+method+'(state: this["@domain"], '+input+': '+(t==="Statement"?"mir.":"")+t+'<$@life>, loc: @location): void;');
    signature(visitor.owner,code("fn visit_after_"+stage+"_"+input+"_effect(&mut self,_state:&A::@domain,_"+input+":&mir::"+t+"<'@life>,_location:@location,)"));
  }
  signature(visitor.owner,code("fn visit_block_exit(&mut self,_state:&A::@domain,_block:@index)"));
  const operand=ctx.typeImport(s,[n.module,"Operand"],true);
  if(ctx.typeImport(s,[n.module,"CallReturnPlaces"],true)!==operand)throw SyntaxError("unshared edge payload inputs");
  const local=ctx.inputs(s,[
    'import type { Indexed } from "@rc2ts/collections";',
    'import type { '+n.index+', '+n.location+', mir, '+n.analysisType+' as Base } from '+JSON.stringify(ctx.relative(visitor.owner,"imports"))+';',
    'import type { '+n.targetIndex+' } from '+JSON.stringify(targetSpec)+';',
    'import type { Operand, CallReturnPlaces } from '+JSON.stringify(operand)+';',
    code(`export interface SwitchTargets {
    iter(): Iterable<readonly [bigint, @index]>;
    otherwise(): @index;
    all_targets(): readonly @index[];
}
export type @edgeType<$@borrow, $@life> =
    | { kind: "None" }
    | { kind: "Single", target: @index }
    | { kind: "Double", target: @index, unwind: @index }
    | { kind: "AssignOnReturn", return_: readonly @index[], cleanup: @index | null, place: CallReturnPlaces<$@borrow, $@life> }
    | { kind: "SwitchInt", targets: SwitchTargets, discr: Operand<$@life> };
export interface Terminator<$@life> extends mir.Terminator<$@life> {
    edges(): @edgeType<unknown, $@life>;
}
export interface @entry<$@life> extends mir.@entry<$@life> {
    @statements: readonly mir.Statement<$@life>[];
    @header: Terminator<$@life>;
}
export interface @bodyType<$@life> extends mir.@bodyType<$@life> {
    @blocks: Pick<Indexed<@index, @entry<$@life>>, "at" | "len"> & {
        predecessors(): Pick<Indexed<@index, readonly @index[]>, "at">;
    };
}
interface Domain {
    clone(): this;
    clone_from(other: this): void;
}
export interface @analysisType<$@life> extends Base<$@life> {
    readonly @domain: Domain;
    readonly SwitchIntData: {};
    bottom_value(body: @bodyType<$@life>): this["@domain"];
${callbacks.join("\n")}
    get_terminator_edges(state: this["@domain"], terminator: Terminator<$@life>, loc: @location): @edgeType<unknown, $@life>;
    apply_call_return_effect(state: this["@domain"], block: @index, place: CallReturnPlaces<unknown, $@life>): void;
    get_switch_int_data(block: @index, targets: SwitchTargets, discr: Operand<$@life>): this["SwitchIntData"] | null;
    apply_switch_int_edge_effect(state: this["@domain"], data: this["SwitchIntData"], idx: @targetIndex): void;
}
`),
  ].join("\n"));
  ctx.provide(s,"imports",[
    'export type * as '+n.module+' from '+JSON.stringify(local)+';',
    'export type { '+n.index+', '+n.location+' } from '+JSON.stringify(ctx.relative(visitor.owner,"imports"))+';',
    'export type { '+n.edgeType+', '+n.analysisType+' } from '+JSON.stringify(local)+';',
    'export type { '+n.visitor+' } from '+JSON.stringify(ctx.link(visitor.owner))+';',
    'export type { '+n.targetIndex+' } from '+JSON.stringify(targetSpec)+';',
    'export { '+n.tag+', type '+n.key+', '+n.build+' } from '+JSON.stringify(effect)+';',
    'export { bug } from "@rc2ts/compat";',
    'export { usize } from "@rc2ts/collections";',""
  ].join("\n"));
}

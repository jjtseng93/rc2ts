import {basename} from "node:path";
import {read} from "./choice-head";
import {distinct} from "./expansion-bridge";
import {checkImports,cycleInputs} from "./graph-cycle-inputs";
import type {Row} from "./item-syntax";
import {need} from "./traversal-model";
import type {ResolveUse} from "./use";
import {visitorSource} from "./visitor-source";

// A dense index for a subgraph maps to its insertion position. Idx::index
// and the two From conversions are numeric identities after the check in
// Idx.new. Keep the component index branded separately with its own bound.
function subgraph(t:Row){
  return {a:read(t,`#[derive(Clone, Copy, Debug, Eq, Hash, PartialEq)]
struct @StaticNodeIdx(usize);
impl Idx for @StaticNodeIdx {
    fn new(idx: usize) -> Self {
        Self(idx)
    }
    fn index(self) -> usize {
        self.0
    }
}
impl From<usize> for @StaticNodeIdx {
    fn from(value: usize) -> Self {
        @StaticNodeIdx(value)
    }
}
newtype_index! {
    #[orderable]
    struct @StaticSccIdx {}
}
struct @StaticRefGraph<'a, 'tcx> {
    @statics: &'a FxIndexSet<DefId>,
    used_map: &'a UnordMap<MonoItem<'tcx>, Vec<MonoItem<'tcx>>>,
}
impl<'a, 'tcx> DirectedGraph for @StaticRefGraph<'a, 'tcx> {
    type Node = @StaticNodeIdx;
    fn num_nodes(&self) -> usize {
        self.@statics.len()
    }
}
impl<'a, 'tcx> Successors for @StaticRefGraph<'a, 'tcx> {
    fn successors(&self, node_idx: @StaticNodeIdx) -> impl Iterator<Item = @StaticNodeIdx> {
        let def_id = self.@statics[node_idx.index()];
        self.used_map[&MonoItem::Static(def_id)].iter().filter_map(|&mono_item| match mono_item {
            MonoItem::Static(def_id) => self.@statics.get_index_of(&def_id).map(|idx| idx.into()),
            _ => None,
        })
    }
}
pub(super) fn @check_static_initializers_are_acyclic<'tcx, 'a, 'b>(
    tcx: TyCtxt<'tcx>,
    @mono_items: &'a [MonoItem<'tcx>],
    @usage_map: &'b UsageMap<'tcx>,
) {
    let @statics: FxIndexSet<DefId> = @mono_items
        .iter()
        .filter_map(|&mono_item| match mono_item {
            MonoItem::Static(def_id) => Some(def_id),
            _ => None,
        })
        .collect();
    if @statics.is_empty() {
        return;
    }
    let graph = @StaticRefGraph { @statics: &@statics, used_map: &@usage_map.used_map };
    let sccs: Sccs<@StaticNodeIdx, @StaticSccIdx> = Sccs::new(&graph);
    let mut @nodes_of_sccs: IndexVec<@StaticSccIdx, Vec<@StaticNodeIdx>> =
        IndexVec::from_elem_n(Vec::new(), sccs.num_sccs());
    for i in graph.iter_nodes() {
        @nodes_of_sccs[sccs.scc(i)].push(i);
    }
    let @is_cyclic = |@nodes_of_scc: &[@StaticNodeIdx]| -> bool {
        match @nodes_of_scc.len() {
            0 => false,
            1 => graph.successors(@nodes_of_scc[0]).any(|x| x == @nodes_of_scc[0]),
            2.. => true,
        }
    };
    for nodes in @nodes_of_sccs.iter_mut().filter(|nodes| @is_cyclic(nodes)) {
        nodes.sort_by_key(|node| tcx.def_span(@statics[node.index()]).lo_hi());
        let head_def = @statics[nodes[0].index()];
        let head_span = tcx.def_span(head_def);
        tcx.dcx().emit_err(diagnostics::@StaticInitializerCyclic {
            span: head_span,
            labels: nodes.iter().map(|&n| tcx.def_span(@statics[n.index()])).collect(),
            head: &tcx.def_path_str(head_def),
            target: &tcx.sess.target.llvm_target,
        });
    }
}`)};
}

function gated(t:Row){
  return {a:read(t,`mod @statics;
pub(super) fn @target_specific_checks<'tcx, 'a, 'b>(
    tcx: TyCtxt<'tcx>,
    @mono_items: &'a [MonoItem<'tcx>],
    @usage_map: &'b UsageMap<'tcx>,
) {
    if tcx.sess.target.options.static_initializer_must_be_acyclic {
        @check_static_initializers_are_acyclic(tcx, @mono_items, @usage_map);
    }
}`)};
}

export function graphCycles(tokens:Row,resolve:ResolveUse){
  if(!resolve.recordIndex||!["MonoItem","TyCtxt","UsageMap"].every(k=>tokens.includes(k)))return;
  if(tokens.includes("static_initializer_must_be_acyclic")){
    const {a,d,notes,emit}=visitorSource(tokens,gated);
    const ctx=resolve.recordIndex(),s=ctx.scope,child=a.statics[0],name=a.check_static_initializers_are_acyclic[0];
    checkImports(s,d,["crate::"+s.id.split("::").slice(1).join("::")+"::"+child+"::"+name]);
    const b=s.find([name]);
    need(!d.modules.length&&b?.owner===s.child(child)&&b?.kind==="fn"&&b.owner.source().items.get(name)?.vis==="super"&&
      ctx.load(b.owner)?.includes("export function "+name+"("),"missing local check");
    distinct([...d.uses.map(u=>u.local),a.target_specific_checks[0],a.mono_items[0],a.usage_map[0],"tcx","Items"]);
    return emit`${notes(0,"use")}import {MonoItem,TyCtxt,UsageMap,Items} from "${ctx.relative(b.owner,"inputs")}"
import {@check_static_initializers_are_acyclic} from "${ctx.relative(b.owner)}"

${notes(0,"fn")}export function @target_specific_checks(
    tcx:TyCtxt,
    @mono_items:Items<MonoItem>,
    @usage_map:UsageMap,
){
${notes(4,"if")}    if(tcx.sess.target.options.static_initializer_must_be_acyclic){
        @check_static_initializers_are_acyclic(tcx,@mono_items,@usage_map)
    }
}
${notes(0).trimEnd()}`;
  }
  if(!["newtype_index","FxIndexSet","Sccs","iter_mut","sort_by_key","lo_hi"].every(k=>tokens.includes(k)))return;
  const {a,d,notes,emit}=visitorSource(tokens,subgraph),ctx=resolve.recordIndex();
  distinct([...d.uses.map(u=>u.local),...Object.values(a).map(v=>v[0]),"Self","tcx","graph","sccs","node_idx","Vec","Items","Some","None","usize","match","iter_nodes"]);
  const {set,traits,scc}=cycleInputs(ctx,d,a.StaticSccIdx[0],a.StaticInitializerCyclic[0]);
  return emit`${notes(0,"use")}import {FxIndexSet} from "${set}"
import {Sccs} from "${scc}"
import {DirectedGraph, Successors, iter_nodes} from "${traits}"
import {UnordMap,DefId,Idx,IndexVec,newtype_index,MonoItem,TyCtxt,UsageMap,diagnostics,Vec,usize,Some,None,Items,match} from "./${basename(ctx.scope.file,".rs")}.inputs"
${notes(0,"struct","StaticNodeIdx")}type @StaticNodeIdx=Idx<"N">
${notes(0,"impl","Idx")}const @StaticNodeIdx={
    new:Idx.new<@StaticNodeIdx>,
${notes(4,"fn","index")}    index(self:@StaticNodeIdx){return self},
${notes(4,"impl","From")}    from(value:usize){return @StaticNodeIdx.new(value)}
}
${notes(0,"newtype_index")}type @StaticSccIdx=Idx<"S">
const @StaticSccIdx=newtype_index<@StaticSccIdx>()
${notes(0,"struct","StaticRefGraph")}class @StaticRefGraph implements DirectedGraph,Successors{
${notes(4,"used_map",":")}    constructor(public @statics:FxIndexSet<DefId>,public used_map:UnordMap<MonoItem,Vec<MonoItem>>){}
${notes(4,"impl")}    declare Node:@StaticNodeIdx
${notes(4,"fn","num_nodes")}    num_nodes(){return this.@statics.len()}
${notes(4,"fn","successors")}    successors(node_idx:@StaticNodeIdx){
        let self=this
        let def_id=self.@statics.at(node_idx)
        return self.used_map.get(MonoItem.Static(def_id)).iter().filter_map(mono_item=>
            match(mono_item,{Static:def_id=>self.@statics.get_index_of(def_id).map(@StaticNodeIdx.from),_:None})
        )
    }
}
${notes(0,"fn","check_static_initializers_are_acyclic")}export function @check_static_initializers_are_acyclic(
    tcx:TyCtxt,
    @mono_items:Items<MonoItem>,
    @usage_map:UsageMap
){
${notes(4,"let","statics")}    let @statics:FxIndexSet<DefId>=@mono_items.iter().filter_map(mono_item=>
        mono_item.match({Static:def_id=>Some(def_id),_:None})
    ).collect()
${notes(4,"if","statics")}    if(@statics.is_empty())return
${notes(4,"let","graph")}    let graph=new @StaticRefGraph(@statics,@usage_map.used_map)
${notes(4,"let","sccs")}    let sccs:Sccs<@StaticNodeIdx,@StaticSccIdx>=Sccs.new(graph,@StaticSccIdx)
${notes(4,"let","mut","nodes_of_sccs")}    let @nodes_of_sccs:IndexVec<@StaticSccIdx,Vec<@StaticNodeIdx>>=
        IndexVec.from_elem_n(Vec.new(),sccs.num_sccs())
${notes(4,"for","i")}    for(let i of iter_nodes(graph)){
        @nodes_of_sccs.at(sccs.scc(i)).push(i)
    }
${notes(4,"let","is_cyclic")}    let @is_cyclic=(@nodes_of_scc:Vec<@StaticNodeIdx>)=>{
        switch(@nodes_of_scc.len()){
            case 0:return false
            case 1:return graph.successors(@nodes_of_scc.at(0)).any(x=>x===@nodes_of_scc.at(0))
            default:return true
        }
    }
${notes(4,"for","nodes")}    for(let nodes of @nodes_of_sccs.iter_mut().filter(nodes=>@is_cyclic(nodes))){
${notes(8,"nodes",".","sort_by_key")}        nodes.sort_by_key(node=>tcx.def_span(@statics.at(node)).lo_hi())
        let head_def=@statics.at(nodes.at(0))
        let head_span=tcx.def_span(head_def)
${notes(8,"tcx",".","dcx")}        tcx.dcx().emit_err(diagnostics.@StaticInitializerCyclic({
            span:head_span,
            labels:nodes.iter().map(n=>tcx.def_span(@statics.at(n))).collect(),
            head:tcx.def_path_str(head_def),
            target:tcx.sess.target.llvm_target,
        }))
    }
}
${notes(0).trimEnd()}`;
}

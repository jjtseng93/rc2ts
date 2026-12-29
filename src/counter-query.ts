import {read} from "./choice-head";
import type {Row} from "./item-syntax";
import type {RecordIndex} from "./record-index";
import {visitorSource} from "./visitor-source";
import {queryCounterInputs} from "./counter-query-inputs";

// Query registration is part of the input. Keep the MIR scan lazy, sort a
// copy of the real nodes stably and preserve the original synthetic head.
export function counterQuery(tokens:Row,get:()=>RecordIndex){
  if(!["Providers","CoverageKind","MappingKind","BasicCoverageBlock","DenseBitSet"].every(t=>tokens.includes(t)))return;
  const {a,d,notes,emit}=visitorSource(tokens,row=>({a:read(row,`
pub(crate) fn @provide(@providers: &mut Providers) {
    @providers.queries.is_eligible_for_coverage = is_eligible_for_coverage;
    @providers.queries.coverage_attr_on = coverage_attr_on;
    @providers.queries.coverage_codegen_info = coverage_codegen_info;
}
fn is_eligible_for_coverage(tcx: TyCtxt<'_>, def_id: LocalDefId) -> bool {
    let def_kind = tcx.def_kind(def_id);
    if !def_kind.is_fn_like() {
        trace!(@@log0);
        return false;
    }
    if matches!(def_kind, DefKind::Fn | DefKind::AssocFn)
        && matches!(tcx.constness(def_id), hir::Constness::Const { always: true })
    {
        trace!(@@log1);
        return false;
    }
    if tcx.codegen_fn_attrs(def_id).flags.contains(CodegenFnAttrFlags::NAKED) {
        trace!(@@log2);
        return false;
    }
    if !tcx.coverage_attr_on(def_id) {
        trace!(@@log3);
        return false;
    }
    true
}
fn coverage_attr_on(tcx: TyCtxt<'_>, def_id: LocalDefId) -> bool {
    if let Some(kind) = find_attr!@@select {
        match kind {
            CoverageAttrKind::On => return true,
            CoverageAttrKind::Off => return false,
        }
    };
    if tcx.is_automatically_derived(def_id.to_def_id()) {
        return false;
    }
    match tcx.opt_local_parent(def_id) {
        Some(parent) => tcx.coverage_attr_on(parent),
        None => true,
    }
}
fn coverage_codegen_info<'tcx>(
    tcx: TyCtxt<'tcx>,
    @instance_def: ty::InstanceKind<'tcx>,
) -> Option<CoverageCodegenInfo> {
    let @mir_body = tcx.instance_mir(@instance_def);
    let @mir_info = @mir_body.coverage_mir_info.as_deref()?;
    let mut @bcbs_seen = DenseBitSet::new_empty(@mir_info.priority_list.len());
    for kind in @all_coverage_in_mir_body(@mir_body) {
        match *kind {
            CoverageKind::VirtualCounter { bcb } => {
                @bcbs_seen.insert(bcb);
            }
            _ => {}
        }
    }
    let mut @bcb_needs_counter =
        DenseBitSet::<BasicCoverageBlock>::new_empty(@mir_info.priority_list.len());
    for @mapping in &@mir_info.mappings {
        match @mapping.kind {
            MappingKind::Code { bcb } => {
                @bcb_needs_counter.insert(bcb);
            }
            MappingKind::Branch { true_bcb, false_bcb } => {
                @bcb_needs_counter.insert(true_bcb);
                @bcb_needs_counter.insert(false_bcb);
            }
        }
    }
    let mut priority_list = @mir_info.priority_list.clone();
    debug_assert_eq!(priority_list[0], priority_list.iter().copied().max().unwrap());
    assert!(!@bcbs_seen.contains(priority_list[0]));
    priority_list[1..].sort_by_key(|&bcb| !@bcbs_seen.contains(bcb));
    let node_counters = make_node_counters(&@mir_info.node_flow_data, &priority_list);
    let @coverage_counters = transcribe_counters(&node_counters, &@bcb_needs_counter, &@bcbs_seen);
    let CoverageCounters {
        phys_counter_for_node, next_counter_id, node_counters, expressions, ..
    } = @coverage_counters;
    Some(CoverageCodegenInfo {
        num_counters: next_counter_id.as_u32(),
        phys_counter_for_node,
        term_for_bcb: node_counters,
        expressions,
    })
}
fn @all_coverage_in_mir_body<'a, 'tcx>(
    @body: &'a Body<'tcx>,
) -> impl Iterator<Item = &'a CoverageKind> {
    @body.basic_blocks.iter().flat_map(|@bb_data| &@bb_data.statements).filter_map(|@statement| {
        match @statement.kind {
            StatementKind::Coverage(ref kind) if !@is_inlined(@body, @statement) => Some(kind),
            _ => None,
        }
    })
}
fn @is_inlined(@body: &Body<'_>, @statement: &Statement<'_>) -> bool {
    let @scope_data = &@body.source_scopes[@statement.source_info.scope];
    @scope_data.inlined.is_some() || @scope_data.inlined_parent_scope.is_some()
}
`)}));
  const {api,base,flow,logs}=queryCounterInputs(get(),d,a);
  return emit`import {CoverageAttrKind,find_attr,Coverage,hir,DefKind,DenseBitSet,CodegenFnAttrFlags,BasicCoverageBlock,CoverageCodegenInfo,CoverageKind,MappingKind,Body,Statement,StatementKind,ty,TyCtxt,Providers,LocalDefId,trace,CounterId,Option,bool,None,Some} from "${api}";
import {make_node_counters} from "${flow}";
import {CoverageCounters,transcribe_counters} from "${base}";

${notes(0,"fn","provide")}export function @provide(@providers:Providers){
    @providers.queries.is_eligible_for_coverage=is_eligible_for_coverage;
    @providers.queries.coverage_attr_on=coverage_attr_on;
    @providers.queries.coverage_codegen_info=coverage_codegen_info;
}
${notes(0,"fn","is_eligible_for_coverage")}function is_eligible_for_coverage(tcx:TyCtxt<unknown>,def_id:LocalDefId):bool{
${notes(4,"let","def_kind")}    let def_kind=tcx.def_kind(def_id);
    if(!def_kind.is_fn_like()){
        trace(${logs[0]})?.(def_id);
        return false;
    }
${notes(4,"if","matches")}    if(def_kind.tag===DefKind.Fn||def_kind.tag===DefKind.AssocFn){
        let constness=tcx.constness(def_id);
        if(constness.tag===hir.Constness.Const&&constness.always){
            trace(${logs[1]})?.(def_id);
            return false;
        }
    }
    if(tcx.codegen_fn_attrs(def_id).flags.contains(CodegenFnAttrFlags.NAKED)){
        trace(${logs[2]})?.(def_id);
        return false;
    }
    if(!tcx.coverage_attr_on(def_id)){
        trace(${logs[3]})?.(def_id);
        return false;
    }
    return true;
}
${notes(0,"fn","coverage_attr_on")}function coverage_attr_on(tcx:TyCtxt<unknown>,def_id:LocalDefId):bool{
${notes(4,"if","let","Some")}    let kind=find_attr(tcx,def_id,Coverage);
    if(kind!==None){
        switch(kind){
            case CoverageAttrKind.On:return true;
            case CoverageAttrKind.Off:return false;
        }
    }
${notes(4,"if","tcx",".","is_automatically_derived")}    if(tcx.is_automatically_derived(def_id.to_def_id()))return false;
${notes(4,"match","tcx",".","opt_local_parent")}    let parent=tcx.opt_local_parent(def_id);
${notes(4,"None","=>","true")}    return parent!==None?tcx.coverage_attr_on(parent):true;
}
${notes(0,"fn","coverage_codegen_info")}function coverage_codegen_info<tcx>(tcx:TyCtxt<tcx>,@instance_def:ty.InstanceKind<tcx>):Option<CoverageCodegenInfo>{
    let @mir_body=tcx.instance_mir(@instance_def);
    let @mir_info=@mir_body.coverage_mir_info;
    if(@mir_info===None)return None;
${notes(4,"let","mut","bcbs_seen")}    let @bcbs_seen=DenseBitSet.new_empty<BasicCoverageBlock>(@mir_info.priority_list.length);
    for(let kind of @all_coverage_in_mir_body(@mir_body)){
        if(kind.tag===CoverageKind.VirtualCounter){
            let {bcb}=kind.VirtualCounter;
            @bcbs_seen.insert(bcb);
        }
    }
${notes(4,"let","mut","bcb_needs_counter")}    let @bcb_needs_counter=DenseBitSet.new_empty<BasicCoverageBlock>(@mir_info.priority_list.length);
    for(let @mapping of @mir_info.mappings){
        switch(@mapping.kind.tag){
            case MappingKind.Code:{
                let {bcb}=@mapping.kind.Code;
                @bcb_needs_counter.insert(bcb);
                break;
            }
            case MappingKind.Branch:{
                let {true_bcb,false_bcb}=@mapping.kind.Branch;
                @bcb_needs_counter.insert(true_bcb);
                @bcb_needs_counter.insert(false_bcb);
                break;
            }
        }
    }
${notes(4,"let","mut","priority_list")}    let priority_list=@mir_info.priority_list.slice();
${notes(4,"debug_assert_eq","!")}    if(!priority_list.length||priority_list.some(bcb=>bcb>priority_list[0]))throw Error("assertion failed");
    if(@bcbs_seen.contains(priority_list[0]))throw Error("assertion failed");
${notes(4,"priority_list","[","1","..")}    priority_list=[priority_list[0],...priority_list.slice(1).sort((a,b)=>+!@bcbs_seen.contains(a)-+!@bcbs_seen.contains(b))];
    let node_counters=make_node_counters(@mir_info.node_flow_data,priority_list);
    let @coverage_counters:CoverageCounters=transcribe_counters(node_counters,@bcb_needs_counter,@bcbs_seen);
    let {phys_counter_for_node,next_counter_id,node_counters:term_for_bcb,expressions}=@coverage_counters;
    return Some({
        num_counters:CounterId.as_u32(next_counter_id),
        phys_counter_for_node,term_for_bcb,expressions
    });
}
function* @all_coverage_in_mir_body<tcx>(@body:Body<tcx>):Iterable<CoverageKind>{
    for(let @bb_data of @body.basic_blocks){
        for(let @statement of @bb_data.statements){
            if(@statement.kind.tag===StatementKind.Coverage&&!@is_inlined(@body,@statement)){
                yield @statement.kind.Coverage;
            }
        }
    }
}
function @is_inlined(@body:Body<unknown>,@statement:Statement<unknown>):bool{
    let @scope_data=@body.source_scopes[@statement.source_info.scope>>>0];
    return @scope_data.inlined!==None||@scope_data.inlined_parent_scope!==None;
}
`+notes(0);
}

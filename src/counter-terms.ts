import {read} from "./choice-head";
import type {Row} from "./item-syntax";
import type {RecordIndex} from "./record-index";
import {visitorSource} from "./visitor-source";
import {counterInputs} from "./counter-inputs";

// A graph preparation function, priority sort, signed partition and
// memoized sum builder form one typed chain. Check both sort directions,
// the filtering order and all stateful entry/replace operations.
export function counterTerms(tokens:Row,get:()=>RecordIndex){
  if(!["partition_map","CounterTerm","DirectedGraph","FxIndexMap","DenseBitSet"].every(t=>tokens.includes(t)))return;
  const {d,notes,emit}=visitorSource(tokens,row=>({a:read(row,`
mod balanced_flow;
pub(crate) mod node_flow;
pub(crate) struct @BcbCountersData {
    pub(crate) @node_flow_data: NodeFlowData<BasicCoverageBlock>,
    pub(crate) @priority_list: Vec<BasicCoverageBlock>,
}
pub(crate) fn @prepare_bcb_counters_data(graph: &CoverageGraph) -> @BcbCountersData {
    let @balanced_graph = BalancedFlowGraph::for_graph(graph, |n| !graph[n].is_out_summable);
    let @node_flow_data = node_flow_data_for_balanced_graph(&@balanced_graph);
    let @priority_list = @make_node_flow_priority_list(graph, @balanced_graph);
    @BcbCountersData { @node_flow_data, @priority_list }
}
fn @make_node_flow_priority_list(
    graph: &CoverageGraph,
    @balanced_graph: BalancedFlowGraph<&CoverageGraph>,
) -> Vec<BasicCoverageBlock> {
    let @is_reloop_node = IndexVec::<BasicCoverageBlock, _>::from_fn_n(
        |node| match graph.successors[node].as_slice() {
            &[succ] => graph.dominates(succ, node),
            _ => false,
        },
        graph.num_nodes(),
    );
    let mut nodes = @balanced_graph.iter_nodes().rev().collect::<Vec<_>>();
    assert_eq!(nodes[0], @balanced_graph.sink);
    nodes[1..].sort_by(|&a, &b| {
        Ordering::Equal
            .then_with(|| Ord::cmp(&graph[a].is_out_summable, &graph[b].is_out_summable))
            .then_with(|| Ord::cmp(&@is_reloop_node[a], &@is_reloop_node[b]).reverse())
            .then_with(|| graph.cmp_in_dominator_order(a, b).reverse())
    });
    nodes
}
pub(crate) fn @transcribe_counters(
    @old: &NodeCounters<BasicCoverageBlock>,
    @bcb_needs_counter: &DenseBitSet<BasicCoverageBlock>,
    @bcbs_seen: &DenseBitSet<BasicCoverageBlock>,
) -> @CoverageCounters {
    let mut new = @CoverageCounters::@with_num_bcbs(@bcb_needs_counter.domain_size());
    for bcb in @bcb_needs_counter.iter() {
        if !@bcbs_seen.contains(bcb) {
            new.@set_node_counter(bcb, CovTerm::Zero);
            continue;
        }
        let (mut pos, mut neg): (Vec<_>, Vec<_>) = @old.counter_terms[bcb]
            .iter()
            .filter(|@term| @bcbs_seen.contains(@term.node))
            .partition_map(|&CounterTerm { node, op }| match op {
                Op::Add => Either::Left(node),
                Op::Subtract => Either::Right(node),
            });
        pos.sort();
        neg.sort();
        let mut @new_counters_for_sites = |@sites: Vec<BasicCoverageBlock>| {
            @sites.into_iter().map(|node| new.@ensure_phys_counter(node)).collect::<Vec<_>>()
        };
        let pos = @new_counters_for_sites(pos);
        let neg = @new_counters_for_sites(neg);
        let @pos_counter = new.@make_sum(&pos).unwrap_or(CovTerm::Zero);
        let @new_counter = new.@make_subtracted_sum(@pos_counter, &neg);
        new.@set_node_counter(bcb, @new_counter);
    }
    new
}
pub(super) struct @CoverageCounters {
    pub(crate) @phys_counter_for_node: FxIndexMap<BasicCoverageBlock, CounterId>,
    pub(crate) @next_counter_id: CounterId,
    pub(crate) @node_counters: IndexVec<BasicCoverageBlock, Option<CovTerm>>,
    pub(crate) @expressions: IndexVec<ExpressionId, Expression>,
    @expressions_memo: FxHashMap<Expression, CovTerm>,
}
impl @CoverageCounters {
    fn @with_num_bcbs(@num_bcbs: usize) -> Self {
        Self {
            @phys_counter_for_node: FxIndexMap::default(),
            @next_counter_id: CounterId::ZERO,
            @node_counters: IndexVec::from_elem_n(None, @num_bcbs),
            @expressions: IndexVec::new(),
            @expressions_memo: FxHashMap::default(),
        }
    }
    fn @ensure_phys_counter(&mut self, bcb: BasicCoverageBlock) -> CovTerm {
        let id = *self.@phys_counter_for_node.entry(bcb).or_insert_with(|| {
            let id = self.@next_counter_id;
            self.@next_counter_id = id + 1;
            id
        });
        CovTerm::Counter(id)
    }
    fn @make_expression(&mut self, lhs: CovTerm, op: Op, rhs: CovTerm) -> CovTerm {
        let @new_expr = Expression { lhs, op, rhs };
        *self.@expressions_memo.entry(@new_expr.clone()).or_insert_with(|| {
            let id = self.@expressions.push(@new_expr);
            CovTerm::Expression(id)
        })
    }
    fn @make_sum(&mut self, @counters: &[CovTerm]) -> Option<CovTerm> {
        @counters
            .iter()
            .copied()
            .reduce(|@accum, @counter| self.@make_expression(@accum, Op::Add, @counter))
    }
    fn @make_subtracted_sum(&mut self, lhs: CovTerm, rhs: &[CovTerm]) -> CovTerm {
        let Some(@rhs_sum) = self.@make_sum(rhs) else { return lhs };
        self.@make_expression(lhs, Op::Subtract, @rhs_sum)
    }
    fn @set_node_counter(&mut self, bcb: BasicCoverageBlock, @counter: CovTerm) -> CovTerm {
        let @existing = self.@node_counters[bcb].replace(@counter);
        assert!(
            @existing.is_none(),
            "node {bcb:?} already has a counter: {existing:?} => {counter:?}"
        );
        @counter
    }
}
`)}));
  const {api,flow}=counterInputs(get(),d);
  return emit`import {Ordering,Ord,FxHashMap,FxIndexMap,IndexVec,DenseBitSet,CounterId,CovTerm,Expression,ExpressionId,Op,CoverageGraph,BasicCoverageBlock,view,Option,Vec,usize,None,debug} from "${api}";
import {NodeCounters,NodeFlowData,node_flow_data_for_balanced_graph} from "${flow}";
import {BalancedFlowGraph} from "${api}";
${notes(0,"struct","BcbCountersData")}export interface @BcbCountersData{
    @node_flow_data:NodeFlowData<BasicCoverageBlock>;
    @priority_list:Vec<BasicCoverageBlock>;
}
${notes(0,"fn","prepare_bcb_counters_data")}export function @prepare_bcb_counters_data(graph:CoverageGraph):@BcbCountersData{
${notes(4,"let","balanced_graph")}    let @balanced_graph=BalancedFlowGraph.for_graph(graph,n=>!graph.at(n).is_out_summable);
    let @node_flow_data=node_flow_data_for_balanced_graph(view(@balanced_graph));
${notes(4,"let","priority_list")}    let @priority_list=@make_node_flow_priority_list(graph,@balanced_graph);
    return {@node_flow_data,@priority_list};
}
${notes(0,"fn","make_node_flow_priority_list")}function @make_node_flow_priority_list(graph:CoverageGraph,@balanced_graph:BalancedFlowGraph<CoverageGraph>):Vec<BasicCoverageBlock>{
${notes(4,"let","is_reloop_node")}    let @is_reloop_node=IndexVec.from_fn_n<BasicCoverageBlock,boolean>(node=>{
        let row=graph.successor_rows[node>>>0];
        return row.length===1?graph.dominates(row[0],node):false;
    },graph.num_nodes());
    let nodes=view(@balanced_graph).nodes().reverse();
${notes(4,"assert_eq","!")}    if(nodes[0]!==@balanced_graph.sink)throw Error("assertion failed");
${notes(4,"nodes","[","1","..")}    let sorted=nodes.slice(1).sort((a,b)=>Ordering.Equal
${notes(8,"then_with")}        ||Ord.cmp(+graph.at(a).is_out_summable,+graph.at(b).is_out_summable)
${notes(8,"then_with")}        ||-Ord.cmp(+@is_reloop_node[a>>>0],+@is_reloop_node[b>>>0])
${notes(8,"then_with")}        ||-graph.cmp_in_dominator_order(a,b));
    return [nodes[0],...sorted];
}
${notes(0,"fn","transcribe_counters")}export function @transcribe_counters(@old:NodeCounters<BasicCoverageBlock>,@bcb_needs_counter:DenseBitSet<BasicCoverageBlock>,@bcbs_seen:DenseBitSet<BasicCoverageBlock>):@CoverageCounters{
    let new_=@CoverageCounters.@with_num_bcbs(@bcb_needs_counter.domain_size());
    for(let bcb of @bcb_needs_counter.iter()){
        if(!@bcbs_seen.contains(bcb)){
${notes(12,"new",".","set_node_counter")}            new_.@set_node_counter(bcb,CovTerm.Zero);
            continue;
        }
        let pos:BasicCoverageBlock[]=[],neg:BasicCoverageBlock[]=[];
        for(let @term of @old.counter_terms.at(bcb)){
${notes(12,"filter")}            if(!@bcbs_seen.contains(@term.node))continue;
            let {node,op}=@term;
            switch(op){
                case Op.Add:pos.push(node);break;
                case Op.Subtract:neg.push(node);break;
            }
        }
${notes(8,"pos",".","sort")}        pos.sort((a,b)=>a-b);
        neg.sort((a,b)=>a-b);
        let @new_counters_for_sites=(@sites:Vec<BasicCoverageBlock>)=>@sites.map(node=>new_.@ensure_phys_counter(node));
        let pos_=@new_counters_for_sites(pos);
        let neg_=@new_counters_for_sites(neg);
        let @pos_counter=new_.@make_sum(pos_)??CovTerm.Zero;
        let @new_counter=new_.@make_subtracted_sum(@pos_counter,neg_);
        new_.@set_node_counter(bcb,@new_counter);
    }
    return new_;
}
${notes(0,"struct","CoverageCounters")}export class @CoverageCounters{
${notes(4,"phys_counter_for_node",":")}    constructor(public @phys_counter_for_node:FxIndexMap<BasicCoverageBlock,CounterId>,public @next_counter_id:CounterId,
${notes(8,"node_counters",":")}        public @node_counters:IndexVec<BasicCoverageBlock,Option<CovTerm>>,
${notes(8,"expressions",":")}        public @expressions:IndexVec<ExpressionId,Expression>,
${notes(8,"expressions_memo",":")}        private @expressions_memo:FxHashMap<Expression,CovTerm>){}
    static @with_num_bcbs(@num_bcbs:usize):@CoverageCounters{
        return new @CoverageCounters(FxIndexMap.default(),CounterId.ZERO,IndexVec.from_elem_n(None,@num_bcbs),IndexVec.new(),FxHashMap.default());
    }
${notes(4,"fn","ensure_phys_counter")}    @ensure_phys_counter(bcb:BasicCoverageBlock):CovTerm{
        let id=this.@phys_counter_for_node.get(bcb);
        if(id===undefined){
            id=this.@next_counter_id;
            this.@next_counter_id=CounterId.from_u32(id+1);
            this.@phys_counter_for_node.set(bcb,id);
        }
        return CovTerm.Counter(id);
    }
    @make_expression(lhs:CovTerm,op:Op,rhs:CovTerm):CovTerm{
        let @new_expr:Expression={lhs,op,rhs};
        return this.@expressions_memo.entry({...@new_expr}).or_insert_with(()=>{
            let id=ExpressionId.from_usize(this.@expressions.length>>>0);
            this.@expressions.push(@new_expr);
            return CovTerm.Expression(id);
        });
    }
${notes(4,"fn","make_sum")}    @make_sum(@counters:readonly CovTerm[]):Option<CovTerm>{
        return @counters.length?@counters.reduce((@accum,@counter)=>this.@make_expression(@accum,Op.Add,@counter)):None;
    }
${notes(4,"fn","make_subtracted_sum")}    @make_subtracted_sum(lhs:CovTerm,rhs:readonly CovTerm[]):CovTerm{
        let @rhs_sum=this.@make_sum(rhs);
        if(@rhs_sum===None)return lhs;
        return this.@make_expression(lhs,Op.Subtract,@rhs_sum);
    }
    @set_node_counter(bcb:BasicCoverageBlock,@counter:CovTerm):CovTerm{
        let @existing=IndexVec.replace(this.@node_counters,bcb,@counter);
        if(@existing!==None)throw Error(\`node bcb\${bcb} already has a counter: \${debug(@existing)} => \${debug(@counter)}\`);
        return @counter;
    }
}
`+notes(0);
}

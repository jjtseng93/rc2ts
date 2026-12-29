import {basename} from "node:path";
import {read} from "./choice-head";
import {distinct} from "./expansion-bridge";
import {annotationInputs} from "./graph-annotations";
import type {Row} from "./item-syntax";
import {need} from "./traversal-model";
import type {ResolveUse} from "./use";
import {visitorSource} from "./visitor-source";

// Explicit-frame DFS with two annotation updates. Bind the states, return
// values and methods across the trait, construction and graph impls. Recheck
// the complete transitions, including the compression loop and stack drain.
function grammar(t:Row){
  return {a:read(t,`pub trait @Annotation: Debug + Copy {
    fn @update_scc(&mut self, other: &Self);
    fn @update_reachable(&mut self, other: &Self);
}
pub trait @Annotations<N: Idx> {
    type Ann: @Annotation;
    type SccIdx: Idx + Ord;
    fn new(&self, element: N) -> Self::Ann;
    fn @annotate_scc(&mut self, @scc: Self::SccIdx, annotation: Self::Ann);
}
struct @NoAnnotations<S: Idx + Ord>(PhantomData<S>);
impl<N: Idx, S: Idx + Ord> @Annotations<N> for @NoAnnotations<S> {
    type SccIdx = S;
    type Ann = ();
    fn new(&self, _element: N) {}
    fn @annotate_scc(&mut self, _scc: S, _annotation: ()) {}
}
impl @Annotation for () {
    fn @update_reachable(&mut self, _other: &Self) {}
    fn @update_scc(&mut self, _other: &Self) {}
}
pub struct @Sccs<N: Idx, S: Idx> {
    @scc_indices: IndexVec<N, S>,
    scc_data: @SccData<S>,
}
struct @SccDetails {
    range: Range<usize>,
}
struct @SccData<S: Idx> {
    scc_details: IndexVec<S, @SccDetails>,
    all_successors: Vec<S>,
}
impl<N: Idx, S: Idx + Ord> @Sccs<N, S> {
    pub fn new(graph: &impl Successors<Node = N>) -> Self {
        Self::@new_with_annotation(graph, &mut @NoAnnotations(PhantomData::<S>))
    }
    pub fn @new_with_annotation<A: @Annotations<N, SccIdx = S>>(
        graph: &impl Successors<Node = N>,
        annotations: &mut A,
    ) -> Self {
        @SccsConstruction::@construct(graph, annotations)
    }
    pub fn @scc_indices(&self) -> &IndexSlice<N, S> {
        &self.@scc_indices
    }
    pub fn @num_sccs(&self) -> usize {
        self.scc_data.len()
    }
    pub fn @all_sccs(&self) -> impl Iterator<Item = S> + 'static {
        (0..self.scc_data.len()).map(S::new)
    }
    pub fn @scc(&self, r: N) -> S {
        self.@scc_indices[r]
    }
    pub fn successors(&self, @scc: S) -> &[S] {
        self.scc_data.successors(@scc)
    }
    pub fn @reverse(&self) -> VecGraph<S> {
        VecGraph::new(
            self.@num_sccs(),
            self.@all_sccs()
                .flat_map(|source| {
                    self.successors(source).iter().map(move |&target| (target, source))
                })
                .collect(),
        )
    }
}
impl<N: Idx, S: Idx + Ord> DirectedGraph for @Sccs<N, S> {
    type Node = S;
    fn num_nodes(&self) -> usize {
        self.@num_sccs()
    }
}
impl<N: Idx, S: Idx + Ord> NumEdges for @Sccs<N, S> {
    fn num_edges(&self) -> usize {
        self.scc_data.all_successors.len()
    }
}
impl<N: Idx, S: Idx + Ord> Successors for @Sccs<N, S> {
    fn successors(&self, node: S) -> impl Iterator<Item = Self::Node> {
        self.successors(node).iter().cloned()
    }
}
impl<S: Idx> @SccData<S> {
    fn len(&self) -> usize {
        self.scc_details.len()
    }
    fn successors(&self, @scc: S) -> &[S] {
        &self.all_successors[self.scc_details[@scc].range.clone()]
    }
    fn @create_scc(&mut self, successors: impl IntoIterator<Item = S>) -> S {
        let all_successors_start = self.all_successors.len();
        self.all_successors.extend(successors);
        let all_successors_end = self.all_successors.len();
        debug!(
            "create_scc({:?}) successors={:?}",
            self.len(),
            &self.all_successors[all_successors_start..all_successors_end],
        );
        let range = all_successors_start..all_successors_end;
        let metadata = @SccDetails { range };
        self.scc_details.push(metadata)
    }
}
struct @SccsConstruction<'c, 'a, G, A>
where
    G: DirectedGraph + Successors,
    A: @Annotations<G::Node>,
{
    graph: &'c G,
    node_states: IndexVec<G::Node, @NodeState<G::Node, A::SccIdx, A::Ann>>,
    node_stack: Vec<G::Node>,
    successors_stack: Vec<A::SccIdx>,
    duplicate_set: FxHashSet<A::SccIdx>,
    scc_data: @SccData<A::SccIdx>,
    annotations: &'a mut A,
}
#[derive(Copy, Clone, Debug)]
enum @NodeState<N, S, A: @Annotation> {
    @NotVisited,
    @BeingVisited { depth: usize, annotation: A },
    @InCycle { scc_index: S, annotation: A },
    InCycleWith { parent: N },
}
#[derive(Copy, Clone, Debug)]
enum @WalkReturn<S, A: @Annotation> {
    @Cycle { min_depth: usize, annotation: A },
    @Complete { scc_index: S, annotation: A },
}
impl<'c, 'a, G, A> @SccsConstruction<'c, 'a, G, A>
where
    G: DirectedGraph + Successors,
    A: @Annotations<G::Node>,
{
    fn @construct(graph: &'c G, annotations: &'a mut A) -> @Sccs<G::Node, A::SccIdx> {
        let num_nodes = graph.num_nodes();
        let mut this = Self {
            graph,
            node_states: IndexVec::from_elem_n(@NodeState::@NotVisited, num_nodes),
            node_stack: Vec::with_capacity(num_nodes),
            successors_stack: Vec::new(),
            scc_data: @SccData { scc_details: IndexVec::new(), all_successors: Vec::new() },
            duplicate_set: FxHashSet::default(),
            annotations,
        };
        let @scc_indices = graph
            .iter_nodes()
            .map(|node| match this.@start_walk_from(node) {
                @WalkReturn::@Complete { scc_index, .. } => scc_index,
                @WalkReturn::@Cycle { min_depth, .. } => {
                    panic!("\`start_walk_node({node:?})\` returned cycle with depth {min_depth:?}")
                }
            })
            .collect();
        @Sccs { @scc_indices, scc_data: this.scc_data }
    }
    fn @start_walk_from(&mut self, node: G::Node) -> @WalkReturn<A::SccIdx, A::Ann> {
        self.@inspect_node(node).unwrap_or_else(|| self.@walk_unvisited_node(node))
    }
    fn @inspect_node(&mut self, node: G::Node) -> Option<@WalkReturn<A::SccIdx, A::Ann>> {
        Some(match self.find_state(node) {
            @NodeState::@InCycle { scc_index, annotation } => {
                @WalkReturn::@Complete { scc_index, annotation }
            }
            @NodeState::@BeingVisited { depth: min_depth, annotation } => {
                @WalkReturn::@Cycle { min_depth, annotation }
            }
            @NodeState::@NotVisited => return None,
            @NodeState::InCycleWith { parent } => panic!(
                "\`find_state\` returned \`InCycleWith({parent:?})\`, which ought to be impossible"
            ),
        })
    }
    fn find_state(&mut self, mut node: G::Node) -> @NodeState<G::Node, A::SccIdx, A::Ann> {
        let mut previous_node = node;
        let (root_state, assigned_state) = {
            loop {
                trace!("find_state(r = {node:?} in state {:?})", self.node_states[node]);
                match self.node_states[node] {
                    s @@binder @NodeState::@NotVisited => return s,
                    s @@binder @NodeState::@InCycle { .. } => break (s, s),
                    s @@binder @NodeState::@BeingVisited { depth, .. } => {
                        break (s, @NodeState::InCycleWith { parent: self.node_stack[depth] });
                    }
                    @NodeState::InCycleWith { parent } => {
                        assert!(node != parent, "Node can not be in cycle with itself");
                        self.node_states[node] = @NodeState::InCycleWith { parent: previous_node };
                        previous_node = node;
                        node = parent;
                    }
                }
            }
        };
        loop {
            if previous_node == node {
                return root_state;
            }
            trace!("Compressing {node:?} down to {previous_node:?} with state {assigned_state:?}");
            match self.node_states[previous_node] {
                @NodeState::InCycleWith { parent: previous } => {
                    node = previous_node;
                    previous_node = previous;
                }
                other => unreachable!("Invalid previous link while compressing cycle: {other:?}"),
            }
            self.node_states[node] = assigned_state;
        }
    }
    #[instrument(skip(self, initial), level = "trace")]
    fn @walk_unvisited_node(&mut self, initial: G::Node) -> @WalkReturn<A::SccIdx, A::Ann> {
        trace!("Walk unvisited node: {initial:?}");
        struct @VisitingNodeFrame<G: DirectedGraph, Successors, A> {
            node: G::Node,
            successors: Option<Successors>,
            depth: usize,
            min_depth: usize,
            successors_len: usize,
            min_cycle_root: G::Node,
            successor_node: G::Node,
            current_component_annotation: A,
        }
        let mut successors_stack = core::mem::take(&mut self.successors_stack);
        debug_assert_eq!(successors_stack.len(), 0);
        let mut stack: Vec<@VisitingNodeFrame<G, _, _>> = vec![@VisitingNodeFrame {
            node: initial,
            depth: 0,
            min_depth: 0,
            successors: None,
            successors_len: 0,
            min_cycle_root: initial,
            successor_node: initial,
            current_component_annotation: self.annotations.new(initial),
        }];
        let mut return_value = None;
        'recurse: while let Some(frame) = stack.last_mut() {
            let @VisitingNodeFrame {
                node,
                depth,
                successors,
                successors_len,
                min_depth,
                min_cycle_root,
                successor_node,
                current_component_annotation,
            } = frame;
            let node = *node;
            let depth = *depth;
            trace!(
                "Visiting {node:?} at depth {depth:?}, annotation: {current_component_annotation:?}"
            );
            let successors = match successors {
                Some(successors) => successors,
                None => {
                    trace!(?depth, ?node);
                    debug_assert_matches!(self.node_states[node], @NodeState::@NotVisited);
                    self.node_states[node] = @NodeState::@BeingVisited {
                        depth,
                        annotation: *current_component_annotation,
                    };
                    self.node_stack.push(node);
                    *successors_len = successors_stack.len();
                    successors.get_or_insert(self.graph.successors(node))
                }
            };
            let successors_len = *successors_len;
            let returned_walk =
                return_value.take().into_iter().map(|walk| (*successor_node, Some(walk)));
            let successor_walk = successors.map(|successor_node| {
                trace!(?node, ?successor_node);
                (successor_node, self.@inspect_node(successor_node))
            });
            for (successor_node, walk) in returned_walk.chain(successor_walk) {
                match walk {
                    Some(@WalkReturn::@Cycle {
                        min_depth: successor_min_depth,
                        annotation: successor_annotation,
                    }) => {
                        trace!(
                            "Cycle found from {node:?}, minimum depth: {successor_min_depth:?}, annotation: {successor_annotation:?}"
                        );
                        assert!(successor_min_depth <= depth);
                        if successor_min_depth < *min_depth {
                            trace!(?node, ?successor_min_depth);
                            *min_depth = successor_min_depth;
                            *min_cycle_root = successor_node;
                        }
                        current_component_annotation.@update_scc(&successor_annotation);
                    }
                    Some(@WalkReturn::@Complete {
                        scc_index: successor_scc_index,
                        annotation: successor_annotation,
                    }) => {
                        trace!(
                            "Complete; {node:?} is root of complete-visited SCC idx {successor_scc_index:?} with annotation {successor_annotation:?}"
                        );
                        trace!(?node, ?successor_scc_index);
                        successors_stack.push(successor_scc_index);
                        current_component_annotation.@update_reachable(&successor_annotation);
                    }
                    None => {
                        let depth = depth + 1;
                        trace!("Recursing down into {successor_node:?} at depth {depth:?}");
                        trace!(?depth, ?successor_node);
                        frame.successor_node = successor_node;
                        stack.push(@VisitingNodeFrame {
                            node: successor_node,
                            depth,
                            successors: None,
                            successors_len: 0,
                            min_depth: depth,
                            min_cycle_root: successor_node,
                            successor_node,
                            current_component_annotation: self.annotations.new(successor_node),
                        });
                        continue 'recurse;
                    }
                }
            }
            trace!("Finished walk from {node:?} with annotation: {current_component_annotation:?}");
            let r = self.node_stack.pop();
            debug_assert_eq!(r, Some(node));
            let frame = stack.pop().unwrap();
            let current_component_annotation = frame.current_component_annotation;
            debug_assert_eq!(frame.node, node);
            debug_assert!(return_value.is_none());
            return_value = Some(if frame.min_depth == depth {
                let deduplicated_successors = {
                    let duplicate_set = &mut self.duplicate_set;
                    duplicate_set.clear();
                    successors_stack
                        .drain(successors_len..)
                        .filter(move |&i| duplicate_set.insert(i))
                };
                debug!("Creating SCC rooted in {node:?} with successor {:?}", frame.successor_node);
                let scc_index = self.scc_data.@create_scc(deduplicated_successors);
                self.annotations.@annotate_scc(scc_index, current_component_annotation);
                self.node_states[node] =
                    @NodeState::@InCycle { scc_index, annotation: current_component_annotation };
                @WalkReturn::@Complete { scc_index, annotation: current_component_annotation }
            } else {
                self.node_states[node] = @NodeState::InCycleWith { parent: frame.min_cycle_root };
                @WalkReturn::@Cycle {
                    min_depth: frame.min_depth,
                    annotation: current_component_annotation,
                }
            });
        }
        self.successors_stack = successors_stack;
        debug_assert_eq!(self.successors_stack.len(), 0);
        return_value.unwrap()
    }
}`)};
}

export function graphStack(tokens:Row,resolve:ResolveUse){
  if(!resolve.recordIndex||!["FxHashSet","IndexSlice","debug_assert_matches","NumEdges","instrument","drain","iter_nodes"].every(k=>tokens.includes(k)))return;
  const {a,d,notes,emit}=visitorSource(tokens,grammar),ctx=resolve.recordIndex();
  need(a.binder[0]==="@","expected pattern binder");
  distinct([...d.uses.map(u=>u.local),...Object.keys(a).filter(k=>k!=="binder").map(k=>a[k][0]),
    "Unit","copy","fresh","Graph","Row","Slots","Stack","Key","usize","Vec","Option","Some","None","Cursor","Nodes","edges",
    "assert","debug_assert","debug_assert_eq","panic","unreachable","unwrap","iter_nodes","find_state","successors","num_nodes",
    "num_edges","InCycleWith","len","constructor","N","S","G","A","Ann","SccIdx","scc_data","annotations","graph","node"]);
  const vec=annotationInputs(ctx,d,a);
  return emit`${notes(0,"use")}import {Stack,Slots,debug_assert_matches,Debug,PhantomData,Range,Idx,IndexSlice,IndexVec,debug,instrument,trace,FxHashSet,DirectedGraph,NumEdges,Successors,Key,usize,Vec,Option,assert,debug_assert,debug_assert_eq,panic,unreachable,Some,None,unwrap,iter_nodes,Nodes,Cursor,edges,@NodeState,@WalkReturn,Row} from "./${basename(ctx.scope.file,".rs")}.inputs"
import {VecGraph} from "${vec}"
${notes(0,"trait","Annotation")}export interface @Annotation extends Debug {
    copy():this
${notes(4,"fn","update_scc")}    @update_scc(other:this):void
${notes(4,"fn","update_reachable")}    @update_reachable(other:this):void
}
${notes(0,"trait","Annotations")}export interface @Annotations<N extends Idx>{
${notes(4,"type","Ann")}    readonly Ann:@Annotation
${notes(4,"type","SccIdx")}    readonly SccIdx:Idx
${notes(4,"fn","new")}    "new"(element:N):this["Ann"]
${notes(4,"fn","annotate_scc")}    @annotate_scc(@scc:this["SccIdx"],annotation:this["Ann"]):void
}
${notes(0,"struct","NoAnnotations")}class @NoAnnotations<S extends Idx> implements @Annotations<Idx>{
    declare SccIdx:S
    declare Ann:Unit
    constructor(readonly marker:PhantomData<S>){}
    new(_element:Idx){return new Unit()}
    @annotate_scc(_scc:S,_annotation:Unit){}
}
${notes(0,"impl","Annotation")}class Unit implements @Annotation {
    copy(){return this}
    @update_reachable(_other:this){}
    @update_scc(_other:this){}
}
function fresh<A extends @Annotations<Idx>>(a:A,node:Idx):A["Ann"]{return a instanceof @NoAnnotations?a.new(node):a.new(node)}
function copy<T extends @Annotation>(x:T){return x instanceof Unit?x:x.copy()}
${notes(0,"struct","Sccs")}type @SccDetails={range:Range<usize>}
${notes(0,"struct","SccData")}interface @SccData<S extends Idx>{
${notes(4,"scc_details",":")}    scc_details:IndexVec<S,@SccDetails>
${notes(4,"all_successors",":")}    all_successors:Vec<S>
}
${notes(0,"impl")}export class @Sccs<N extends Idx,S extends Idx> implements DirectedGraph<S>,NumEdges{
    constructor(private @scc_indices${"_"}:IndexSlice<N,S>,private scc_data:@SccData<S>){}
${notes(4,"fn","new")}    static new<N extends Idx,S extends Idx>(graph:Successors<N>,S:Key<S>){
        return @Sccs.@new_with_annotation(graph,new @NoAnnotations<S>(PhantomData),S)
    }
${notes(4,"fn","new_with_annotation")}    static @new_with_annotation<N extends Idx,A extends @Annotations<N>>(
        graph:Successors<N>,annotations:A,S:Key<A["SccIdx"]>
    ):@Sccs<N,A["SccIdx"]>{
        return @SccsConstruction.@construct(graph,annotations,S)
    }
${notes(4,"fn","scc_indices")}    @scc_indices():IndexSlice<N,S>{return this.@scc_indices${"_"}}
${notes(4,"fn","num_sccs")}    @num_sccs():usize{return usize(this.scc_data.len())}
${notes(4,"fn","all_sccs")}    @all_sccs(){return this.scc_data.scc_details.indices()}
${notes(4,"fn","scc")}    @scc(r:N):S{return this.@scc_indices${"_"}.at(r)}
${notes(4,"fn","successors")}    successors(@scc:S):readonly S[]{return this.scc_data.successors(@scc)}
${notes(4,"fn","reverse")}    @reverse():VecGraph<S>{
        const self=this
        let pairs:[S,S][]=[]
        for(let source of self.@all_sccs()){
            for(let target of self.successors(source))pairs.push([target,source])
        }
        return VecGraph.new(Number(self.@num_sccs()),edges(pairs),self.scc_data.scc_details.key,false)
    }
${notes(4,"fn","num_nodes")}    num_nodes():usize{return this.@num_sccs()}
${notes(4,"fn","num_edges")}    num_edges():usize{return this.scc_data.all_successors.len()}
}
${notes(0,"impl")}export class Graph<N extends Idx,S extends Idx> implements Successors<S>{
    declare Node:S
    constructor(readonly self:@Sccs<N,S>){}
    num_nodes(){return this.self.num_nodes()}
    successors(node:S){return new Cursor(this.self.successors(node))}
}
${notes(0,"impl")}class @SccData<S extends Idx> extends Row<@SccData<S>>{
${notes(4,"fn","len")}    len():usize{return this.scc_details.len()}
${notes(4,"fn","successors")}    successors(@scc:S):readonly S[]{return this.all_successors.slice(this.scc_details.at(@scc).range)}
${notes(4,"fn","create_scc")}    @create_scc(successors:S[]):S{
        const self=this
        let all_successors_start=self.all_successors.len()
        self.all_successors.extend(successors)
        let all_successors_end=self.all_successors.len()
        debug("create_scc({:?}) successors={:?}")?.([self.len(),self.all_successors.slice(Range(all_successors_start,all_successors_end))])
        let range=Range(all_successors_start,all_successors_end)
        let metadata:@SccDetails={range}
        return self.scc_details.push(metadata)
    }
}
${notes(0,"struct","SccsConstruction")}interface @SccsConstruction<G extends Successors,A extends @Annotations<G["Node"]>>{
    graph:G
${notes(4,"node_states",":")}    node_states:Slots<G["Node"],@NodeState<G["Node"],A["SccIdx"],A["Ann"]>>
${notes(4,"node_stack",":")}    node_stack:Vec<G["Node"]>
${notes(4,"successors_stack",":")}    successors_stack:Vec<A["SccIdx"]>
${notes(4,"duplicate_set",":")}    duplicate_set:FxHashSet<A["SccIdx"]>
${notes(4,"scc_data",":")}    scc_data:@SccData<A["SccIdx"]>
${notes(4,"annotations",":")}    annotations:A
}
${notes(0,"enum","NodeState")}type @NodeState<N,S,A extends @Annotation>=
${notes(4,"NotVisited")}    |{tag:"@NotVisited"}
${notes(4,"BeingVisited")}    |{tag:"@BeingVisited",depth:usize,annotation:A}
${notes(4,"InCycle")}    |{tag:"@InCycle",scc_index:S,annotation:A}
${notes(4,"InCycleWith")}    |{tag:"InCycleWith",parent:N}
${notes(0,"enum","WalkReturn")}type @WalkReturn<S,A extends @Annotation>=
${notes(4,"Cycle")}    |{tag:"@Cycle",min_depth:usize,annotation:A}
${notes(4,"Complete")}    |{tag:"@Complete",scc_index:S,annotation:A}
${notes(0,"impl")}class @SccsConstruction<G extends Successors,A extends @Annotations<G["Node"]>> extends Row<@SccsConstruction<G,A>>{
${notes(4,"fn","construct")}    static @construct<G extends Successors,A extends @Annotations<G["Node"]>>(
        graph:G,annotations:A,S:Key<A["SccIdx"]>
    ):@Sccs<G["Node"],A["SccIdx"]>{
        let num_nodes=graph.num_nodes()
        let self=new @SccsConstruction<G,A>({
            graph,
            node_states:Slots.from_elem_n(@NodeState.@NotVisited,num_nodes),
            node_stack:Vec.with_capacity(num_nodes),
            successors_stack:Vec.new(),
            scc_data:new @SccData({scc_details:IndexVec.new(S),all_successors:Vec.new()}),
            duplicate_set:FxHashSet.default(),
            annotations
        })
${notes(8,"let","scc_indices")}        let @scc_indices=new Nodes(iter_nodes(graph).map(node=>{
            let r=self.@start_walk_from(node)
            switch(r.tag){
                case "@Complete":return r.scc_index
                case "@Cycle":return panic("\`start_walk_node({node:?})\` returned cycle with depth {min_depth:?}",node,r.min_depth)
            }
        }))
        return new @Sccs<G["Node"],A["SccIdx"]>(@scc_indices,self.scc_data)
    }
${notes(4,"fn","start_walk_from")}    @start_walk_from(node:G["Node"]):@WalkReturn<A["SccIdx"],A["Ann"]>{
        const self=this
        return self.@inspect_node(node)??self.@walk_unvisited_node(node)
    }
${notes(4,"fn","inspect_node")}    @inspect_node(node:G["Node"]):Option<@WalkReturn<A["SccIdx"],A["Ann"]>>{
        const self=this
        let s=self.find_state(node)
        switch(s.tag){
            case "@InCycle":{
                let {scc_index,annotation}=s
                return @WalkReturn.@Complete({scc_index,annotation:copy(annotation)})
            }
            case "@BeingVisited":{
                let {depth:min_depth,annotation}=s
                return @WalkReturn.@Cycle({min_depth,annotation:copy(annotation)})
            }
            case @NodeState.@NotVisited.tag:return None
            case "InCycleWith":return panic("\`find_state\` returned \`InCycleWith({parent:?})\`, which ought to be impossible",s.parent)
        }
    }
${notes(4,"fn","find_state")}    find_state(node:G["Node"]):@NodeState<G["Node"],A["SccIdx"],A["Ann"]>{
        const self=this
        let previous_node=node
        let root_state,assigned_state
${notes(8,"loop")}        search:for(;;){
            trace("find_state(r = {node:?} in state {:?})")?.([node,self.node_states.at(node)])
            let s=self.node_states.at(node)
            switch(s.tag){
                case @NodeState.@NotVisited.tag:return s
                case "@InCycle":root_state=s;assigned_state=s;break search
                case "@BeingVisited":{
                    root_state=s
                    assigned_state=@NodeState.InCycleWith({parent:self.node_stack.at(s.depth)})
                    break search
                }
${notes(16,"InCycleWith")}                case "InCycleWith":{
                    let {parent}=s
                    assert(node!==parent,"Node can not be in cycle with itself")
                    self.node_states.set(node,@NodeState.InCycleWith({parent:previous_node}))
                    previous_node=node
                    node=parent
                }
            }
        }
${notes(8,"loop")}        for(;;){
${notes(12,"if","previous_node")}            if(previous_node===node)return root_state
            trace("Compressing {node:?} down to {previous_node:?} with state {assigned_state:?}")?.([node,previous_node,assigned_state])
            let other=self.node_states.at(previous_node)
            if(other.tag==="InCycleWith"){
                node=previous_node
                previous_node=other.parent
            }else unreachable("Invalid previous link while compressing cycle: {other:?}",other)
            self.node_states.set(node,assigned_state)
        }
    }
${notes(4,"fn","walk_unvisited_node")}    @walk_unvisited_node(initial:G["Node"]):@WalkReturn<A["SccIdx"],A["Ann"]>{
        const self=this
        const exit=instrument("@walk_unvisited_node",{})
        try{
        trace("Walk unvisited node: {initial:?}")?.([initial])
${notes(8,"struct","VisitingNodeFrame")}        type @VisitingNodeFrame={
            node:G["Node"]
            successors:Option<Cursor<G["Node"]>>
            depth:usize
            min_depth:usize
            successors_len:usize
            min_cycle_root:G["Node"]
            successor_node:G["Node"]
            current_component_annotation:A["Ann"]
        }
${notes(8,"let","mut","successors_stack")}        let successors_stack=self.successors_stack
        self.successors_stack=Vec.new()
        debug_assert_eq(successors_stack.len(),0)
${notes(8,"let","mut","stack")}        let stack:Stack<@VisitingNodeFrame>=new Stack([{
            node:initial,
            depth:0,
            min_depth:0,
            successors:None,
            successors_len:0,
            min_cycle_root:initial,
            successor_node:initial,
            current_component_annotation:fresh(self.annotations,initial),
        }])
${notes(8,"let","mut","return_value")}        let return_value:Option<@WalkReturn<A["SccIdx"],A["Ann"]>>=None
${notes(8,"while","let")}        recurse:while(stack.len()){
            let frame=stack.last_mut()
${notes(12,"let","VisitingNodeFrame")}            let {node,depth,successors,successors_len,min_depth,min_cycle_root,successor_node,current_component_annotation}=frame
            trace("Visiting {node:?} at depth {depth:?}, annotation: {current_component_annotation:?}")?.([node,depth,current_component_annotation])
${notes(12,"let","successors")}            if(successors===None){
                trace("?depth, ?node")?.([depth,node])
                debug_assert_matches(self.node_states.at(node).tag,@NodeState.@NotVisited.tag)
                self.node_states.set(node,@NodeState.@BeingVisited({depth,annotation:copy(current_component_annotation)}))
                self.node_stack.push(node)
                frame.successors_len=successors_len=successors_stack.len()
                successors=self.graph.successors(node)
                frame.successors=successors
            }
${notes(12,"let","returned_walk")}            let returned_walk=return_value
            return_value=None
${notes(12,"let","successor_walk")}            for(;;){
                let walk
                if(returned_walk!==None){
                    walk=returned_walk
                    returned_walk=None
                }else{
                    let next=successors.next()
                    if(next===None)break
                    successor_node=next
                    trace("?node, ?successor_node")?.([node,successor_node])
                    walk=self.@inspect_node(successor_node)
                }
${notes(16,"match","walk")}                if(walk?.tag==="@Cycle"){
                    let {min_depth:successor_min_depth,annotation:successor_annotation}=walk
                    trace("Cycle found from {node:?}, minimum depth: {successor_min_depth:?}, annotation: {successor_annotation:?}")?.([node,successor_min_depth,successor_annotation])
                    assert(successor_min_depth<=depth)
${notes(20,"if","successor_min_depth")}                    if(successor_min_depth<min_depth){
                        trace("?node, ?successor_min_depth")?.([node,successor_min_depth])
                        frame.min_depth=min_depth=successor_min_depth
                        frame.min_cycle_root=min_cycle_root=successor_node
                    }
                    current_component_annotation.@update_scc(successor_annotation)
                }else if(walk?.tag==="@Complete"){
                    let {scc_index:successor_scc_index,annotation:successor_annotation}=walk
                    trace("Complete; {node:?} is root of complete-visited SCC idx {successor_scc_index:?} with annotation {successor_annotation:?}")?.([node,successor_scc_index,successor_annotation])
                    trace("?node, ?successor_scc_index")?.([node,successor_scc_index])
                    successors_stack.push(successor_scc_index)
                    current_component_annotation.@update_reachable(successor_annotation)
                }else{
${notes(20,"let","depth")}                    let depth=frame.depth+1
                    trace("Recursing down into {successor_node:?} at depth {depth:?}")?.([successor_node,depth])
                    trace("?depth, ?successor_node")?.([depth,successor_node])
                    frame.successor_node=successor_node
                    stack.push({
                        node:successor_node,depth,successors:None,successors_len:0,
                        min_depth:depth,min_cycle_root:successor_node,successor_node,
                        current_component_annotation:fresh(self.annotations,successor_node)
                    })
                    continue recurse
                }
            }
            trace("Finished walk from {node:?} with annotation: {current_component_annotation:?}")?.([node,current_component_annotation])
${notes(12,"let","r")}            let r=self.node_stack.pop()
            debug_assert_eq(r,Some(node))
            frame=stack.pop()
            current_component_annotation=frame.current_component_annotation
            debug_assert_eq(frame.node,node)
            debug_assert(return_value===None)
${notes(12,"if","frame")}            if(frame.min_depth===depth){
${notes(16,"let","deduplicated_successors")}                let deduplicated_successors
                {
                    let duplicate_set=self.duplicate_set
                    duplicate_set.clear()
                    deduplicated_successors=successors_stack.drain(successors_len).filter(i=>duplicate_set.insert(i))
                }
                debug("Creating SCC rooted in {node:?} with successor {:?}")?.([node,frame.successor_node])
${notes(16,"let","scc_index")}                let scc_index=self.scc_data.@create_scc(deduplicated_successors)
                self.annotations.@annotate_scc(scc_index,copy(current_component_annotation))
                self.node_states.set(node,@NodeState.@InCycle({scc_index,annotation:copy(current_component_annotation)}))
                return_value=@WalkReturn.@Complete({scc_index,annotation:current_component_annotation})
            }else{
                self.node_states.set(node,@NodeState.InCycleWith({parent:min_cycle_root}))
                return_value=@WalkReturn.@Cycle({min_depth:frame.min_depth,annotation:current_component_annotation})
            }
        }
${notes(8,"self",".","successors_stack")}        self.successors_stack=successors_stack
        debug_assert_eq(self.successors_stack.len(),0)

${notes(8,"return_value",".","unwrap")}        return unwrap(return_value)
        }finally{exit()}
    }
}
${notes(0).trimEnd()}`;
}

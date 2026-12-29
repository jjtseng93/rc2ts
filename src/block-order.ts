// Validate worklist storage and iteration operations together. The repeated
// captures tie each cursor's mutation, yielded data and visited set together.
import {read} from "./choice-head";
import type {Row} from "./item-syntax";
import {typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {blockOrderInputs} from "./block-order-inputs";
import {need} from "./traversal-model";
import {visitorSource} from "./visitor-source";

function parse(row:Row){
  const pairs=(name:string)=>`impl<'@lt, '@tcx> Iterator for ${name}<'@lt, '@tcx> {
    type Item = (BasicBlock, &'@lt BasicBlockData<'@tcx>);
    fn next(&mut self) -> Option<(BasicBlock, &'@lt BasicBlockData<'@tcx>)> {`;
  const load=`if !self.@visited.insert(@idx) {continue;}
    let @data = &self.@body[@idx];`;
  const drain=(call:string)=>`let mut @iter = ${call};
    while let Some(_) = @iter.next() {}
    @iter.@visited`;
  const a=read(row,`
#[derive(Clone)]
pub struct @Preorder<'@lt, '@tcx> {
    @body: &'@lt Body<'@tcx>,
    @visited: DenseBitSet<BasicBlock>,
    @worklist: Vec<BasicBlock>,
}
impl<'@lt, '@tcx> @Preorder<'@lt, '@tcx> {
    pub fn new(@body: &'@lt Body<'@tcx>, @root: BasicBlock) -> @Preorder<'@lt, '@tcx> {
        let @worklist = vec![@root];
        @Preorder { @body, @visited: DenseBitSet::new_empty(@body.basic_blocks.len()), @worklist }
    }
}
pub fn @preorder<'@lt, '@tcx>(@body: &'@lt Body<'@tcx>) -> @Preorder<'@lt, '@tcx> {
    @Preorder::new(@body, START_BLOCK)
}
${pairs("@Preorder")}
        while let Some(@idx) = self.@worklist.pop() {
            ${load}
            self.@worklist.extend(@data.terminator.successors());
            return Some((@idx, @data));
        }
        None
    }
    fn size_hint(&self) -> (usize, Option<usize>) {
        let @lower = 0;
        let @upper = self.@body.basic_blocks.len();
        (@lower, Some(@upper))
    }
}
pub struct @Postorder<'@lt, '@tcx> {
    basic_blocks: &'@lt IndexSlice<BasicBlock, BasicBlockData<'@tcx>>,
    @visited: DenseBitSet<BasicBlock>,
    @visit_stack: Vec<(BasicBlock, Successors<'@lt>)>,
    @extra: Option<(TyCtxt<'@tcx>, Instance<'@tcx>)>,
}
impl<'@lt, '@tcx> @Postorder<'@lt, '@tcx> {
    pub fn new(
        basic_blocks: &'@lt IndexSlice<BasicBlock, BasicBlockData<'@tcx>>,
        @root: BasicBlock,
        @extra: Option<(TyCtxt<'@tcx>, Instance<'@tcx>)>,
    ) -> @Postorder<'@lt, '@tcx> {
        let mut @po = @Postorder {
            basic_blocks,
            @visited: DenseBitSet::new_empty(basic_blocks.len()),
            @visit_stack: Vec::new(),
            @extra,
        };
        @po.@visit(@root);
        @po.@traverse_successor();
        @po
    }
    fn @visit(&mut self, @bb: BasicBlock) {
        if !self.@visited.insert(@bb) {
            return;
        }
        let @data = &self.basic_blocks[@bb];
        let @successors = if let Some(@extra) = self.@extra {
            @data.mono_successors(@extra.0, @extra.1)
        } else {
            @data.terminator.successors()
        };
        self.@visit_stack.push((@bb, @successors));
    }
    fn @traverse_successor(&mut self) {
        while let Some(@bb) = self.@visit_stack.last_mut().and_then(|(_, @iter)| @iter.next_back()) {
            self.@visit(@bb);
        }
    }
}
impl<'@tcx> Iterator for @Postorder<'_, '@tcx> {
    type Item = BasicBlock;
    fn next(&mut self) -> Option<BasicBlock> {
        let (@bb, _) = self.@visit_stack.pop()?;
        self.@traverse_successor();
        Some(@bb)
    }
    fn size_hint(&self) -> (usize, Option<usize>) {
        let @lower = self.@visit_stack.len();
        let @upper = self.basic_blocks.len();
        (@lower, Some(@upper))
    }
}
pub fn @postorder<'@lt, '@tcx>(
    @body: &'@lt Body<'@tcx>,
) -> impl Iterator<Item = (BasicBlock, &'@lt BasicBlockData<'@tcx>)> + ExactSizeIterator + DoubleEndedIterator
{
    @reverse_postorder(@body).rev()
}
pub fn @mono_reachable_reverse_postorder<'@lt, '@tcx>(
    @body: &'@lt Body<'@tcx>,
    @tcx: TyCtxt<'@tcx>,
    @instance: Instance<'@tcx>,
) -> Vec<BasicBlock> {
    let mut @iter = @Postorder::new(&@body.basic_blocks, START_BLOCK, Some((@tcx, @instance)));
    let mut @items = Vec::with_capacity(@body.basic_blocks.len());
    while let Some(@block) = @iter.next() {
        @items.push(@block);
    }
    @items.reverse();
    @items
}
pub fn @reachable<'@lt, '@tcx>(
    @body: &'@lt Body<'@tcx>,
) -> impl '@lt + Iterator<Item = (BasicBlock, &'@lt BasicBlockData<'@tcx>)> {
    @preorder(@body)
}
pub fn @reachable_as_bitset(@body: &Body<'_>) -> DenseBitSet<BasicBlock> {
    ${drain("@preorder(@body)")}
}
pub fn @reverse_postorder<'@lt, '@tcx>(
    @body: &'@lt Body<'@tcx>,
) -> impl Iterator<Item = (BasicBlock, &'@lt BasicBlockData<'@tcx>)> + ExactSizeIterator + DoubleEndedIterator
{
    @body.basic_blocks.reverse_postorder().iter().map(|&@bb| (@bb, &@body.basic_blocks[@bb]))
}
pub fn @mono_reachable<'@lt, '@tcx>(
    @body: &'@lt Body<'@tcx>,
    @tcx: TyCtxt<'@tcx>,
    @instance: Instance<'@tcx>,
) -> @MonoReachable<'@lt, '@tcx> {
    @MonoReachable::new(@body, @tcx, @instance)
}
pub fn @mono_reachable_as_bitset<'@lt, '@tcx>(
    @body: &'@lt Body<'@tcx>,
    @tcx: TyCtxt<'@tcx>,
    @instance: Instance<'@tcx>,
) -> DenseBitSet<BasicBlock> {
    ${drain("@mono_reachable(@body, @tcx, @instance)")}
}
pub struct @MonoReachable<'@lt, '@tcx> {
    @body: &'@lt Body<'@tcx>,
    @tcx: TyCtxt<'@tcx>,
    @instance: Instance<'@tcx>,
    @visited: DenseBitSet<BasicBlock>,
    @worklist: DenseBitSet<BasicBlock>,
}
impl<'@lt, '@tcx> @MonoReachable<'@lt, '@tcx> {
    pub fn new(
        @body: &'@lt Body<'@tcx>,
        @tcx: TyCtxt<'@tcx>,
        @instance: Instance<'@tcx>,
    ) -> @MonoReachable<'@lt, '@tcx> {
        let mut @worklist = DenseBitSet::new_empty(@body.basic_blocks.len());
        @worklist.insert(START_BLOCK);
        @MonoReachable {
            @body,
            @tcx,
            @instance,
            @visited: DenseBitSet::new_empty(@body.basic_blocks.len()),
            @worklist,
        }
    }
    fn @add_work(&mut self, @blocks: impl IntoIterator<Item = BasicBlock>) {
        for @block in @blocks.into_iter() {
            if !self.@visited.contains(@block) {
                self.@worklist.insert(@block);
            }
        }
    }
}
${pairs("@MonoReachable")}
        while let Some(@idx) = self.@worklist.iter().next() {
            self.@worklist.remove(@idx);
            ${load}
            let @targets = @data.mono_successors(self.@tcx, self.@instance);
            self.@add_work(@targets);
            return Some((@idx, @data));
        }
        None
    }
}
`);
  const names=new Set("self iterState constructor prototype clone Stack START_BLOCK DenseBitSet Vec BasicBlock Iterator Some Option None next size_hint basic_blocks".split(" "));
  for(const [key,[k]] of Object.entries(a)){
    if(key==="lt")continue;
    const n=typeName(k);
    need(!names.has(n),"shadowed traversal binding "+n);
    names.add(n);
  }
  need(!names.has(a.Preorder[0]+"State"),"shadowed worklist state");
  return {a};
}

export function blockOrder(tokens:Row,get:()=>RecordIndex){
  if(!["DenseBitSet","START_BLOCK","mono_successors","Successors","BasicBlockData","next_back"].every(k=>tokens.includes(k)))return;
  const {a,d,notes,emit}=visitorSource(tokens,parse);
  const path=blockOrderInputs(get(),d);
  const state=typeName(a.Preorder[0])+"State";
  return `import { Option, Some, None, Iterator, DoubleEndedIterator, ExactSizeIterator,
    Body, BasicBlock, BasicBlockData, START_BLOCK, DenseBitSet, Vec, Stack,
        IndexSlice, Successors, TyCtxt, Instance, usize } from ${JSON.stringify(path)};
`+emit`

${notes(0, "struct", "Preorder")}class ${state}<@tcx> {
    protected constructor(
        protected @body: Body<@tcx>,
        readonly @visited: DenseBitSet<BasicBlock>,
        protected @worklist: Vec<BasicBlock>
    ) {}
    public static new<@tcx>(@body: Body<@tcx>, @root: BasicBlock): @Preorder<@tcx> {
        let @worklist = Vec.of(@root);
        return new @Preorder(@body, DenseBitSet.new_empty(@body.basic_blocks.len()), @worklist);
    }
}
${notes(0, "fn", "preorder")}export function @preorder<@tcx>(@body: Body<@tcx>): @Preorder<@tcx> {
    return @Preorder.new(@body, START_BLOCK);
}

export class @Preorder<@tcx> extends ${state}<@tcx> implements Iterator<[BasicBlock, BasicBlockData<@tcx>]> {
    clone() {return new @Preorder(this.@body, this.@visited.clone(), this.@worklist.clone());}
    public next(): Option<[BasicBlock, BasicBlockData<@tcx>]> {
        let self = this;
        let @idx;
        while ((@idx = self.@worklist.pop()) != null) {
            if (!self.@visited.insert(@idx)) { continue; }
            let @data = self.@body.at(@idx);
            self.@worklist.extend(@data.terminator.successors());
            return Some([@idx, @data]);
        }
        return None;
    }
    public size_hint(): [usize, Option<usize>] {
${notes(8, "let", "lower")}        let @lower = 0;
${notes(8, "let", "upper")}        let @upper = this.@body.basic_blocks.len();
        return [@lower, Some(@upper)];
    }
}
${notes(0, "struct", "Postorder")}export class @Postorder<@tcx> implements Iterator<BasicBlock> {
${notes(4, "extra", ":")}    private constructor(
        private basic_blocks: IndexSlice<BasicBlock, BasicBlockData<@tcx>>,
        private @visited: DenseBitSet<BasicBlock>,
        private @visit_stack: Stack<{@bb: BasicBlock, @iter: Successors}>,
        private @extra: Option<{_0: TyCtxt<@tcx>, _1: Instance<@tcx>}>
    ) {}
    public static new<@tcx>(
        basic_blocks: IndexSlice<BasicBlock, BasicBlockData<@tcx>>,
        @root: BasicBlock,
        @extra: Option<{_0: TyCtxt<@tcx>, _1: Instance<@tcx>}>,
    ): @Postorder<@tcx> {
        let @po = new @Postorder(basic_blocks, DenseBitSet.new_empty(basic_blocks.len()), Stack.new(), @extra);
        @po.#@visit(@root);
        @po.#@traverse_successor();
        return @po;
    }
    #@visit(@bb: BasicBlock) {
        let self = this;
        if (!self.@visited.insert(@bb)) { return; }
        let @data = self.basic_blocks.at(@bb);
        let @extra = self.@extra;
        let @successors = @extra != null
            ? @data.mono_successors(@extra._0, @extra._1): @data.terminator.successors();
        self.@visit_stack.push({@bb, @iter: @successors});
    }
    #@traverse_successor() {
        let self = this;
        let @bb;
${notes(8, "while", "let")}        while ((@bb = self.@visit_stack.last_mut()?.@iter.next_back()) != null) {
            self.#@visit(@bb);
        }
    }
    public next(): Option<BasicBlock> {
        let self = this;
        let @bb = self.@visit_stack.pop()?.@bb;
        if (@bb == null) return None;
        self.#@traverse_successor();
        return Some(@bb);
    }
    public size_hint(): [usize, Option<usize>] {
${notes(8, "let", "lower")}        let @lower = this.@visit_stack.len();
${notes(8, "let", "upper")}        let @upper = this.basic_blocks.len();
        return [@lower, Some(@upper)];
    }
}
${notes(0, "fn", "postorder")}export function @postorder<@tcx, B extends BasicBlockData<@tcx> = BasicBlockData<@tcx>, I extends BasicBlock = BasicBlock>(@body: Body<@tcx,B,I>): ExactSizeIterator<[I,B]>
    & DoubleEndedIterator<[I,B]> {
    return @reverse_postorder(@body).rev();
}
${notes(0, "fn", "mono_reachable_reverse_postorder")}export function @mono_reachable_reverse_postorder<@tcx>(@body: Body<@tcx>, @tcx: TyCtxt<@tcx>, @instance: Instance<@tcx>): Vec<BasicBlock> {
    let @iter = @Postorder.new(@body.basic_blocks, START_BLOCK, Some({_0: @tcx, _1: @instance}));
    let @items = Vec.with_capacity<BasicBlock>(@body.basic_blocks.len());
    let @block;
    while ((@block = @iter.next()) != null) {
        @items.push(@block);
    }
    @items.reverse();
    return @items;
}
${notes(0, "fn", "reachable")}export function @reachable<@tcx>(@body: Body<@tcx>): Iterator<[BasicBlock, BasicBlockData<@tcx>]> {
    return @preorder(@body);
}
${notes(0, "fn", "reachable_as_bitset")}export function @reachable_as_bitset<@tcx>(@body: Body<@tcx>): DenseBitSet<BasicBlock> {
    let @iter = @preorder(@body);
    while (@iter.next() != null) {}
    return @iter.@visited;
}
${notes(0, "fn", "reverse_postorder")}export function @reverse_postorder<@tcx, B extends BasicBlockData<@tcx> = BasicBlockData<@tcx>, I extends BasicBlock = BasicBlock>(@body: Body<@tcx,B,I>): ExactSizeIterator<[I,B]>
    & DoubleEndedIterator<[I,B]> {
    return @body.basic_blocks.reverse_postorder().iter().map(@bb => [@bb, @body.basic_blocks.at(@bb)]);
}
${notes(0, "fn", "mono_reachable")}export function @mono_reachable<@tcx>(@body: Body<@tcx>, @tcx: TyCtxt<@tcx>, @instance: Instance<@tcx>): @MonoReachable<@tcx> {
    return @MonoReachable.new(@body, @tcx, @instance);
}
${notes(0, "fn", "mono_reachable_as_bitset")}export function @mono_reachable_as_bitset<@tcx>(@body: Body<@tcx>, @tcx: TyCtxt<@tcx>, @instance: Instance<@tcx>): DenseBitSet<BasicBlock> {
    let @iter = @mono_reachable(@body, @tcx, @instance);
    while (@iter.next() != null) {}
    return @iter.@visited;
}

export class @MonoReachable<@tcx> implements Iterator<[BasicBlock, BasicBlockData<@tcx>]> {
${notes(4, "worklist", ":")}    private constructor(
        private @body: Body<@tcx>,
        private @tcx: TyCtxt<@tcx>,
        private @instance: Instance<@tcx>,
        readonly @visited: DenseBitSet<BasicBlock>,
        private @worklist: DenseBitSet<BasicBlock>
    ) {}
    public static new<@tcx>(@body: Body<@tcx>, @tcx: TyCtxt<@tcx>, @instance: Instance<@tcx>): @MonoReachable<@tcx> {
        let @worklist = DenseBitSet.new_empty<BasicBlock>(@body.basic_blocks.len());
        @worklist.insert(START_BLOCK);
        return new @MonoReachable(@body, @tcx, @instance, DenseBitSet.new_empty(@body.basic_blocks.len()), @worklist);
    }
    #@add_work(@blocks: Iterable<BasicBlock>) {
        let self = this;
        for (let @block of @blocks) {
            if (!self.@visited.contains(@block)) {
                self.@worklist.insert(@block);
            }
        }
    }
    public next(): Option<[BasicBlock, BasicBlockData<@tcx>]> {
        let self = this;
        let @idx;
        while ((@idx = self.@worklist.iter().next().value) !== undefined) {
            self.@worklist.remove(@idx);
            if (!self.@visited.insert(@idx)) { continue; }
            let @data = self.@body.at(@idx);
            let @targets = @data.mono_successors(self.@tcx, self.@instance);
            self.#@add_work(@targets);
            return Some([@idx, @data]);
        }
        return None;
    }
}
${notes(0)}`;
}

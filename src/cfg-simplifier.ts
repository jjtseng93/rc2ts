import {bind,read,print} from "./choice-head";
import {verifyEvent} from "./linked-schema";
import {members} from "./receiver-types";
import {typeName} from "./record-fields";
import type {RecordBinding} from "./record-index";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";

// Recognize an in-place graph simplifier through its entry, state and
// cooperating methods. Each capture is shared by declarations and uses.
export function simplifyGraph(b:RecordBinding,api:string,imports:string){
  const scope=b.owner,items=scope.source().items;
  const fn=items.get(b.name);
  need(fn&&b.kind==="fn","graph reducer entry");
  let a=read(fn.row,`
pub(super) fn @entry<'tcx>(tcx: TyCtxt<'tcx>, body: &mut Body<'tcx>) {
  if body.basic_blocks.len() == 1 {
    body.basic_blocks.as_mut_preserves_cfg()[START_BLOCK].strip_nops();
  } else {
    let (changed, reachable) = @folder::new(tcx, body).simplify();
    if changed {
      body.basic_blocks.invalidate_cfg_cache();
    }
    remove_dead_blocks_with_reachable(body, reachable);
  }
  body.basic_blocks.as_mut_preserves_cfg().shrink_to_fit();
}`);
  const data=items.get(a.folder[0]);
  need(data,"graph reducer state");
  a=read(data.row,`
struct @folder<'a, 'tcx> {
  preserve_switch_reads: bool,
  basic_blocks: &'a mut IndexSlice<BasicBlock, BasicBlockData<'tcx>>,
  @predCount: IndexVec<BasicBlock, u32>,
}`,a);
  const impls=scope.source().implementations.filter(({row,start})=>bind(row.slice(start,row.indexOf("{",start)),"impl<'a, 'tcx> @folder<'a, 'tcx>",a));
  need(impls.length===1,"one traversal impl");
  const {row,start}=impls[0],methods=[...members(row,row.indexOf("{",start))];
  let i=0;
  function consume(grammar:string){
    const d=methods[i++];
    need(d&&!d.vis,"graph traversal operation "+i);
    a=read(d.row,grammar,a);
  }
  let ts=print(a,`import {Body,TyCtxt,BasicBlock,BasicBlockData,DenseBitSet,START_BLOCK,Terminator,TerminatorKind,IndexSlice,IndexVec,MirPhase,ThinVec,SmallVec,StmtDebugInfos,traversal,debug,None,Option,Some,remove_dead_blocks_with_reachable} from "${api}";

export function @entry<tcx>(tcx:TyCtxt<tcx>,body:Body<tcx>){
    if(body.basic_blocks.len()===1){
        body.basic_blocks.as_mut_preserves_cfg().at(START_BLOCK).strip_nops();
    }else{
        let [changed,reachable]=@folder.new(tcx,body).simplify();
        if(changed){
            body.basic_blocks.invalidate_cfg_cache();
        }
        remove_dead_blocks_with_reachable(body,reachable);
    }
    body.basic_blocks.as_mut_preserves_cfg().shrink_to_fit();
}
class @folder<tcx>{
    constructor(private preserve_switch_reads:boolean,private basic_blocks:IndexSlice<tcx>,private @predCount:Uint32Array){}
`);
  consume(`
fn new(tcx: TyCtxt<'tcx>, body: &'a mut Body<'tcx>) -> Self {
    let mut @predCount = IndexVec::from_elem(0u32, &body.basic_blocks);
    @predCount[START_BLOCK] = 1;
    for (_, data) in traversal::preorder(body) {
      for tgt in data.terminator.successors() {
        @predCount[tgt] += 1;
      }
    }
    let preserve_switch_reads = matches!(body.phase, MirPhase::Built | MirPhase::Analysis(_))
      || tcx.sess.opts.unstable_opts.mir_preserve_ub;
    let basic_blocks = body.basic_blocks.as_mut_preserves_cfg();
    @folder { preserve_switch_reads, basic_blocks, @predCount }
  }`);
  // The traversal yields a pair [block, data]. Its second slot mixes a
  // record with the numeric key under Native AOT. The original immutable
  // index slice remains unchanged during this pass over predecessors.
  ts+=print(a,`    static new<tcx>(tcx:TyCtxt<tcx>,body:Body<tcx>){
        let @predCount=IndexVec.from_elem(0,body.basic_blocks);
        @predCount[START_BLOCK]=1;
        let iter=traversal.preorder(body);
        for(let next=iter.next();next;next=iter.next()){
            let [bb]=next;
            let data=body.basic_blocks.at(BasicBlock.new(Number(bb)));
            for(let tgt of data.terminator.successors()){
                @predCount[tgt]++;
            }
        }
        let preserve_switch_reads=body.phase.tag===MirPhase.Built||body.phase.tag===MirPhase.Analysis
            ||tcx.sess.opts.unstable_opts.mir_preserve_ub;
        let basic_blocks=body.basic_blocks.as_mut_preserves_cfg();
        return new @folder(preserve_switch_reads,basic_blocks,@predCount);
    }
`);
  consume(`
#[must_use]
  fn simplify(mut self) -> (bool, DenseBitSet<BasicBlock>) {
    self.strip_nops();
    let mut @mergedList: Vec<BasicBlock> = Vec::new();
    let mut @outer = false;
    loop {
      let mut changed = false;
      for bb in self.basic_blocks.indices() {
        if self.@predCount[bb] == 0 {
          continue;
        }
        debug!(@@message0, bb);
        let mut terminator = self.@takeTerm(bb).expect(@@message1);
        terminator.successors_mut(|successor| {
          self.@collapse(successor, &mut changed);
        });
        let mut @inner = true;
        @mergedList.clear();
        while @inner {
          @inner = false;
          @inner |= self.@branch(&mut terminator);
          @inner |= self.@merge(&mut @mergedList, &mut terminator);
          changed |= @inner;
        }
        let @amount =
          @mergedList.iter().map(|&i| self.basic_blocks[i].statements.len()).sum();
        if @amount > 0 {
          let mut statements = std::mem::take(&mut self.basic_blocks[bb].statements);
          statements.reserve(@amount);
          let mut @parentInfo =
            std::mem::take(&mut self.basic_blocks[bb].after_last_stmt_debuginfos);
          for &from in &@mergedList {
            if let Some(stmt) = self.basic_blocks[from].statements.first_mut() {
              stmt.debuginfos.prepend(&mut @parentInfo);
            }
            statements.append(&mut self.basic_blocks[from].statements);
            @parentInfo =
              std::mem::take(&mut self.basic_blocks[from].after_last_stmt_debuginfos);
          }
          self.basic_blocks[bb].statements = statements;
          self.basic_blocks[bb].after_last_stmt_debuginfos = @parentInfo;
        }
        self.basic_blocks[bb].terminator = terminator;
      }
      if !changed {
        break;
      }
      @outer = true;
    }
    (@outer, self.@reachableMethod())
  }`);
  ts+=print(a,`    simplify():[boolean,DenseBitSet<BasicBlock>]{
        this.strip_nops();
        let @mergedList:BasicBlock[]=[];
        let @outer=false;
        for(;;){
            let changed=false;
            for(let bb of this.basic_blocks.indices()){
                if(this.@predCount[bb]===0){
                    continue;
                }
                debug(${a.message0[0]})?.([bb]);
                let terminator=this.@takeTerm(bb);
                if(!terminator)throw Error(${a.message1[0]});
                terminator.successors_mut(successor=>{
                    return this.@collapse(successor,()=>{changed=true;});
                });
                let @inner=true;
                @mergedList.length=0;
                while(@inner){
                    @inner=this.@branch(terminator);
                    let merged=this.@merge(@mergedList,terminator);
                    if(merged){terminator=merged;@inner=true;}
                    changed ||= @inner;
                }
                let @amount=@mergedList.reduce((sum,i)=>sum+this.basic_blocks.at(i).statements.len(),0);
                if(@amount>0){
                    let statements=this.basic_blocks.at(bb).statements;
                    this.basic_blocks.at(bb).statements=ThinVec.new();
                    statements.reserve(@amount);
                    let @parentInfo=this.basic_blocks.at(bb).after_last_stmt_debuginfos;
                    this.basic_blocks.at(bb).after_last_stmt_debuginfos=StmtDebugInfos.default();
                    for(let from of @mergedList){
                        let stmt=this.basic_blocks.at(from).statements.first_mut();
                        if(stmt){
                            stmt.debuginfos.prepend(@parentInfo);
                        }
                        statements.append(this.basic_blocks.at(from).statements);
                        @parentInfo=this.basic_blocks.at(from).after_last_stmt_debuginfos;
                        this.basic_blocks.at(from).after_last_stmt_debuginfos=StmtDebugInfos.default();
                    }
                    this.basic_blocks.at(bb).statements=statements;
                    this.basic_blocks.at(bb).after_last_stmt_debuginfos=@parentInfo;
                }
                this.basic_blocks.at(bb).terminator=terminator;
            }
            if(!changed){
                break;
            }
            @outer=true;
        }
        return [@outer,this.@reachableMethod()];
    }
`);
  consume(`
fn @reachableMethod(&self) -> DenseBitSet<BasicBlock> {
    let mut reachable = DenseBitSet::new_empty(self.@predCount.len());
    for (bb, &count) in self.@predCount.iter_enumerated() {
      if count > 0 {
        reachable.insert(bb);
      }
    }
    reachable
  }`);
  ts+=print(a,`    @reachableMethod(){
        let reachable=DenseBitSet.new_empty<BasicBlock>(this.basic_blocks.len());
        let @predCount=this.@predCount;for(let bb=0;bb<this.basic_blocks.len();bb++){let count=@predCount[bb];
            if(count>0){
                reachable.insert(BasicBlock.new(bb));
            }
        }
        return reachable;
    }
`);
  consume(`
#[inline]
  fn @takeTerm(&mut self, bb: BasicBlock) -> Option<Terminator<'tcx>> {
    if @dummyTest(&self.basic_blocks[bb]) {
      return None;
    }
    let terminator = &mut self.basic_blocks[bb].terminator;
    let @dummyKind =
      TerminatorKind::Goto { target: BasicBlock::MAX, loop_hint_attrs: ThinVec::new() };
    Some(Terminator {
      source_info: terminator.source_info,
      kind: std::mem::replace(&mut terminator.kind, @dummyKind),
    })
  }`);
  // Move the original terminator out intact. Cloning its shell before
  // replacing the kind gives the sentinel the same concrete class and
  // method table. No detached source remains reachable from the body.
  ts+=print(a,`    @takeTerm(bb:BasicBlock):Option<Terminator<tcx>>{
        if(@dummyTest(this.basic_blocks.at(bb))){
            return None;
        }
        let terminator=this.basic_blocks.at(bb).terminator;
        let @dummyKind=TerminatorKind.Goto({target:BasicBlock.MAX,loop_hint_attrs:ThinVec.new()});
        let dummy=terminator.clone();
        dummy.kind=@dummyKind;
        this.basic_blocks.at(bb).terminator=dummy;
        return Some(terminator);
    }
`);
  consume(`
fn @simple(&mut self, bb: BasicBlock) -> Option<Terminator<'tcx>> {
    match self.basic_blocks[bb] {
      BasicBlockData {
        ref statements,
        terminator:
          ref mut terminator @@at Terminator { kind: TerminatorKind::Goto { .. }, .. },
        ..
      } if statements.is_empty() => self.@takeTerm(bb),
      _ => None,
    }
  }`);
  ts+=print(a,`    @simple(bb:BasicBlock):Option<Terminator<tcx>>{
        let {statements,terminator}=this.basic_blocks.at(bb);
        if(terminator.kind.tag==="Goto"&&statements.is_empty())return this.@takeTerm(bb);
        return None;
    }
`);
  consume(`
fn @collapse(&mut self, start: &mut BasicBlock, changed: &mut bool) {
    let mut @stack: SmallVec<[_; 1]> = Default::default();
    let mut current = *start;
    let mut @trivial = true;
    while let Some(terminator) = self.@simple(current) {
      let Terminator { kind: TerminatorKind::Goto { target, .. }, .. } = terminator else {
        unreachable!();
      };
      @trivial &= self.@predCount[target] == 1;
      @stack.push((current, terminator));
      current = target;
    }
    let last = current;
    *changed |= *start != last;
    *start = last;
    while let Some((current, mut terminator)) = @stack.pop() {
      let Terminator { kind: TerminatorKind::Goto { ref mut target, .. }, .. } = terminator
      else {
        unreachable!();
      };
      if @trivial {
        let mut @predInfo =
          std::mem::take(&mut self.basic_blocks[current].after_last_stmt_debuginfos);
        let debuginfos = if let Some(stmt) = self.basic_blocks[last].statements.first_mut()
        {
          &mut stmt.debuginfos
        } else {
          &mut self.basic_blocks[last].after_last_stmt_debuginfos
        };
        debuginfos.prepend(&mut @predInfo);
      }
      *changed |= *target != last;
      *target = last;
      debug!(@@message2, current, target);
      if self.@predCount[current] == 1 {
        self.@predCount[current] = 0;
      } else {
        self.@predCount[*target] += 1;
        self.@predCount[current] -= 1;
      }
      self.basic_blocks[current].terminator = terminator;
    }
  }`);
  ts+=print(a,`    @collapse(start:BasicBlock,changed:()=>void){
        let @stack=SmallVec.new<{current:BasicBlock,terminator:Terminator<tcx>}>();
        let current=start;
        let @trivial=true;
        for(;;){
            let terminator=this.@simple(current);
            if(!terminator)break;
            if(terminator.kind.tag!=="Goto")throw Error("unreachable");
            let {target}=terminator.kind;
            @trivial=this.@predCount[target]===1&&@trivial;
            @stack.push({current,terminator});
            current=target;
        }
        let last=current;
        if(start!==last)changed();
        start=last;
        while(@stack.len()){
            let {current,terminator}=@stack.pop()!;
            if(terminator.kind.tag!=="Goto")throw Error("unreachable");
            if(@trivial){
                let @predInfo=this.basic_blocks.at(current).after_last_stmt_debuginfos;
                this.basic_blocks.at(current).after_last_stmt_debuginfos=StmtDebugInfos.default();
                let stmt=this.basic_blocks.at(last).statements.first_mut();
                let debuginfos=stmt?stmt.debuginfos:this.basic_blocks.at(last).after_last_stmt_debuginfos;
                debuginfos.prepend(@predInfo);
            }
            if(terminator.kind.target!==last)changed();
            terminator.kind.target=last;
            debug(${a.message2[0]})?.([current,terminator.kind.target]);
            if(this.@predCount[current]===1){
                this.@predCount[current]=0;
            }else{
                this.@predCount[terminator.kind.target]++;
                this.@predCount[current]--;
            }
            this.basic_blocks.at(current).terminator=terminator;
        }
        return start;
    }
`);
  consume(`
fn @merge(
    &mut self,
    @mergedList: &mut Vec<BasicBlock>,
    terminator: &mut Terminator<'tcx>,
  ) -> bool {
    let target = match terminator.kind {
      TerminatorKind::Goto { target, .. } if self.@predCount[target] == 1 => target,
      _ => return false,
    };
    debug!(@@message3, target, terminator);
    *terminator = match self.@takeTerm(target) {
      Some(terminator) => terminator,
      None => {
        return false;
      }
    };
    @mergedList.push(target);
    self.@predCount[target] = 0;
    true
  }`);
  ts+=print(a,`    @merge(@mergedList:BasicBlock[],terminator:Terminator<tcx>):Option<Terminator<tcx>>{
        if(terminator.kind.tag!=="Goto"||this.@predCount[terminator.kind.target]!==1)return None;
        let target=terminator.kind.target;
        debug(${a.message3[0]})?.([target,terminator]);
        let next=this.@takeTerm(target);
        if(!next){
            return None;
        }
        @mergedList.push(target);
        this.@predCount[target]=0;
        return next;
    }
`);
  consume(`
fn @branch(&mut self, terminator: &mut Terminator<'tcx>) -> bool {
    if self.preserve_switch_reads {
      return false;
    }
    let TerminatorKind::SwitchInt { .. } = terminator.kind else {
      return false;
    };
    let Ok(@first) = terminator.successors().all_equal_value() else {
      return false;
    };
    let count = terminator.successors().count();
    self.@predCount[@first] -= (count - 1) as u32;
    debug!(@@message4, terminator);
    terminator.kind = TerminatorKind::goto(@first);
    true
  }`);
  ts+=print(a,`    @branch(terminator:Terminator<tcx>){
        if(this.preserve_switch_reads){
            return false;
        }
        if(terminator.kind.tag!=="SwitchInt"){
            return false;
        }
        let @first=terminator.successors().all_equal_value();
        if(@first===None){
            return false;
        }
        let count=terminator.successors().count();
        this.@predCount[@first>>>0]-=count-1;
        debug(${a.message4[0]})?.([terminator]);
        terminator.kind=TerminatorKind.goto(@first);
        return true;
    }
`);
  consume(`
fn strip_nops(&mut self) {
    for blk in self.basic_blocks.iter_mut() {
      blk.strip_nops();
    }
  }`);
  ts+=print(a,`    strip_nops(){
        for(let blk of this.basic_blocks.iter_mut()){
            blk.strip_nops();
        }
    }
`);
  const dummy=items.get(a.dummyTest[0]);
  need(dummy&&i===methods.length,"dummy sentinel and graph traversal methods");
  a=read(dummy.row,`
#[inline] fn @dummyTest(bbdata: &BasicBlockData<'_>) -> bool {
  match bbdata.terminator.kind {
    TerminatorKind::Goto { target, .. } => target == BasicBlock::MAX,
    _ => false,
  }
}`,a);
  ts+=print(a,`}
function @dummyTest<T>(bbdata:BasicBlockData<T>){
    return bbdata.terminator.kind.tag==="Goto"&&bbdata.terminator.kind.target===BasicBlock.MAX;
}
`);
  const occupied=new Set("body tcx terminator bb changed current start target stmt blocks last data dummy count basic_blocks simplify strip_nops constructor preserve_switch_reads reachable next iter merged frontier".split(" "));
  for(const [key,value] of Object.entries(a)){
    if(key.startsWith("message"))continue;
    if(key==="at"){need(value[0]==="@","binding pattern");continue;}
    const name=typeName(value[0]);
    need(!occupied.has(name),"graph binding collision "+name);
    occupied.add(name);
  }
  for(const i of [0,1,2,3,4]){
    const msg=a["message"+i][0],n=i===1?0:i===2||i===3?2:1;
    need(/^"[^"\\]*"$/.test(msg)&&!/[{}]/.test(msg.replaceAll("{:?}",""))&&msg.split("{:?}").length===n+1,"graph format string");
  }
  for(const [key,...args] of [["message0","bb"],["message2","current","target"],["message3","target","terminator"],["message4","terminator"]])
    verifyEvent(scope,"debug",[a[key][0],...args.flatMap(x=>[",",x])]);
  const source=imports+[fn.row,data.row,row,dummy.row].flat().join(" ");
  checkSimilarity(scope.id+"::"+b.name,source,ts);
  return ts;
}

// A record of delayed edits. Match each operation independently so the
// method order, local bindings, receiver name and cache fields can vary.
export type Operation={key:string;rs:string;ts:string};
function cached(key:string,field:string,kind:string,cleanup:boolean):Operation{
  return {key,rs:`pub(crate) fn @${key}(&mut self) -> BasicBlock {
  if let Some(@varBb) = self.@${field} {
    return @varBb;
  }

  let @varBb = self.@allocate(BasicBlockData::new(
    Terminator {
      source_info: SourceInfo::outermost(self.@spanOf),
      kind: TerminatorKind::${kind},
    },
    ${cleanup},
  ));
  self.@${field} = Some(@varBb);
  @varBb
}`,
    ts:`@${key}(): BasicBlock {
    const self = this;
    if (self._@${field} !== None) {
        return self._@${field};
    }

    let @varBb = self.@allocate(BasicBlockData.new<$@life>({
        source_info: SourceInfo.outermost(self.#@spanOf),
        kind: TerminatorKind.${kind},
    }, ${cleanup}));
    self._@${field} = Some(@varBb);
    return @varBb;
}`};
}

export const operations:Operation[]=[
  {key:"create",rs:`pub(crate) fn @create(@varBody: &Body<'@life>) -> Self {
    let mut @varResult = @owner {
        @map: Default::default(),
        @nops: vec![],
        @blocks: vec![],
        @inserts: vec![],
        @locals: vec![],
        @localBase: @varBody.local_decls.len(),
        @blockBase: @varBody.basic_blocks.len(),
        @resume: None,
        @clean: None,
        @dead: None,
        @terminate: None,
        @spanOf: @varBody.span,
    };
    for (@varBb, @varBlock) in @varBody.basic_blocks.iter_enumerated() {
        if matches!(@varBlock.terminator.kind, TerminatorKind::UnwindResume)
      && @varBlock.statements.is_empty()
        {
      @varResult.@resume = Some(@varBb);
      continue;
        }
        if matches!(@varBlock.terminator.kind, TerminatorKind::Unreachable)
      && @varBlock.statements.is_empty()
        {
      if @varBlock.is_cleanup {
          @varResult.@clean = Some(@varBb);
      } else {
          @varResult.@dead = Some(@varBb);
      }
      continue;
        }
        if let TerminatorKind::UnwindTerminate(@varReason) = @varBlock.terminator.kind
      && @varBlock.statements.is_empty()
        {
      @varResult.@terminate = Some((@varBb, @varReason));
      continue;
        }
    }
    @varResult
}`,
   ts:`private constructor(body: Body<$@life>) {
    this.#@spanOf = body.span;
    this.@localBase = body.local_decls.length;
    this.@blockBase = body.basic_blocks.len();
}

static @create<$@life>(@varBody: Body<$@life>): @owner<$@life> {
    let @varResult = new @owner<$@life>(@varBody);

    for (let {bb:@varBb, block:@varBlock} of @varBody.basic_blocks.iter_enumerated()) {
        if (@varBlock.terminator.kind.tag === "UnwindResume" && !@varBlock.statements.length) {
            @varResult._@resume = Some(@varBb);
            continue;
        }

        if (@varBlock.terminator.kind.tag === "Unreachable" && !@varBlock.statements.length) {
            if (@varBlock.is_cleanup) {
                @varResult._@clean = Some(@varBb);
            } else {
                @varResult._@dead = Some(@varBb);
            }
            continue;
        }

        if (@varBlock.terminator.kind.tag === "UnwindTerminate" && !@varBlock.statements.length) {
            let @varReason = @varBlock.terminator.kind.data;
            @varResult._@terminate = Some([@varBb, @varReason]);
            continue;
        }
    }
    return @varResult;
}`},
  cached("resumeCb","resume","UnwindResume",true),
  cached("cleanCb","clean","Unreachable",true),
  cached("deadCb","dead","Unreachable",false),
  {key:"terminateCb",rs:`pub(crate) fn @terminateCb(&mut self, @varReason: UnwindTerminateReason) -> BasicBlock {
  if let Some((@cached, @why)) = self.@terminate
    && @varReason == @why
  {
    return @cached;
  }

  let @varBb = self.@allocate(BasicBlockData::new(
    Terminator {
      source_info: SourceInfo::outermost(self.@spanOf),
      kind: TerminatorKind::UnwindTerminate(@varReason),
    },
    true,
  ));
  self.@terminate = Some((@varBb, @varReason));
  @varBb
}`,
   ts:`@terminateCb(@varReason: UnwindTerminateReason): BasicBlock {
    const self = this;
    if (self._@terminate !== None) {
        let [@cached, @why] = self._@terminate;
        if (@varReason === @why) return @cached;
    }

    let @varBb = self.@allocate(BasicBlockData.new<$@life>({
        source_info: SourceInfo.outermost(self.#@spanOf),
        kind: TerminatorKind.UnwindTerminate(@varReason),
    }, true));
    self._@terminate = Some([@varBb, @varReason]);
    return @varBb;
}`},
  {key:"patched",rs:`pub(crate) fn @patched(&self, @varBb: BasicBlock) -> bool { self.@map.contains_key(&@varBb) }`,
   ts:`@patched(@varBb: BasicBlock): bool {
    return this.@map.has(@varBb);
}`},
  {key:"lookup",rs:`pub(crate) fn @lookup<'@short>(
  &'@short self,
  @varBody: &'@short Body<'@life>,
  @varBb: BasicBlock,
) -> &'@short BasicBlockData<'@life> {
  match @varBb.index().checked_sub(@varBody.basic_blocks.len()) {
    Some(new) => &self.@blocks[new],
    None => &@varBody[@varBb],
  }
}`,
   ts:`@lookup(@varBody: Body<$@life>, @varBb: BasicBlock): BasicBlockData<$@life> {
    let index = @varBb - @varBody.basic_blocks.len();
    return index >= 0 ? this.@blocks[bound(index, this.@blocks.length)] : @varBody.basic_blocks.at(@varBb);
}`},
  {key:"localWithInfo",rs:`pub(crate) fn @localWithInfo(
  &mut self,
  @varTy: Ty<'@life>,
  @varSpan: Span,
  @info: LocalInfo<'@life>,
) -> Local {
  let @varIndex = self.@localBase + self.@locals.len();
  let mut @varNew_decl = LocalDecl::new(@varTy, @varSpan);
  **@varNew_decl.local_info.as_mut().unwrap_crate_local() = @info;
  self.@locals.push(@varNew_decl);
  Local::new(@varIndex)
}`,
   ts:`@localWithInfo(@varTy: Ty<$@life>, @varSpan: Span, @info: LocalInfo<$@life>): Local {
    let @varIndex = this.@localBase + this.@locals.length;
    let @varNew_decl = LocalDecl.new(@varTy, @varSpan);
    @varNew_decl.local_info.as_mut().unwrap_crate_local().value = @info;
    this.@locals.push(@varNew_decl);
    return Local.new(@varIndex);
}`},
  {key:"temp",rs:`pub(crate) fn @temp(&mut self, @varTy: Ty<'@life>, @varSpan: Span) -> Local { let @varIndex = self.@localBase + self.@locals.len(); self.@locals.push(LocalDecl::new(@varTy, @varSpan)); Local::new(@varIndex) }`,
   ts:`@temp(@varTy: Ty<$@life>, @varSpan: Span): Local {
    let @varIndex = this.@localBase + this.@locals.length;
    this.@locals.push(LocalDecl.new(@varTy, @varSpan));
    return Local.new(@varIndex);
}`},
  {key:"localType",rs:`pub(crate) fn @localType(&self, @varLocal: Local) -> Ty<'@life> { let @varLocal = @varLocal.as_usize(); assert!(@varLocal < self.@localBase + self.@locals.len()); let @varNew_local_idx = @varLocal - self.@localBase; self.@locals[@varNew_local_idx].ty }`,
   ts:`@localType(@varLocal: Local): Ty<$@life> {
    const self = this;
    assert(@varLocal < self.@localBase + self.@locals.length);
    let @varNew_local_idx = @varLocal - self.@localBase;
    return self.@locals[bound(@varNew_local_idx, self.@locals.length)].ty;
}`},
  {key:"allocate",rs:`pub(crate) fn @allocate(&mut self, @varData: BasicBlockData<'@life>) -> BasicBlock { let @varBlock = BasicBlock::from_usize(self.@blockBase + self.@blocks.len()); debug!(trace0, @varBlock, @varData); self.@blocks.push(@varData); @varBlock }`,
   ts:`@allocate(@varData: BasicBlockData<$@life>): BasicBlock {
    let @varBlock = BasicBlock.from_usize(this.@blockBase + this.@blocks.length);
    debug(#0)?.([@varBlock, @varData]);
    this.@blocks.push(@varData);
    return @varBlock;
}`},
  {key:"replace",rs:`pub(crate) fn @replace(&mut self, @varBlock: BasicBlock, new: TerminatorKind<'@life>) { assert!(!self.@map.contains_key(&@varBlock)); debug!(trace0, @varBlock, new); self.@map.insert(@varBlock, new); }`,
   ts:`@replace(@varBlock: BasicBlock, next: TerminatorKind<$@life>) {
    assert(!this.@map.has(@varBlock));
    debug(#0)?.([@varBlock, next]);
    this.@map.set(@varBlock, { value: next });
}`},
  {key:"mutate",rs:`pub(crate) fn @mutate(
  &mut self,
  @varBody: &Body<'@life>,
  @varBb: BasicBlock,
  @varF: impl FnOnce(&mut TerminatorKind<'@life>),
) {
  let @cell = self
    .@map
    .entry(@varBb)
    .or_insert_with(|| @varBody.basic_blocks[@varBb].terminator.kind.clone());
  @varF(@cell);
}`,
   ts:`@mutate(@varBody: Body<$@life>, @varBb: BasicBlock, @varF: (@cell: Cell<TerminatorKind<$@life>>) => void) {
    let @cell = this.@map.get(@varBb);
    if (!@cell) {
        @cell = { value: @varBody.clone_kind(@varBody.basic_blocks.at(@varBb).terminator.kind) };
        this.@map.set(@varBb, @cell);
    }
    @varF(@cell);
}`},
  {key:"nop",rs:`#[tracing::instrument(level="debug",skip(self))] pub(crate) fn @nop(&mut self, @varLoc: Location) { self.@nops.push(@varLoc); }`,
   ts:`@nop(@varLoc: Location) {
    let exit = instrument("@nop", { @varLoc });
    try {
        this.@nops.push(@varLoc);
    } finally { exit(); }
}`},
  {key:"enqueue",rs:`pub(crate) fn @enqueue(&mut self, @varLoc: Location, @varStmt: StatementKind<'@life>) { debug!(trace0, @varLoc, @varStmt); self.@inserts.push((@varLoc, @varStmt)); }`,
   ts:`@enqueue(@varLoc: Location, @varStmt: StatementKind<$@life>) {
    debug(#0)?.([@varLoc, @varStmt]);
    this.@inserts.push({loc:@varLoc,s:@varStmt});
}`},
  {key:"assign",rs:`pub(crate) fn @assign(&mut self, @varLoc: Location, @varPlace: Place<'@life>, @varRv: Rvalue<'@life>) { self.@enqueue(@varLoc, StatementKind::Assign(Box::new((@varPlace, @varRv)))); }`,
   ts:`@assign(@varLoc: Location, @varPlace: Place<$@life>, @varRv: Rvalue<$@life>) {
    this.@enqueue(@varLoc, StatementKind.Assign(Box.new(new Assignment(@varPlace, @varRv))));
}`},
  {key:"apply",rs:`pub(crate) fn @apply(self, @varBody: &mut Body<'@life>) {
    debug!(trace0,
        self.@locals.len(),
        @varBody.local_decls.len(),
        self.@locals
    );
    debug!(trace1,
        self.@blocks.len(),
        @varBody.basic_blocks.len()
    );
    debug_assert_eq!(self.@blockBase, @varBody.basic_blocks.len());
    let @varBbs = if self.@map.is_empty() && self.@blocks.is_empty() {
        @varBody.basic_blocks.as_mut_preserves_cfg()
    } else {
        @varBody.basic_blocks.as_mut()
    };
    @varBbs.extend(self.@blocks);
    @varBody.local_decls.extend(self.@locals);
    for loc in self.@nops {
        @varBbs[loc.block].statements[loc.statement_index].make_nop(true);
    }
    let mut @pending = self.@inserts;
    @pending.sort_by_key(|s| s.0);
    while !@pending.is_empty() {
        let mut i = @pending.len() - 1;
        let block = @pending[i].0.block;
        while i != 0 && @pending[i - 1].0.block == block {
      i -= 1;
        }
        if i + 1 == @pending.len() {
      let (loc, s) = @pending.pop().unwrap();
      let source_info = Self::@source(&@varBbs[block], loc);
      @varBbs[block].statements.insert(loc.statement_index, Statement::new(source_info, s));
        } else {
      let new: Vec<(usize, Statement<'@life>)> = @pending
          .drain(i..)
          .enumerate()
          .map(|(@varIdx, (loc, s))| {
              let source_info = Self::@source(&@varBbs[block], loc);
              (loc.statement_index + @varIdx, Statement::new(source_info, s))
          })
          .collect();
      let old = std::mem::take(&mut @varBbs[block].statements);
      @merge(old, new, &mut @varBbs[block].statements);
        }
    }
    #[allow(rustc::potential_query_instability)]
    for (@varSrc, @varPatch) in self.@map {
        debug!(trace2, @varSrc);
        let bb = &mut @varBbs[@varSrc];
        if let TerminatorKind::Unreachable = @varPatch {
      bb.statements.clear();
        }
        bb.terminator.kind = @varPatch;
    }
}`,
   ts:`@apply(@varBody: Body<$@life>) {
    const self = this;
    debug(#0)?.([
        self.@locals.length, @varBody.local_decls.length, self.@locals
    ]);
    debug(#1)?.([
        self.@blocks.length, @varBody.basic_blocks.len()
    ]);

    debug_assert_eq(self.@blockBase, @varBody.basic_blocks.len());
    let @varBbs = !self.@map.size && !self.@blocks.length
        ? @varBody.basic_blocks.as_mut_preserves_cfg()
        : @varBody.basic_blocks.as_mut();
    for (let block of self.@blocks) @varBbs.push(block);
    for (let item of self.@locals) @varBody.local_decls.push(item);

    for (let loc of self.@nops) {
        let statements = @varBody.basic_blocks.at(loc.block).statements;
        statements[bound(loc.statement_index, statements.length) >>> 0].make_nop(true);
    }

    let @pending = self.@inserts;
    @pending.sort((a, b) => compare(a.loc, b.loc));

    while (@pending.length) {
        let i = @pending.length - 1;
        let block = @pending[i].loc.block;
        while (i !== 0 && @pending[i - 1].loc.block === block) {
            i -= 1;
        }
        if (i + 1 === @pending.length) {
            let {loc, s} = @pending[i];
            @pending.pop();
            let source_info = @owner.@source(@varBbs[block >>> 0], loc);
            let statements = @varBbs[block >>> 0].statements;
            statements.splice(bound(loc.statement_index, statements.length + 1), 0, Statement.new(source_info, s));
        } else {
            let next: Vec<[usize, Statement<$@life>]> = [];
            for (let @varIdx = 0; i + @varIdx < @pending.length; @varIdx++) {
                let {loc, s} = @pending[i + @varIdx];
                let source_info = @owner.@source(@varBbs[block >>> 0], loc);
                next.push([loc.statement_index + @varIdx, Statement.new(source_info, s)]);
            }
            @pending.splice(i);
            let old = @varBbs[block >>> 0].statements;
            @varBbs[block >>> 0].statements = [];
            @merge(old, next, @varBbs[block >>> 0].statements);
        }
    }

    // #[allow(rustc::potential_query_instability)]
    self.@map.forEach((@varPatch, @varSrc) => {
        debug(#2)?.(@varSrc);
        let bb = @varBbs[Number(@varSrc) >>> 0];
        if (@varPatch.value.tag === "Unreachable") {
            bb.statements.splice(0);
        }
        bb.terminator.kind = @varPatch.value;
    });
}`},
  {key:"source",rs:`fn @source(@varData: &BasicBlockData<'_>, @varLoc: Location) -> SourceInfo { match @varData.statements.get(@varLoc.statement_index) { Some(@varStmt) => @varStmt.source_info, None => @varData.terminator.source_info, } }`,
   ts:`private static @source<$@life>(@varData: BasicBlockData<$@life>, @varLoc: Location): SourceInfo {
    let i = @varLoc.statement_index >>> 0;
    let @varStmt = i === @varLoc.statement_index ? @varData.statements[i] : undefined;
    return @varStmt ? @varStmt.source_info : @varData.terminator.source_info;
}`},
  {key:"sourceAt",rs:`pub(crate) fn @sourceAt(&self, @varBody: &Body<'@life>, @varLoc: Location) -> SourceInfo { let @varData = self.@lookup(@varBody, @varLoc.block); Self::@source(@varData, @varLoc) }`,
   ts:`@sourceAt(@varBody: Body<$@life>, @varLoc: Location): SourceInfo {
    let @varData = this.@lookup(@varBody, @varLoc.block);
    return @owner.@source(@varData, @varLoc);
}`},
];

export const mergeRule={rs:`fn @merge<'@life>(
  xs: ThinVec<Statement<'@life>>,
  ys: Vec<(usize, Statement<'@life>)>,
  zs: &mut ThinVec<Statement<'@life>>,
) {
  zs.reserve(xs.len() + ys.len());
  let mut xs = xs.into_iter().peekable();
  let mut ys = ys.into_iter().peekable();

  let mut zi = 0;
  while let (Some(_), Some((yi, _))) = (xs.peek(), ys.peek()) {
    if *yi != zi {
      zs.push(xs.next().unwrap());
    } else {
      zs.push(ys.next().unwrap().1);
    }
    zi += 1;
  }

  zs.extend(xs);
  for (_, s) in ys {
    zs.push(s);
  }
}`,
  ts:`function @merge<$@life>(
    xs: ThinVec<Statement<$@life>>,
    ys: Vec<[usize, Statement<$@life>]>,
    zs: ThinVec<Statement<$@life>>,
) {
    let x = 0, y = 0;
    let zi = 0;
    while (x < xs.length && y < ys.length) {
        let yi = ys[y][0];
        if (yi !== zi) {
            zs.push(xs[x++]);
        } else {
            zs.push(ys[y++][1]);
        }
        zi += 1;
    }
    while (x < xs.length) zs.push(xs[x++]);
    while (y < ys.length) zs.push(ys[y++][1]);
}`};

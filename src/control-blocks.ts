// Bind complete methods by their Rust signatures and bodies, including
// inter-method calls. The order and private method names can change.
import {bind,inside,read,print,type Captures} from "./choice-head";
import {top} from "./fragment";
import type {Row} from "./item-syntax";
import {controlInputs} from "./control-inputs";
import type {RecordIndex} from "./record-index";
import {typeName} from "./record-fields";
import {groupEnd} from "./rust";
import {need} from "./traversal-model";
import {visitorSource} from "./visitor-source";

const methods:[string,string][]=[
  [`fn @op_block_data(&self, @blk: BasicBlock) -> &CFGBlock<'@tcx> { &self.basic_blocks[@blk] }`,
`    @op_block_data(@blk: BasicBlock): CFGBlock<@tcx, Tail> {
        return this.basic_blocks.get(@blk);
    }`],
  [`fn @op_block_data_mut(&mut self, @blk: BasicBlock) -> &mut CFGBlock<'@tcx> { &mut self.basic_blocks[@blk] }`,
`    @op_block_data_mut(@blk: BasicBlock): CFGBlock<@tcx, Tail> {
        return this.basic_blocks.get(@blk);
    }`],
  [`pub(crate) fn @op_assert_terminator(&self, @bb: BasicBlock) -> &Terminator<'@tcx> { &self.@op_block_data(@bb).as_ref().left().unwrap().terminator }`,
`    @op_assert_terminator(@bb: BasicBlock): Terminator<@tcx, Tail> {
        return this.@op_block_data(@bb).as_ref().left().terminator;
    }`],
  [`pub(crate) fn @op_assert_terminator_mut(&mut self, @bb: BasicBlock) -> &mut Terminator<'@tcx> { &mut self.@op_block_data_mut(@bb).as_mut().left().unwrap().terminator }`,
`    @op_assert_terminator_mut(@bb: BasicBlock): Terminator<@tcx, Tail> {
        return this.@op_block_data_mut(@bb).as_mut().left().terminator;
    }`],
  [`pub(crate) fn @op_statements(&self, @blk: BasicBlock) -> &[Statement<'@tcx>] { match &self.basic_blocks[@blk] { CFGBlock::Left(@bb) => &@bb.statements, CFGBlock::Right(@bb) => &@bb.statements, } }`,
`    @op_statements(@blk: BasicBlock): readonly Statement<@tcx>[] {
        let @bb = this.basic_blocks.get(@blk);
        return @bb.is_left() ? @bb.left().statements : @bb.right().statements;
    }`],
  [`pub(crate) fn @op_statements_mut(&mut self, @blk: BasicBlock) -> &mut ThinVec<Statement<'@tcx>> { match &mut self.basic_blocks[@blk] { CFGBlock::Left(@bb) => &mut @bb.statements, CFGBlock::Right(@bb) => &mut @bb.statements, } }`,
`    @op_statements_mut(@blk: BasicBlock): ThinVec<Statement<@tcx>> {
        let @bb = this.basic_blocks.get(@blk);
        return @bb.is_left() ? @bb.left().statements : @bb.right().statements;
    }`],
  [`pub(crate) fn @op_into_basic_blocks(self) -> IndexVec<BasicBlock, BasicBlockData<'@tcx>> { self.basic_blocks.into_iter().map(|@bb| @bb.left().unwrap()).collect() }`,
`    @op_into_basic_blocks(): IndexVec<BasicBlock, BasicBlockData<@tcx, Tail>> {
        const blocks = new FinalVec<BasicBlock, BasicBlockData<@tcx, Tail>>();
        for (const @bb of this.basic_blocks.raw) blocks.push(@bb.left());
        return blocks;
    }`],
  [`#[inline(never)] pub(crate) fn @op_start_new_block(&mut self) -> BasicBlock { self.basic_blocks.push(Either::Right(UnterminatedBlockData::new(ThinVec::new(), @@cleanup))) }`,
`    @op_start_new_block(): BasicBlock {
        return this.basic_blocks.push(Either.Right(UnterminatedBlockData.new(ThinVec.new(), @cleanup)));
    }`],
  [`pub(crate) fn @op_start_new_cleanup_block(&mut self) -> BasicBlock { self.basic_blocks.push(Either::Right(UnterminatedBlockData::new(ThinVec::new(), @@cleanup))) }`,
`    @op_start_new_cleanup_block(): BasicBlock {
        return this.basic_blocks.push(Either.Right(UnterminatedBlockData.new(ThinVec.new(), @cleanup)));
    }`],
  [`pub(crate) fn @op_push(&mut self, @block: BasicBlock, @statement: Statement<'@tcx>) { debug!("push({:?}, {:?})", @block, @statement); self.@op_statements_mut(@block).push(@statement); }`,
`    @op_push(@block: BasicBlock, @statement: Statement<@tcx>) {
        debug("push({:?}, {:?})")?.([@block, @statement]);
        this.@op_statements_mut(@block).push(@statement);
    }`],
  [`pub(crate) fn @op_push_assign( &mut self, @block: BasicBlock, @source_info: SourceInfo, @place: Place<'@tcx>, @rvalue: Rvalue<'@tcx>, ) { self.@op_push( @block, Statement::new(@source_info, StatementKind::Assign(Box::new((@place, @rvalue)))), ); }`,
`    @op_push_assign(@block: BasicBlock, @source_info: SourceInfo, @place: Place<@tcx>, @rvalue: Rvalue<@tcx>) {
        this.@op_push(@block, Statement.new(@source_info, StatementKind.Assign([@place, @rvalue])));
    }`],
  [`pub(crate) fn @op_push_assign_constant( &mut self, @block: BasicBlock, @source_info: SourceInfo, @temp: Place<'@tcx>, @constant: ConstOperand<'@tcx>, ) { self.@op_push_assign( @block, @source_info, @temp, Rvalue::Use(Operand::Constant(Box::new(@constant)), WithRetag::Yes), ); }`,
`    @op_push_assign_constant(@block: BasicBlock, @source_info: SourceInfo, @temp: Place<@tcx>, @constant: ConstOperand<@tcx>) {
        this.@op_push_assign(@block, @source_info, @temp, Rvalue.Use(Operand.Constant(@constant), WithRetag.Yes));
    }`],
  [`pub(crate) fn @op_push_assign_unit( &mut self, @block: BasicBlock, @source_info: SourceInfo, @place: Place<'@tcx>, tcx: TyCtxt<'@tcx>, ) { self.@op_push_assign( @block, @source_info, @place, Rvalue::Use( Operand::zero_sized_constant(tcx.types.unit, @source_info.span), WithRetag::Yes, ), ); }`,
`    @op_push_assign_unit(@block: BasicBlock, @source_info: SourceInfo, @place: Place<@tcx>, tcx: TyCtxt<@tcx>) {
        this.@op_push_assign(
            @block,
            @source_info,
            @place,
            Rvalue.Use(Operand.zero_sized_constant(tcx.types.unit, @source_info.span), WithRetag.Yes),
        );
    }`],
  [`pub(crate) fn @op_push_fake_read( &mut self, @block: BasicBlock, @source_info: SourceInfo, @cause: FakeReadCause, @place: Place<'@tcx>, ) { let kind = StatementKind::FakeRead(Box::new((@cause, @place))); let @stmt = Statement::new(@source_info, kind); self.@op_push(@block, @stmt); }`,
`    @op_push_fake_read(@block: BasicBlock, @source_info: SourceInfo, @cause: FakeReadCause, @place: Place<@tcx>) {
        let kind = StatementKind.FakeRead([@cause, @place]);
        let @stmt = Statement.new(@source_info, kind);
        this.@op_push(@block, @stmt);
    }`],
  [`pub(crate) fn @op_push_place_mention( &mut self, @block: BasicBlock, @source_info: SourceInfo, @place: Place<'@tcx>, ) { let kind = StatementKind::PlaceMention(Box::new(@place)); let @stmt = Statement::new(@source_info, kind); self.@op_push(@block, @stmt); }`,
`    @op_push_place_mention(@block: BasicBlock, @source_info: SourceInfo, @place: Place<@tcx>) {
        let kind = StatementKind.PlaceMention(@place);
        let @stmt = Statement.new(@source_info, kind);
        this.@op_push(@block, @stmt);
    }`],
  [`pub(crate) fn @op_terminate( &mut self, @block: BasicBlock, source_info: SourceInfo, kind: TerminatorKind<'@tcx>, ) -> &mut Terminator<'@tcx> { debug!("terminating block {:?} <- {:?}", @block, kind); debug_assert!( self.@op_block_data(@block).is_right(), "terminate: block {:?}={:?} already has a terminator set", @block, self.@op_block_data(@block) ); let UnterminatedBlockData { statements, is_cleanup } = self.@op_block_data_mut(@block).as_mut().right().unwrap(); *self.@op_block_data_mut(@block) = Either::Left(BasicBlockData::new_stmts( std::mem::take(statements), Terminator { source_info, kind }, *is_cleanup, )); &mut self.@op_block_data_mut(@block).as_mut().left().unwrap().terminator }`,
`    @op_terminate(@block: BasicBlock, source_info: SourceInfo, kind: TerminatorKind<@tcx, Tail>): Terminator<@tcx, Tail> {
        debug("terminating block {:?} <- {:?}")?.([@block, kind]);
        if (debug_assertions && !this.@op_block_data(@block).is_right()) {
            debug_assert(false, "terminate: block {:?}={:?} already has a terminator set", @block, this.@op_block_data(@block));
        }
        let unfinished = this.@op_block_data_mut(@block).as_mut().right();
        let { statements, is_cleanup } = unfinished;
        unfinished.statements = [];
        this.@op_block_data_mut(@block).replace(Either.Left(BasicBlockData.new_stmts<@tcx, Tail>(
            statements, { source_info, kind }, is_cleanup,
        )));
        return this.@op_block_data_mut(@block).as_mut().left().terminator;
    }`],
  [`pub(crate) fn @op_goto( &mut self, @origin: BasicBlock, source_info: SourceInfo, target: BasicBlock, ) -> &mut Terminator<'@tcx> { self.@op_goto_with_hints(@origin, source_info, target, ThinVec::new()) }`,
`    @op_goto(@origin: BasicBlock, source_info: SourceInfo, target: BasicBlock): Terminator<@tcx, Tail> {
        return this.@op_goto_with_hints(@origin, source_info, target, []);
    }`],
  [`#[inline(always)] pub(crate) fn @op_goto_with_hints( &mut self, @origin: BasicBlock, source_info: SourceInfo, target: BasicBlock, loop_hint_attrs: ThinVec<UnrollAttr>, ) -> &mut Terminator<'@tcx> { self.@op_terminate(@origin, source_info, TerminatorKind::Goto { target, loop_hint_attrs }) }`,
`    @op_goto_with_hints(@origin: BasicBlock, source_info: SourceInfo, target: BasicBlock, loop_hint_attrs: ThinVec<UnrollAttr>): Terminator<@tcx, Tail> {
        return this.@op_terminate(@origin, source_info, TerminatorKind.Goto({ target, loop_hint_attrs }));
    }`],
];

function parse(row:Row){
  const {tcx,body}=read(row,"impl<'@tcx> CFG<'@tcx> @@body");
  typeName(tcx[0]);
  const inner=inside(body),rules=new Set(methods),bindings:Captures={tcx};
  const events:Row[]=[];
  const seen=new Set(["constructor","prototype","basic_blocks"]),chunks:{name:string;code:string}[]=[];
  for(let i=0;i<inner.length;){
    const brace=top(inner,"{",i);
    need(brace<inner.length,"block operation");
    const next=groupEnd(inner,brace),method=inner.slice(i,next);
    i=next;
    const pos=method.indexOf("debug");
    if(pos>=0)events.push(method.slice(pos+3,groupEnd(method,pos+2)-1));
    let matched=false;
    for(const pair of rules){
      const a=bind(method,pair[0],bindings);
      if(!a)continue;
      const name=method[method.indexOf("fn")+1];
      need(!seen.has(typeName(name)),"duplicate CFG operation");
      seen.add(name);
      const local=new Set(["this","blocks","unfinished","debug","Statement","StatementKind","Rvalue","Operand","kind","source_info","tcx","target","loop_hint_attrs","statements","is_cleanup"]);
      for(const [key,[value]] of Object.entries(a)){
        if(key.startsWith("op_"))bindings[key]=[value];
        else if(key==="cleanup")need(value==="true"||value==="false","cleanup bit");
        else if(key!=="tcx"){
          need(!local.has(typeName(value))||key==="source_info"&&value==="source_info","shadowed CFG input");
          local.add(value);
        }
      }
      chunks.push({name,code:print(a,pair[1])});
      rules.delete(pair);matched=true;break;
    }
    need(matched,"unrecognized block operation "+method.slice(0,17).join(" "));
  }
  need(!rules.size,"missing block operation");
  return {a:bindings,chunks,events};
}

export function controlBlocks(tokens:Row,get:()=>RecordIndex,debug:boolean){
  if(!["CFGBlock","UnterminatedBlockData","FakeReadCause","TerminatorKind","WithRetag"].every(t=>tokens.includes(t)))return;
  const {d,a,chunks,notes,events}=visitorSource(tokens,parse);
  const api=controlInputs(get(),d,debug,events);
  const lead=notes(0,"use"),content=chunks.map(({name,code})=>notes(4,"fn",name)+code).join("\n\n");
  return `${lead}import { Either, UnrollAttr, ThinVec, IndexVec, FinalVec, CFGBlock, UnterminatedBlockData } from "${api}";
import { BasicBlock, BasicBlockData, SourceInfo, Terminator, TerminatorKind, Statement, StatementKind, Place, Rvalue, WithRetag, Operand, ConstOperand, FakeReadCause } from "${api}";
import { TyCtxt, debug_assertions, debug_assert } from "${api}";
import { debug } from "@rc2ts/host";

export class CFG<${a.tcx[0]}, Tail extends {tag:"TailCall"}=never> {
    basic_blocks = new IndexVec<BasicBlock, CFGBlock<${a.tcx[0]}, Tail>>();

${content}
${notes(4)}}
`;
}

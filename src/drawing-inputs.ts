// Only the fields, borrowed iterators and formatter methods consumed by
// a graph writer. The caller provides the actual MIR + formatting impls.
import {binding} from "./flow-bindings";
import {sameBinding} from "./input-shapes";
import {signature} from "./lint-handler";
import type {RecordIndex,RecordScope} from "./record-index";
import {need} from "./traversal-model";
import {rustTokens} from "./rust";

export function graphConstructors(s:RecordScope){
  for(const [name,file,method] of [
    ["Graph","graph","pub fn new(name:String,nodes:Vec<Node>,edges:Vec<Edge>)->Graph{Graph{name,nodes,edges}}"],
    ["Edge","node","pub fn new(from:String,to:String,label:String)->Edge{Edge{from,to,label}}"],
    ["Node","node","pub fn new(stmts:Vec<String>,label:String,title:String,style:NodeStyle)->Node{Node{stmts,label,title,style,}}"],
    ["NodeStyle","node","impl Default for NodeStyle{fn default()->NodeStyle{NodeStyle{title_bg:None,last_stmt_sep:false,}}}"],
  ]){
    const b=s.find([name]);
    need(b&&sameBinding(s.find(["gsgdt",name]),b),"unresolved graph import "+name);
    if(b.external){need(b.external==="gsgdt::"+name,"unknown drawing API");continue;}
    need(b.kind==="struct"&&b.name===name&&b.owner.id==="gsgdt::"+file,"drawing provider");
    const tokens=b.owner.packageTokens?.(),pattern=rustTokens(method);
    need(b.owner.registry==="gsgdt-0.1.2"&&tokens?.some((v,i)=>v===pattern[0]&&pattern.every((t,j)=>tokens[i+j]===t)),"unexpected gsgdt "+name);
  }
}

export function drawingInputs(ctx:RecordIndex,options:ReadonlySet<string>){
  const s=ctx.scope,root=binding(s,"Body","struct").owner,ty=binding(s,"TyCtxt","struct").owner;
  need(root.id==="rustc_middle::mir"&&s.primitive("bool")&&ty.id==="rustc_middle::ty::context"&&
    ["String","Vec","Some","Default"].every(k=>s.prelude(k))&&!s.macro(["format"]),"graph prelude");
  for(const name of ["Body","BasicBlock","DefId","TyCtxt"])
    need(sameBinding(s.find([name]),binding(root,name,"struct")),"unresolved graph type "+name);
  const index=binding(root,"DefId").owner,blocks=binding(root,"BasicBlocks","struct").owner;
  need(index.id==="rustc_span::def_id"&&root.orderedIndex?.(["BasicBlock"])&&
    index.orderedIndex?.(["CrateNum"])&&index.orderedIndex?.(["DefIndex"]),"index contract");
  signature(index,"pub krate:CrateNum,");
  signature(index,"pub index:DefIndex,");
  signature(root,"pub source:MirSource<'tcx>,");
  signature(root,"pub fn def_id(&self)->DefId{self.instance.def_id()}");
  signature(root,"pub basic_blocks:BasicBlocks<'tcx>,");
  signature(root,"impl<'tcx> Index<BasicBlock> for Body<'tcx>{type Output=BasicBlockData<'tcx>;");
  signature(root,"fn index(&self,index:BasicBlock)->&BasicBlockData<'tcx>{&self.basic_blocks[index]}");
  signature(blocks,"type Target=IndexSlice<BasicBlock,BasicBlockData<'tcx>>;");
  signature(blocks,"fn deref(&self)->&IndexSlice<BasicBlock,BasicBlockData<'tcx>>{&self.basic_blocks}");
  signature(binding(blocks,"IndexSlice").owner,
    "pub fn iter_enumerated(&self)->impl DoubleEndedIterator<Item=(I,&T)>+ExactSizeIterator{");
  signature(root,"pub statements:ThinVec<Statement<'tcx>>,");
  signature(root,"pub is_cleanup:bool,");
  signature(root,"pub terminator:Terminator<'tcx>,");
  const term=binding(root,"Terminator").owner,pretty=root.child("pretty");
  signature(term,"pub kind:TerminatorKind<'tcx>,");
  signature(term,"pub fn successors(&self)->Successors<'_>{self.kind.successors()}");
  signature(term,"pub type Successors<'a>=impl DoubleEndedIterator<Item=BasicBlock>+'a;");
  signature(pretty,"impl Debug for Statement<'_>{");
  signature(pretty,"impl<'tcx> TerminatorKind<'tcx>{");
  signature(pretty,"pub fn fmt_successor_labels(&self)->Vec<Cow<'static,str>>{");
  signature(pretty,"pub fn fmt_head<W:fmt::Write>(&self,fmt:&mut W)->fmt::Result{");
  signature(ty,"impl<'tcx> Deref for TyCtxt<'tcx>{type Target=&'tcx GlobalCtxt<'tcx>;");
  signature(ty,"pub sess:&'tcx Session,");
  const session=binding(ty,"Session").owner,settings=session.find(["config","Options"])?.owner;
  signature(session,"pub opts:config::Options,");
  signature(settings,"unstable_opts:UnstableOptions[SUBSTRUCT]");
  for(const name of options)signature(settings,name+":bool=(");
  const optionsType=Array.from(options,k=>k+": boolean;").join(" ");
  return ctx.inputs(s,[
    'type Debug = import("@rc2ts/collections").debug_fmt.Debug;',
    'type Result = import("@rc2ts/collections").debug_fmt.Result;',
    'type Formatter = import("@rc2ts/collections").debug_fmt.Formatter;',
    "export type BasicBlock = number;",
    "export type DefId = { krate: number; index: number };",
    "export type TyCtxt<T> = { sess: { opts: { unstable_opts: { "+optionsType+" } } } };",
    "interface BasicBlockData {",
    "    is_cleanup: boolean;",
    '    statements: Pick<import("@rc2ts/collections").ThinVec<Debug>, "iter">;',
    "    terminator: {",
    "        kind: { fmt_successor_labels(): readonly string[]; fmt_head(fmt: Formatter): Result };",
    "        successors(): Iterable<BasicBlock>;",
    "    };",
    "}",
    "export interface Body<T> {",
    "    source: {def_id(): DefId};",
    '    basic_blocks: Pick<import("@rc2ts/collections").IndexedRows<BasicBlock, BasicBlockData>, "at" | "len">;',
    "}","",
  ].join("\n"));
}

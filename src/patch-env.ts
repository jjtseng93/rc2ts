import {definition} from "./expansion-bridge";
import {binding} from "./flow-bindings";
import {flowTrait,unitImpl} from "./flow-traits";
import {visitorLoop} from "./filter-visitors";
import {members} from "./receiver-types";
import {shape} from "./record-repetitions";
import {sameBinding} from "./input-shapes";
import {api} from "./linked-schema";
import {checkSimilarity} from "./similarity";
import {requireShape} from "./record-repetitions";
import {signature} from "./lint-handler";
import {collectionGraph,publishPortions} from "./collection-graph";
import {publishMutable} from "./mut-walk";
import {need} from "./traversal-model";
import type {RecordIndex,RecordScope} from "./record-index";
import type {Capture} from "./record-repetitions";

// Reuse the mutable visitor projection. Its Body extends the shared pass graph.
export function sharedMir(ctx:RecordIndex){return mutableViews(ctx).data;}

export function mutableViews(ctx:RecordIndex){
  const s=ctx.scope,root=s.parent?.();
  const mir=definition(s,"Body","struct","rustc_middle::mir");
  binding(mir,"TyCtxt","struct");
  const ty=ctx.typeImport(s,["rustc_middle","ty","TyCtxt"],true);
  const trait=s.find(["visit","MutVisitor"]);
  need(trait?.kind==="trait"&&root,"mut visitor");
  const a:Capture={bodyType:"Body",visitor:trait.name,entry:"visit_body_preserves_cfg",onValue:"visit_rvalue",onLocal:"visit_local_decl",
    index:"Local",value:"rvalue",values:"Rvalue",locals:"LocalDecl",receiver:"TyCtxt",tcx:"tcx",life:"tcx",
    location:"Location",source:"CopyForDeref",target:"Use",operands:"Operand",copy:"Copy",mode:"WithRetag",flag:"No",
    test:"is_deref_temp",storage:"local_info",borrow:"as_mut",unwrap:"unwrap_crate_local",infoType:"LocalInfo",unit:"Boring"
  };
  const views=publishMutable(ctx,trait,a,ty);
  publishPassGraph(ctx,root);
  return views;
}

export function publishPassGraph(ctx:RecordIndex,root:RecordScope){
  for(const scope of root.children()){
    for(const d of scope.source().implementations){
      if(!d.row.includes("MirPass"))continue;
      const model=(()=>{
        try{
          const impl=unitImpl(scope,d);
          if(impl.trait.owner!==root.find(["MirPass"])?.owner||impl.trait.via!==root)return;
          const {loop,source}=visitorLoop(scope,impl);
          const model=flowTrait({...ctx,scope},impl,visitorLoop);
          const graph=collectionGraph(ctx,impl.data.binding!,loop,new Set([source]));
          return {portions:[...graph.portions,...model.portions]};
        }catch(e){if(!(e instanceof SyntaxError))throw e;}
      })();
      if(!model)continue;
      publishPortions(ctx,model.portions);
      return;
    }
  }
  throw SyntaxError("missing shared body");
}
type Part={rs:string[];ts:string[]};

// Disjoint fields of these MIR variants share one physical layout.
// Test the actual discriminant, because inactive payloads are undefined.
export const branchSlots="discr:undefined,targets:undefined,cond:undefined,expected:undefined,msg:undefined,unwind:undefined,place:undefined,replace:undefined,drop:undefined,operands:undefined,func:undefined";


// Group the actual constructor bodies from the MIR module. The edit
// queue and the CFG edge passes consume different views of its fields.
export function blockConstructors(s:RecordScope,group?:Part){
  const target=binding(s,"BasicBlockData","struct"),rs:string[]=[],ts:string[]=[];
  function part(name:string,syntax:string,code:string){
    const row=api(target,name);
    requireShape(row,syntax,{});
    rs.push("pub "+row.join(" "));ts.push(code);
    return code;
  }
  const newBlock=part("new",
    `fn new(terminator:Terminator<'tcx>,is_cleanup:bool)->BasicBlockData<'tcx>{BasicBlockData::new_stmts(ThinVec::new(),terminator,is_cleanup)}`,
`    static new<$tcx>(terminator: Terminator<$tcx>, is_cleanup: bool) {
        return BasicBlockData.new_stmts([], terminator, is_cleanup);
    }`);
  const newStatements=part("new_stmts",
    `fn new_stmts(statements:ThinVec<Statement<'tcx>>,terminator:Terminator<'tcx>,is_cleanup:bool,)->BasicBlockData<'tcx>{
      BasicBlockData {statements,after_last_stmt_debuginfos:StmtDebugInfos::default(),terminator,is_cleanup,}}`,
`    static new_stmts<$tcx>(statements: ThinVec<Statement<$tcx>>, terminator: Terminator<$tcx>, is_cleanup: bool) {
        return new BasicBlockData(statements, StmtDebugInfos.default(), terminator, is_cleanup);
    }`);
  const empty=part("is_empty_unreachable",
    `fn is_empty_unreachable(&self)->bool{self.statements.is_empty()&&matches!(self.terminator.kind,TerminatorKind::Unreachable)}`,
`    is_empty_unreachable?(){return !this.statements.length&&this.terminator.kind.tag==="Unreachable";}`);
  checkSimilarity(target.owner.id+"::"+target.name,rs.join("\n"),ts.join("\n"));
  if(group){group.rs.push(...rs);group.ts.push(...ts);}
  return {newBlock,newStatements,empty};
}

export function patchEnv(ctx:RecordIndex){
  const s=ctx.scope,mir="rustc_middle::mir";
  for(const name of ["Body","LocalDecl","SourceInfo","BasicBlockData","Location"])definition(s,name,"struct",mir);
  const info=definition(s,"LocalInfo","enum",mir);
  const statement=definition(s,"Statement","struct",mir+"::statement");
  definition(s,"Terminator","struct",mir+"::terminator");
  for(const name of ["StatementKind","Rvalue","TerminatorKind","UnwindTerminateReason"])definition(s,name,"enum",mir+"::syntax");
  definition(s,"Place","struct",mir+"::syntax");
  definition(s,"Ty","struct","rustc_middle::ty");
  definition(s,"Span","struct","rustc_span::span_encoding");
  definition(s,"Idx","trait","rustc_index::idx");
  const vec=s.find(["ThinVec"]);
  need((vec?.external==="thin_vec::ThinVec"||vec?.owner.registry?.startsWith("thin-vec-")&&vec.kind==="struct"&&vec.name==="ThinVec")&&s.find(["FxHashMap"])?.hashMap,
    "expected index map and vector bindings");
  signature(statement,"pub fn as_local(&self)->Option<Local>{self.as_ref().as_local()}");
  signature(statement,"pub fn as_local(&self)->Option<Local>{match *self{ PlaceRef{local,projection:[]}=>Some(local), _=>None, }}");
  signature(info,"pub fn is_deref_temp(&self)->bool{match self.local_info(){LocalInfo::DerefTemp=>true,_=>false,}}");
  const index=(name:string)=>{
    const b=binding(s,name,"struct");
    need(b.owner===info&&b.indexMax,"bounded MIR index");
    return b.indexMax;
  };
  // Only the active Set case can reach the local-info borrow. Check the
  // upstream constructors and the complete methods used for each projection.
  const data=sharedMir(ctx),reason=ctx.typeImport(s,["UnwindTerminateReason"]);
  need(reason.startsWith("enum:")||reason===mir+"::syntax::UnwindTerminateReason","unresolved termination reason");
  const blocks:Part={rs:[],ts:[]},statements:Part={rs:[],ts:[]};
  function part(group:Part,owner:string,name:string,syntax:string,ts:string){
    const target=binding(s,owner);
    let rs:string[];
    if(group===statements&&target.owner!==statement){
      need(sameBinding(statement.find([owner]),target),"mismatched statement extension");
      const rows=statement.source().implementations.filter(d=>shape(d.row.slice(d.start,d.row.indexOf("{")),
        "impl<'@t> @owner<'@t>",{owner}));
      const choices=rows.flatMap(d=>[...members(d.row,d.row.indexOf("{"))]).filter(d=>
        d.vis==="pub"&&d.row[d.start]==="fn"&&d.row[d.start+1]===name);
      need(choices.length===1,"missing statement extension");
      rs=choices[0].row.slice(choices[0].start);
    }else rs=api(target,name);
    requireShape(rs,syntax,{});
    group.rs.push("pub "+rs.join(" "));group.ts.push(ts);
    return ts;
  }
  const asDebuginfo=part(statements,"StatementKind","as_debuginfo",
    `fn as_debuginfo(&self) -> Option<StmtDebugInfo<'tcx>> {
    match self {
        StatementKind::Assign((place, Rvalue::Ref(_, _, ref_place)))
            if let Some(local) = place.as_local() =>
        { Some(StmtDebugInfo::AssignRef(local, *ref_place)) }
        _ => None,
    }
}`,
`    as_debuginfo<$tcx>(self: StatementKind<$tcx>): Option<StmtDebugInfo<$tcx>> {
        if (self.kind==="Assign") {
            let {lhs:place, rvalue:rv} = self.Assign;
            if (rv.kind === "Ref") {
                let [, , ref_place] = rv.Ref;
                let local = as_local(place);
                if (local !== None) return Some(StmtDebugInfo.AssignRef(local, ref_place));
            }
        }
        return None;
    },`);
  const newStatement=part(statements,"Statement","new",
    `fn new(source_info:SourceInfo,kind:StatementKind<'tcx>)->Self{Statement{source_info,kind,debuginfos:StmtDebugInfos::default()}}`,
`    static new<$tcx>(source_info: SourceInfo, kind: StatementKind<$tcx>) {
        return new Statement(source_info, kind, StmtDebugInfos.default());
    }`);
  const makeNop=part(statements,"Statement","make_nop",
    `fn make_nop(&mut self,drop_debuginfo:bool){if self.kind==StatementKind::Nop{return;}
      let replaced_stmt = std::mem::replace(&mut self.kind,StatementKind::Nop);
      if !drop_debuginfo {let Some(debuginfo)=replaced_stmt.as_debuginfo()else{bug!("debuginfo is not yet supported.")};self.debuginfos.push(debuginfo);}}`,
`    make_nop(drop_debuginfo: bool) {
        const self = this;
        if (self.kind.kind === StatementKind.Nop.kind) { return; }
        let replaced_stmt = std.mem.replace(()=>self.kind, v=>self.kind=v, StatementKind.Nop);
        if (!drop_debuginfo) {
            let debuginfo = StatementKind.as_debuginfo(replaced_stmt) ?? bug("debuginfo is not yet supported.");
            self.debuginfos.push(debuginfo);
        }
    }`);
  const newLocal=part(blocks,"LocalDecl","new",
    `fn new(ty:Ty<'tcx>,span:Span)->Self{Self::with_source_info(ty,SourceInfo::outermost(span))}`,
`    static new<$tcx>(ty:Ty<$tcx>, span: Span) {
        return LocalDecl.with_source_info(ty, SourceInfo.outermost(span));
    }`);
  const withSourceInfo=part(blocks,"LocalDecl","with_source_info",
    `fn with_source_info(ty:Ty<'tcx>,source_info:SourceInfo)->Self {
      LocalDecl {mutability:Mutability::Mut,local_info:ClearCrossCrate::Set(Box::new(LocalInfo::Boring)),ty,user_ty:None,source_info,}}`,
`    static with_source_info<$tcx>(ty:Ty<$tcx>, source_info: SourceInfo) {
        return new LocalDecl(
            Mutability.Mut,
            ClearCrossCrate.Set<$tcx>(Box.new(LocalInfo.Boring)),
            ty, None, source_info,
        );
    }`);
  const {newBlock,newStatements,empty}=blockConstructors(s,blocks);
  checkSimilarity(info.id+"::constructors",blocks.rs.join("\n"),blocks.ts.join("\n"));
  checkSimilarity(statement.id+"::edits",statements.rs.join("\n"),statements.ts.join("\n"));
  ctx.provide(s,"inputs",`import { Index as Key, Box, None, Option, Some, std, bug } from "@rc2ts/compat";
import { type bool, type usize } from "@rc2ts/compat";
import { type Ty, type Span, SourceInfo, LocalInfo, compare, type Place, type Rvalue,
    type Location, type StatementKind as Kind, type LocalDecl as Decl, type Statement as Stmt, type StmtDebugInfo,
    type TerminatorKind as TerminatorInput, type BasicBlock as Block, type Local as Index
} from "${data}";
import { UnwindTerminateReason } from "${reason}";
export { type Ty, type Span, SourceInfo, LocalInfo, compare, type Place, type Rvalue, type Location, UnwindTerminateReason };

export type ThinVec<T> = T[];
export type Local = Index;
export type BasicBlock = Block;
export const BasicBlock = new Key<Block>(${index("BasicBlock")});
export const Local = new Key<Local>(${index("Local")});
export type Cell<T> = { value: T };
export type TerminatorKind<$tcx> =
    Exclude<TerminatorInput<$tcx>, {tag:"UnwindTerminate"}> |
    { tag:"UnwindTerminate"; data:UnwindTerminateReason };
export const TerminatorKind = {
    Return: { tag:"Return",data:undefined,target:undefined,loop_hint_attrs:undefined,${branchSlots} } as const,
    Goto(target:Block, loop_hint_attrs: Extract<TerminatorInput<unknown>,{tag:"Goto"}>["loop_hint_attrs"]) { return { tag:"Goto" as const, data:undefined, target, loop_hint_attrs,${branchSlots} }; },
    UnwindResume: { tag:"UnwindResume",data:undefined,target:undefined,loop_hint_attrs:undefined,${branchSlots} } as const,
    Unreachable: { tag:"Unreachable",data:undefined,target:undefined,loop_hint_attrs:undefined,${branchSlots} } as const,
    UnwindTerminate(data:UnwindTerminateReason) { return { tag:"UnwindTerminate" as const, data,target:undefined,loop_hint_attrs:undefined,${branchSlots} }; },
};
export type StatementKind<$tcx> = Kind<$tcx>;
const StmtDebugInfo = {
    AssignRef<$tcx>(local:Local, ref_place: Place<$tcx>): StmtDebugInfo<$tcx> {
        return { kind:"AssignRef", AssignRef:[local, ref_place] };
    },
};
const StmtDebugInfos = { default<$tcx>(): StmtDebugInfo<$tcx>[] {return [];} };
function as_local<$tcx>(place:Place<$tcx>) { return place.projection.length ? None : Some(place.local); }
export class Assignment<A,B>{constructor(public lhs:A,public rvalue:B){}}
export const StatementKind = {
${asDebuginfo}
    Nop: {kind:"Nop",Intrinsic:undefined,Assign:undefined,StorageLive:undefined,StorageDead:undefined} as const,
    Assign<$tcx>(Assign: Assignment<Place<$tcx>, Rvalue<$tcx>>): Kind<$tcx> { const k={kind:"Assign" as const,Intrinsic:undefined,Assign,StorageLive:undefined,StorageDead:undefined};return k; }
};
export class Statement<$tcx> implements Stmt<$tcx> {
    constructor(public source_info: SourceInfo, public kind: StatementKind<$tcx>, public debuginfos: StmtDebugInfo<$tcx>[]) {}
${newStatement}
${makeNop}
}
const Mutability={ Mut:{tag:"Mut"} as const };
class ClearCrossCrate<$tcx> {
    static Set<$tcx>(value:LocalInfo<$tcx>){return new ClearCrossCrate(value);}
    constructor(public value: LocalInfo<$tcx>) {}
    as_mut(){return this;}
    unwrap_crate_local(){return this;}
}
export class LocalDecl<$tcx> implements Decl<$tcx> {
    constructor(public mutability: typeof Mutability.Mut, public local_info:ClearCrossCrate<$tcx>,
        public ty:Ty<$tcx>, public user_ty:null, public source_info:SourceInfo) {}
${newLocal}
${withSourceInfo}
    is_deref_temp() { return this.local_info.value.tag === "DerefTemp"; }
}
export interface Terminator<$tcx> {
    source_info: SourceInfo;
    kind: TerminatorKind<$tcx>;
}
export class BasicBlockData<$tcx> {
    constructor(public statements: ThinVec<Statement<$tcx>>, public after_last_stmt_debuginfos: Stmt<$tcx>["debuginfos"], public terminator: Terminator<$tcx>,public is_cleanup: bool) {}
${newBlock}
${newStatements}
${empty}
}
export interface Body<$tcx> {
    span: Span;
    local_decls: Decl<$tcx>[];
    basic_blocks: {
        len(): usize;
        iter_enumerated(): Iterable<{bb:BasicBlock,block:BasicBlockData<$tcx>}>;
        at(bb: BasicBlock): BasicBlockData<$tcx>;
        as_mut(): BasicBlockData<$tcx>[];
        as_mut_preserves_cfg(): BasicBlockData<$tcx>[];
    };
    clone_kind(kind: TerminatorKind<$tcx>): TerminatorKind<$tcx>;
}

export function bound(n:usize,len:usize) {
    const i=n>>>0;
    if(i!==n||i>=len)throw RangeError("index out of bounds");
    return i;
}
`);
  return ctx.relative(s,"inputs");
}

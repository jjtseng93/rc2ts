// Read-only MIR for recovering a self-call, including the temporary
// introduced by a reborrow. Body methods and their borrowed data share
// the same projection because they address the same indexed slots.
import {inside,read} from "./choice-head";
import {moduleSpec} from "./collection-graph";
import {readVisitor} from "./item-collector-inputs";
import {verifyEvent} from "./linked-schema";
import {signature} from "./lint-handler";
import {find,same} from "./query-contract";
import type {RecordIndex,RecordScope} from "./record-index";
import {decl} from "./receiver-types";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";
import {mutableRecords,render} from "./walk-render";

const info=`pub fn source_info(&self, location:Location)->&SourceInfo {
    let block=&self[location.block];
    let stmts=&block.statements;
    let idx=location.statement_index;
    if idx<stmts.len(){ &stmts[idx].source_info }
    else {assert_eq!(idx,stmts.len());&block.terminator.source_info}
}`;
const last=`pub fn terminator_loc(&self, bb:BasicBlock)->Location {
    Location {block:bb,statement_index:self[bb].statements.len()}
}`;
const storage=`export class ReadBody<T> implements Body<T>{
    constructor(readonly basic_blocks:BasicBlocks<T>,readonly source_scopes:Body<T>["source_scopes"],
        readonly local_decls:Body<T>["local_decls"],readonly user_type_annotations:CanonicalUserTypeAnnotations<T>,
        readonly var_debug_info:Vec<VarDebugInfo<T>>,readonly span:Span,readonly coroutine:Option<CoroutineInfo<T>>,
        readonly required_consts:Option<Vec<ConstOperand<T>>>){}
    source_info(location:Location):SourceInfo{
        let self=this;
        let block=self.basic_blocks[Number(location.block)];
        let stmts=block.statements;
        let idx=location.statement_index;
        if(idx<stmts.length){
            return stmts[idx].source_info
        }else{
            assert_eq(idx,stmts.length);
            return block.terminator.source_info
        }
    }
    terminator_loc(bb:BasicBlock):Location{
        let self=this;
        return {block:bb,statement_index:self.basic_blocks[Number(bb)].statements.length}
    }
}`;

function selfCall(mir:RecordScope,name:string){
  const d=decl(find(mir,name));
  need(d.vis==="pub","expected public receiver lookup");
  const c=read(d.row.slice(d.start),`fn @lookup<'tcx>(tcx:TyCtxt<'tcx>,body:&Body<'tcx>,local:Local,
      block:BasicBlock,)->Option<(DefId,GenericArgs<'tcx>)>{
    debug!@@trace;
    if let Terminator{kind:TerminatorKind::Call{func,args,..},..}=&body[block].terminator
      &&let Operand::Constant(ConstOperand{const_,..})=func
      &&let ty::FnDef(def_id,fn_args)=const_.ty().kind()
      &&let Some(item)=tcx.opt_associated_item(def_id)
      &&item.is_method()
      &&let [Spanned{node:Operand::Move(self_place)|Operand::Copy(self_place),..},..]=**args
    {
      let fn_args=fn_args.no_bound_vars().unwrap();
      if self_place.as_local()==Some(local){return Some((def_id,fn_args));}
      for stmt in &body[block].statements{
        if let StatementKind::Assign((place,rvalue))=&stmt.kind
          &&let Some(reborrow_local)=place.as_local()
          &&self_place.as_local()==Some(reborrow_local)
          &&let Rvalue::Ref(_,_,deref_place)=rvalue
          &&let PlaceRef{local:deref_local,projection:[ProjectionElem::Deref]}=deref_place.as_ref()
          &&deref_local==local
        {return Some((def_id,fn_args));}
      }
    }
    None
  }`);
  const args=inside(c.trace,"(");
  verifyEvent(mir,"debug",args);
  const trace=read(args,"@@pattern,local,body[block].terminator");
  need(trace.pattern[0].startsWith('"')&&name===c.lookup[0],"self-call trace");
  return {source:d.row.join(" "),code:`export function ${name}<tcx>(
    tcx:TyCtxt<tcx>,body:ReadBody<tcx>,local:Local,block:BasicBlock,
):Option<[DefId,GenericArgs<tcx>]>{
    debug(${trace.pattern[0]})?.([local,body.basic_blocks[Number(block)].terminator]);
    let kind=body.basic_blocks[Number(block)].terminator.kind;
    if(kind.tag==="Call" && "func" in kind){
        let {func,args}=kind;
        if(func.tag==="Constant"){
            let {const_}=func.payload;
            let k=const_.ty().kind();
            if(k.tag==="FnDef"){
                let {def_id}=k;
                let item=tcx.opt_associated_item(def_id);
                if(item && item.is_method() && args.length){
                    let {node}=args[0];
                    if(node.tag==="Move" || node.tag==="Copy"){
                        let self_place=node.payload;
                        let fn_args=unwrapOption(k.fn_args.no_bound_vars());
                        if(self_place.as_local()===Some(local)){
                            return Some([def_id,fn_args])
                        }
                        for(let stmt of body.basic_blocks[Number(block)].statements){
                            if(stmt.kind.kind==="Assign" && "Assign" in stmt.kind){
                                let {lhs:place,rvalue}=stmt.kind.Assign;
                                let reborrow_local=place.as_local();
                                if(reborrow_local!==None && self_place.as_local()===Some(reborrow_local) && rvalue.kind==="Ref" && "Ref" in rvalue){
                                    let {2:deref_place}=rvalue.Ref;
                                    let {local:deref_local,projection}=deref_place.as_ref();
                                    if(projection.length===1 && projection[0].kind==="Deref" && deref_local===local){
                                        return Some([def_id,fn_args])
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
    return None
}`};
}

export function receiverWalk(ctx:RecordIndex,api:string,lookup:string){
  const s=ctx.scope,c=readVisitor(ctx,["visit_statement","visit_rvalue"]),mir=c.w.root;
  const {visit,spec}=render(c),trait=find(s,"Visitor");
  same(s,lookup,find(mir,lookup));
  for(const key of ["Body","Local","Location","Rvalue","Place","PlaceElem","BorrowKind","Statement","StatementKind","LocalInfo"])
    same(s,key,find(mir,key));
  const f=selfCall(mir,lookup);
  signature(mir,info);
  signature(mir,last);
  signature(mir,"pub local_data:ClearCrossCrate<SourceScopeLocalData>,");
  signature(mir,"pub struct SourceScopeLocalData{pub lint_root:HirId,}");
  signature(mir,"ConstRef{def_id:DefId},");
  signature(mir,"pub fn local_info(&self)->&LocalInfo<'tcx>");
  signature(mir.child("statement"),"pub fn as_local(&self)->Option<Local>");
  signature(mir.child("statement"),"pub fn as_ref(&self)->PlaceRef<'tcx>");
  signature(mir.child("consts"),"pub fn ty(&self)->Ty<'tcx>");
  const d=mutableRecords(c,{
    bases:new Map(),wrappers:new Map(),
    fields:new Map([
      ["SourceScopeData",["local_data: ScopeData,"]],
      ["LocalDecl",["local_info(): LocalInfo,"]],
      ["Place",["as_local(): Option<Local>,","as_ref(): PlaceRef<$tcx>,"]]
    ]),
    suffix:new Map([["Const"," & {ty():ConstTy<$tcx>}"]]),
    imports(i){
      for(const name of ["Some","None","unwrapOption","assert_eq"])i.compat(name);
      for(const name of ["LocalInfo","ScopeData","ConstTy","TyCtxt"])i.add(name,api);
      i.add("debug","@rc2ts/host");
    },
    source:[info,last,f.source],code:[storage,f.code]
  });
  const fields=moduleSpec(mir)+"/receiver",walker=moduleSpec(trait.owner)+"/receiver";
  checkSimilarity(mir.id+"::receiver",d.source,d.ts);
  ctx.provide(mir,"receiver",d.ts,fields);
  const code='import {assert_enum} from "@rc2ts/idx";\n'+visit.ts.replace(spec,fields)
    .replace(/if \(!([a-z_]+) \|\| typeof \1 !== "object"\) throw TypeError\("invalid enum"\);/g,"assert_enum($1);");
  checkSimilarity(trait.owner.id+"::receiver",visit.source,code);
  ctx.provide(trait.owner,"receiver",code,walker);
  return {fields,walker};
}

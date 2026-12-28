// Borrow the actual query receiver and infer context. Keep each Result
// branch, the release assertion, and the cfg-dependent debug assertions.
import {implementationItems} from "./associated-impl-syntax";
import {definition,distinct} from "./expansion-bridge";
import {binding} from "./flow-bindings";
import {sameBinding} from "./input-shapes";
import type {Row} from "./item-syntax";
import {signature,variantTags} from "./lint-handler";
import {verifyEvent} from "./linked-schema";
import {MethodSyntax} from "./method-syntax";
import {obligationCause} from "./obligation-cause";
import {decl} from "./receiver-types";
import {stringToken} from "./record-code";
import {typeName,variants} from "./record-fields";
import type {RecordIndex,RecordScope} from "./record-index";
import {requireShape,type Capture} from "./record-repetitions";
import {need} from "./traversal-model";
import {substitute} from "./visitor-walker";

const quote=(s:string)=>JSON.stringify(s);

function verify(s:RecordScope,a:Capture){
  const ext=definition(s,"TyCtxtInferExt","trait","rustc_infer::infer");
  const query=definition(s,"Providers","struct","rustc_middle::queries");
  const tcx=definition(s,"TyCtxt","struct","rustc_middle::ty::context");
  const alias=definition(s,"PseudoCanonicalInput","struct","rustc_middle::ty");
  const empty=definition(s,"NoSolution","struct","rustc_type_ir::solve");
  const norm=definition(s,"Normalized","struct","rustc_infer::traits::project");
  const visit=definition(s,"TypeVisitableExt","trait","rustc_type_ir::visit");
  definition(s,"TypeFoldable","trait","rustc_type_ir::fold");
  const normalize=definition(s,"QueryNormalizeExt","trait","rustc_trait_selection::traits::query::normalize");
  const params=definition(s,"ty::GenericArg","struct","rustc_middle::ty::generic_args");
  need(decl(binding(params,"GenericArg","struct")).attrs.some(r=>r[0]==="derive"&&r.includes("Copy")&&r.includes("PartialEq")),
    "generic argument identity");
  signature(params,"pub struct GenericArg<'tcx>{ptr:NonNull<()>,marker:PhantomData<(Ty<'tcx>,ty::Region<'tcx>,ty::Const<'tcx>)>,}");
  signature(empty,"pub struct NoSolution;");
  signature(query,"query "+a.query+"(goal:PseudoCanonicalInput<'tcx,GenericArg<'tcx>>)->Result<GenericArg<'tcx>,NoSolution>");
  signature(ext,"fn infer_ctxt(self)->InferCtxtBuilder<'tcx>");
  signature(ext,"pub fn ignoring_regions(mut self)->Self");
  signature(ext,"pub fn build_with_typing_env(mut self,typing_env:TypingEnv<'tcx>,)->(InferCtxt<'tcx>,ty::ParamEnv<'tcx>)");
  signature(ext.child("at"),"pub fn at<'a>(&'a self,cause:&'a ObligationCause<'tcx>,param_env:ty::ParamEnv<'tcx>,)->At<'a,'tcx>");
  signature(ext,"pub fn deeply_resolve_ignoring_regions<T>(&self,value:T)->T");
  signature(ext,"pub fn next_trait_solver(&self)->bool");
  signature(alias,"pub struct PseudoCanonicalInput<'tcx,T>{pub typing_env:TypingEnv<'tcx>,pub value:T,}");
  signature(norm,"pub struct Normalized<'tcx,T>{pub value:T,pub obligations:PredicateObligations<'tcx>,}");
  signature(normalize,"fn query_normalize<T>(self,value:T)->Result<Normalized<'tcx,T>,NoSolution>");
  signature(visit,"fn has_infer(&self)->bool");
  signature(tcx.parent?.()?.child("erase_regions"),"pub fn erase_and_anonymize_regions<T>(self,value:T)->T");
  const pred=definition(s,"ty::Predicate","struct","rustc_middle::ty::predicate");
  const ir=definition(pred,"ir::PredicateKind","enum","rustc_type_ir::predicate_kind");
  for(const n of ["PredicateKind","ClauseKind"]){
    definition(s,"ty::"+n,"type",pred.id);
    definition(pred,"ir::"+n,"enum",ir.id);
    signature(pred,"pub type "+n+"<'tcx>=ir::"+n+"<TyCtxt<'tcx>>;");
  }
  signature(ir,"Clause(ClauseKind<I>),");
  signature(pred,"pub fn kind(self)->ty::Binder<'tcx,PredicateKind<'tcx>>");
  const binder=definition(s,"ty::Binder","type","rustc_middle::ty::sty");
  signature(binder.find(["ir","Binder"])?.owner,"pub fn skip_binder(self)->T{self.value}");
  return {ir,cause:definition(s,"ObligationCause","struct","rustc_middle::traits")};
}

// Flatten only the tag. The borrowed value, including its payload, is
// untouched. Allocate nested tags after the last outer discriminant.
function predicateMatch(ir:RecordScope,row:Row,a:Capture){
  const cases=(n:string)=>{
    const d=decl(binding(ir,n,"enum"));
    return variants(d.row.slice(d.row.indexOf("{")+1,-1));
  };
  const roots=cases("PredicateKind"),inner=cases("ClauseKind"),tags=[...roots.keys()];
  need(roots.delete("Clause"),"nested predicate");
  const lines:Row=[];
  const c=new MethodSyntax(row);
  const open=row.indexOf("{");
  requireShape(row.slice(0,open),"fn @test(@p:ty::Predicate<'_>)->bool",a);
  c.need("fn",a.test,"(",a.p,":","ty","::","Predicate","<","'","_",">",")","->","bool","{",
    "match",a.p,".","kind","(",")",".","skip_binder","(",")");
  const arms=new MethodSyntax(c.group("{"));c.need("}");c.done();
  while(arms.peek()!==undefined){
    do{
      arms.need("ty","::","PredicateKind","::");
      const clause=arms.accept("Clause","(");
      if(clause)arms.need("ty","::","ClauseKind","::");
      const name=typeName(arms.take()),table=clause?inner:roots,variant=table.get(name);
      need(variant&&table.delete(name)&&!variant.fields,"exhaustive predicate variant "+name);
      if(variant.tuple){
        arms.need("(");
        if(!arms.accept("..")){arms.need("_");need(variant.tuple.length===1,"single payload");}
        arms.need(")");
      }
      if(clause)arms.need(")");
      lines.push("        case ty.PredicateKind."+(clause?"Clause(ty.ClauseKind."+name+")":name)+":");
    }while(arms.accept("|"));
    arms.need("=>");
    const value=arms.take();
    if(value==="unreachable")arms.need("!","(",")");
    else need(value==="true"||value==="false","predicate result");
    arms.need(",");
    lines[lines.length-1]+=" return "+value+(value==="unreachable"?"()":"")+";";
  }
  need(!inner.size&&!roots.size,"missing predicate arm");
  const table=tags.map((t,i)=>t==="Clause"?"    Clause(tag: ClauseKind) { return "+tags.length+" + tag; },":"    "+t+": "+i+",");
  return {body:lines.join("\n"),tags:variantTags(ir,"ClauseKind")+"\nexport const PredicateKind = {\n"+table.join("\n")+"\n} as const;"};
}

function contracts(a:Capture,spec:string,tags:string){
  return `import { ObligationCause } from ${quote(spec)};
import type { Result } from "@rc2ts/compat";
export { Ok, Err, type Result, assert_eq, None, debug_assert, unreachable } from "@rc2ts/compat";
export { debug } from "@rc2ts/host";
export { ObligationCause };
export const NoSolution = null;
export type NoSolution = typeof NoSolution;
export interface TypeVisitableExt { has_infer():boolean }
export interface TypeFoldable extends TypeVisitableExt { debug():string }
export interface GenericArg extends TypeFoldable {}
export interface Predicate {
    kind():{skip_binder():{tag:number;node:unknown}};
}
export interface Normalized<T> { value:T; obligations:readonly {predicate:Predicate}[] }
export interface PseudoCanonicalInput<I,T> { typing_env:unknown; value:T }
export interface QueryNormalizeExt {
    query_normalize<T extends TypeFoldable>(value:T): Result<Normalized<T>,NoSolution>;
}
interface InferCtxt<I> {
    tcx:TyCtxt<I>;
    at(cause:ObligationCause<I>,param_env:unknown):QueryNormalizeExt;
    deeply_resolve_ignoring_regions<T extends TypeFoldable>(value:T):T;
    next_trait_solver():boolean;
}
export interface TyCtxtInferExt<I> {
    infer_ctxt():{ignoring_regions():{build_with_typing_env(env:unknown):[InferCtxt<I>,unknown]}};
}
export interface TyCtxt<I> extends TyCtxtInferExt<I> {
    erase_and_anonymize_regions<T extends TypeFoldable>(value:T):T;
}
export interface Providers {
    ${a.query}<I>(tcx:TyCtxt<I>,goal:PseudoCanonicalInput<I,GenericArg>):Result<GenericArg,NoSolution>;
}
${tags}
`;
}

export function normalizationProvider(tokens:Row,get:(()=>RecordIndex)|undefined,debug:boolean){
  if(!get||!["Providers","query_normalize","next_trait_solver","PredicateKind","ClauseKind"].every(t=>tokens.includes(t)))return;
  const plan=implementationItems(tokens,["fn"],false);
  need(plan?.items.length===3,"provider and predicate helper");
  const ctx=get(),s=ctx.scope,{items,notes}=plan;
  const expected=["TyCtxtInferExt","Providers","NoSolution","ty","PseudoCanonicalInput","TyCtxt","TypeFoldable",
    "TypeVisitableExt","QueryNormalizeExt","Normalized","ObligationCause","debug"];
  const names=plan.groups.flat().map(u=>{
    const target=s.find([u.local]);
    need(!u.glob&&u.path.at(-1)===u.local&&target&&sameBinding(s.find(u.path),target),"named query input "+u.local);
    return u.local;
  });
  need([...names].sort().join()===expected.sort().join(),"provider imports");
  const a:Capture={},[provider,helper,pred]=items;
  const p=provider.d.row,at=p.indexOf("debug");
  need(at>=0,"query trace");
  const msg=stringToken(p[at+3]);
  need(msg&&/^[^{}]*\{:#\?\}[^{}]*$/.test(msg),"query trace format");
  requireShape(p,`pub(crate) fn @provide(@providers:&mut Providers){
    *@providers=Providers{@query:|@tcx,@goal|{
      debug!(${p[at+3]},@goal);
      @helper(@tcx,@goal)
    },..*@providers};
  }`,a);
  verifyEvent(s,"debug",p.slice(at+3,at+6));
  const {ir,cause}=verify(s,a);
  const {body,tags}=predicateMatch(ir,pred.d.row,a);
  requireShape(helper.d.row,`fn @helper<'@lt,@T:TypeFoldable<TyCtxt<'@lt>>+PartialEq+Copy>(
    @tcx:TyCtxt<'@lt>,@goal:PseudoCanonicalInput<'@lt,@T>,)->Result<@T,NoSolution>{
    let PseudoCanonicalInput{typing_env,value}=@goal;
    let (@infcx,@env)=@tcx.infer_ctxt().ignoring_regions().build_with_typing_env(typing_env);
    let @cause=ObligationCause::dummy();
    match @infcx.at(&@cause,@env).query_normalize(value){
      Ok(Normalized{value:@normalized,obligations:@obligations})=>{
        assert_eq!(@obligations.iter().find(|@ob|@test(@ob.predicate)),None,);
        let @resolved=@infcx.deeply_resolve_ignoring_regions(@normalized);
        debug_assert_eq!(@normalized,@resolved);
        let erased=@infcx.tcx.erase_and_anonymize_regions(@resolved);
        if @infcx.next_trait_solver(){debug_assert!(!erased.has_infer(),"{erased:?}");}
        else{if erased.has_infer(){return Err(NoSolution);}}
        Ok(erased)
      }
      Err(NoSolution)=>Err(NoSolution),
    }
  }`,a);
  distinct([...names,a.provide,a.providers,a.helper,a.tcx,a.goal,a.test,a.T,a.infcx,a.env,a.cause,a.normalized,a.obligations,a.resolved,
    "typing_env","value","erased","result","Ok","Err","assert_eq","None","debug_assert","unreachable","Result"]);
  need(a.ob!==a.test&&a.p!=="ty"&&a.p!=="unreachable","predicate parameter");
  const projected=obligationCause(ctx,cause);
  ctx.provide(s,"inputs",contracts(a,projected.spec,tags));
  const spec=ctx.relative(s,"inputs");
  const imports=names.filter(n=>n!=="ty");
  imports.push("Result","Ok","Err","assert_eq","None","debug_assert","unreachable");
  const start=notes(provider.at+1);
  const before=notes(helper.at+1);
  const note=(key:string,indent:string)=>notes(helper.at+helper.d.row.indexOf(key)+1).map(x=>indent+x+"\n").join("");
  const intro=note("assert_eq","        "),resolve=note("debug_assert_eq","        "),old=note("return","            ");
  const end=notes(pred.at+1);
  const code=substitute(`export function @provide(@providers: Providers) {
    @providers.@query = (@tcx, @goal) => {
        debug(%MSG%)?.(@goal);
        return @helper(@tcx, @goal)
    };
}
%BEFORE%
function @helper<$@lt, @T extends TypeFoldable>(
    @tcx: TyCtxt<$@lt>,
    @goal: PseudoCanonicalInput<$@lt, @T>,
): Result<@T, NoSolution> {
    let { typing_env, value } = @goal;
    let [@infcx, @env] = @tcx.infer_ctxt().ignoring_regions().build_with_typing_env(typing_env);
    let @cause = ObligationCause.dummy();
    let result = @infcx.at(@cause, @env).query_normalize(value);
    if (result.ok) {
        let { value: @normalized, obligations: @obligations } = result.value;
%INTRO%        assert_eq(
            @obligations.find(@ob => @test(@ob.predicate)) ?? None,
            None,
        );
        let @resolved = @infcx.deeply_resolve_ignoring_regions(@normalized);
%RESOLVE%${debug?"        debug_assert(@normalized === @resolved);\n":""}        let erased = @infcx.tcx.erase_and_anonymize_regions(@resolved);
        if (@infcx.next_trait_solver()) {${debug?"\n            if (erased.has_infer()) debug_assert(false, erased.debug());":""}
        } else {
%OLD%            if (erased.has_infer()) {
                return Err(NoSolution);
            }
        }
        return Ok(erased)
    }
    return Err(NoSolution)
}
%END%
function @test(@p: ty.Predicate): boolean {
    switch (@p.kind().skip_binder().tag) {
${body}
        default: return unreachable();
    }
}`,a).replace(/%(MSG|INTRO|RESOLVE|OLD|BEFORE|END)%/g,(_,k:string)=>({
    MSG:quote(msg),INTRO:intro,RESOLVE:resolve,OLD:old,BEFORE:before.join("\n"),END:end.join("\n")
  })[k]!);
  return [...start,"import { "+imports.join(", ")+" } from "+quote(spec)+";",
    "import * as ty from "+quote(spec)+";","",code,...notes(Infinity),""].join("\n");
}

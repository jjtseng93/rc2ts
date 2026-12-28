import {signature} from "./lint-handler";
import {definition} from "./expansion-bridge";
import {find,same,inputMethod} from "./query-contract";
import {verifyEvent} from "./linked-schema";
import {enumChoices} from "./walk-types";
import {sharedMir} from "./patch-env";
import type {RecordIndex} from "./record-index";
import type {Directives} from "./use";
import {need} from "./traversal-model";
import {thinVector} from "./attr-build-model";

export function dropInputs(ctx:RecordIndex,d:Directives,trace:string,detail:string,term:string,loc:string){
  const s=ctx.scope,patch=find(s,"MirPatch").owner;
  const names=new Set(["rustc_data_structures::thin_vec::thin_vec","rustc_middle::mir",
    "rustc_middle::ty::TyCtxt","tracing::debug","crate::PassPolicy","crate::util",
    patch.id.replace(/^[^:]+/,"crate")+"::MirPatch"]);
  for(const u of d.uses){
    const path=u.path.join("::");
    need(!u.vis&&!u.extern&&u.glob===(path==="rustc_middle::mir")&&names.delete(path)&&
      (u.glob||u.local===u.path.at(-1)),"drop pass use "+path);
  }
  const root=s.parent?.();
  need(root&&!names.size&&!d.modules.length&&s.prelude("unreachable")&&patch.parent?.()===root&&
    ctx.load(patch)?.includes("export class MirPatch<"),"missing MIR queue or pass imports");
  thinVector(s,1);
  verifyEvent(s,"debug",[trace,",","body",".","source",",","body",".","span"]);
  verifyEvent(s,"debug",[detail,",",term,",",loc]);
  const pass=find(s,"crate::MirPass").owner;
  same(root,"PassPolicy",find(s,"PassPolicy"));
  signature(pass,"fn run_pass(&self,tcx:TyCtxt<'tcx>,body:&mut Body<'tcx>);");
  signature(pass,"fn policy(&self,ctx:&PassCtx<'_>)->PassPolicy;");
  const mir=definition(s,"Body","struct","rustc_middle::mir");
  same(mir,"TyCtxt",find(s,"TyCtxt"));
  inputMethod(ctx,mir,"impl<'tcx> Body<'tcx>","fn typing_env(&self,tcx:TyCtxt<'tcx>)->TypingEnv<'tcx>");
  const alignment=find(s,"util::place_unalignment").owner;
  need(ctx.load(alignment)?.includes("export function place_unalignment<"),"missing translated alignment query");
  for(const key of ["Place","HasLocalDecls","TyCtxt"])same(alignment,key,find(mir,key));
  for(const key of ["Place","Location","BasicBlockData","Terminator","TerminatorKind","StatementKind","Statement","Rvalue","Operand","WithRetag"])
    same(s,key,find(mir,key));
  const stmt=mir.child("statement");
  signature(stmt,"fn from(local:Local)->Self{Place{local,projection:List::empty()}}");
  signature(stmt,"PlaceTy::from_ty(local_decls.local_decls()[local].ty).multi_projection_ty(tcx,projection)");
  signature(stmt,"self.projection.iter().enumerate().map(move |(i,proj)|");
  signature(find(s,"Terminator").owner,"pub fn goto(target:BasicBlock)->TerminatorKind<'tcx>{TerminatorKind::Goto{target,loop_hint_attrs:ThinVec::new()}}");
  const syntax=find(s,"StatementKind").owner;
  for(const variant of ["StorageLive(Local),","StorageDead(Local),","Use(Operand<'tcx>, WithRetag),","Move(Place<'tcx>),"])
    signature(syntax,variant);
  const yes=enumChoices(find(s,"WithRetag")).get("Yes");
  need(yes&&!yes.fields&&!yes.tuple,"WithRetag unit");
  const drop=enumChoices(find(s,"TerminatorKind")).get("Drop")?.fields;
  need(drop?.size===5&&drop.get("place")?.type.join("")==="Place<'tcx>"&&drop.get("target")?.type.join("")==="BasicBlock"&&
      drop.get("unwind")?.type.join("")==="UnwindAction"&&drop.get("replace")?.type.join("")==="bool"&&
      drop.get("drop")?.type.join("")==="Option<BasicBlock>","drop edge fields");
  const data=sharedMir(ctx),queue=ctx.relative(patch,"inputs");
  need(pass.parent?.()===root,"pass manager imports");
  const ty="./@"+pass.id.split("::").at(-1);
  const source=ctx.typeImport(s,["rustc_middle","mir","MirSource"],true);
  const layout=ctx.relative(alignment).replace(/([^/]+)$/,"@$1");
  ctx.provide(s,"api",`import type * as m from "${data}";
import type * as p from "${queue}";
import {TerminatorKind as Kind} from "${queue}";
import type {TyCtxt as Ctx} from "${ty}";
import type {MirSource} from "${source}";
import type * as layout from "${layout}";
import {DoubleEnded} from "@rc2ts/host";
export {type bool,unreachable} from "@rc2ts/compat";
export {Statement,BasicBlockData} from "${queue}";
export {WithRetag,Rvalue} from "${data}";
export type Location=m.Location;
export type TyCtxt<T>=Ctx<T>&layout.TyCtxt<T>;
export type Ty<T>=m.Ty<T>&layout.Ty<T>;
type Projection<T>=[layout.PlaceRef<T>,layout.PlaceElem];
export interface Projected<T> extends m.Place<T>{
    ty(decls:Body<T>,tcx:TyCtxt<T>):{ty:Ty<T>};
    iter_projections():()=>Projection<T>|null;
};
type Edge<T>=Extract<p.TerminatorKind<T>,{tag:"Drop"}>;
export type Drop<T>=Edge<T>&{place:Place<T>};
export type Terminator<T>={source_info:m.SourceInfo,kind:Exclude<p.TerminatorKind<T>,Edge<T>>|Drop<T>};
export interface Block<T> extends p.BasicBlockData<T>{
    terminator:Terminator<T>;
}
export interface Body<T> extends p.Body<T>{
    source:MirSource<T>;
    local_decls:(m.LocalDecl<T>&{ty:Ty<T>})[];
    typing_env(tcx:TyCtxt<T>):layout.ty.TypingEnv<T>;
    basic_blocks:Omit<p.Body<T>["basic_blocks"],"iter_enumerated">&{
        iter_enumerated():Iterable<{bb:p.BasicBlock,block:Block<T>}>;
    };
}
const empty:readonly never[]=[];
export class Place<T> implements m.Place<T>{
    private constructor(readonly local:m.Local,readonly projection:m.Place<T>["projection"],readonly projected:Projected<T>|null){}
    static from(local:m.Local){return {local,projection:empty};}
    static local<T>(local:m.Local){return new Place<T>(local,empty,null);}
    static input<T>(p:Projected<T>){return new Place<T>(p.local,p.projection,p);}
    ty(decls:Body<T>,tcx:TyCtxt<T>){
        return this.projected===null?{ty:decls.local_decls[this.local>>>0].ty}:this.projected.ty(decls,tcx);
    }
    iter_projections(){
        const inner=this.projected===null?null:this.projected.iter_projections();
        return new DoubleEnded<Projection<T>>({next_back(){return inner===null?null:inner();}});
    }
}
class Moved<P>{readonly tag="Move";constructor(readonly payload:P){}}
export const Operand={Move<T>(place:m.Place<T>):m.Operand<T>{return new Moved(place);}};
export const StatementKind={
    StorageDead(local:m.Local){return {kind:"StorageDead" as const,Intrinsic:undefined,Assign:undefined,StorageLive:undefined,StorageDead:local};},
    StorageLive(local:m.Local){return {kind:"StorageLive" as const,Intrinsic:undefined,Assign:undefined,StorageLive:local,StorageDead:undefined};}
};
export const TerminatorKind={
    goto(target:p.BasicBlock){return Kind.Goto(target,[]);},
    Drop<T>({place:input,target,unwind,replace,drop}:Omit<Drop<T>,"tag"|"place">&{place:Place<T>|ReturnType<typeof Place.from>}):Drop<T>{
        const place=input instanceof Place?input:Place.local<T>(input.local);
        const k={tag:"Drop" as const,data:undefined,target,loop_hint_attrs:undefined,discr:undefined,targets:undefined,cond:undefined,expected:undefined,msg:undefined,unwind,place,replace,drop,operands:undefined,func:undefined};return k;
    }
};
`);
  return {api:ctx.relative(s,"api"),patch:ctx.relative(patch),util:ctx.link(alignment)};
}

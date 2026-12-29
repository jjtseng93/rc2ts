// Reborrow exemption, region erasure and a deferred assignment before the
// current statement, using the shared visitor and mutable patch queue.
import {read} from "./choice-head";
import type {Row} from "./item-syntax";
import {typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import type {Directives} from "./use";
import {visitorSource} from "./visitor-source";
import {need} from "./traversal-model";
import {find,inputMethod,same} from "./query-contract";
import {definition} from "./expansion-bridge";
import {signature} from "./lint-handler";
import {enumChoices} from "./walk-types";
import {mutableViews} from "./patch-env";

export function queueVisitor(ctx:RecordIndex,d:Directives,extra:readonly string[]=[]){
  const s=ctx.scope,patch=find(s,"MirPatch").owner;
  const names=new Set([...extra,"rustc_middle::mir::visit::MutVisitor","rustc_middle::mir","rustc_middle::ty::TyCtxt","crate::PassPolicy",
    patch.id.replace(/^[^:]+/,"crate")+"::MirPatch"]);
  for(const u of d.uses){
    const path=u.path.join("::");
    need(!u.vis&&!u.extern&&u.glob===(path==="rustc_middle::mir")&&names.delete(path)&&
      (u.glob||u.local===u.path.at(-1)),"assignment pass use "+path);
  }
  const root=s.parent?.();
  need(root&&!names.size&&!d.modules.length&&patch.parent?.()===root&&ctx.load(patch)?.includes("export class MirPatch<"),"missing patch queue");
  const pass=find(s,"crate::MirPass").owner;
  same(root,"PassPolicy",find(s,"PassPolicy"));
  signature(pass,"fn run_pass(&self,tcx:TyCtxt<'tcx>,body:&mut Body<'tcx>);");
  signature(pass,"fn policy(&self,ctx:&PassCtx<'_>)->PassPolicy;");
  const mir=definition(s,"Body","struct","rustc_middle::mir");
  same(mir,"TyCtxt",find(s,"TyCtxt"));
  same(s,"visit::MutVisitor",find(s,"MutVisitor"));
  for(const kind of ["Operand","CastKind","StatementKind","Rvalue","Place","Location","LocalDecls"])same(s,kind,find(mir,kind));
  const op=mir.child("statement");
  need(op,"missing MIR statement methods");
  const {data,forInputs}=mutableViews(ctx);
  const index=find(mir,"IndexSlice").owner;
  signature(index,"pub fn iter_enumerated_mut(&mut self,)->impl DoubleEndedIterator<Item=(I,&mut T)>+ExactSizeIterator{let _=I::new(self.len());self.raw.iter_mut().enumerate().map(|(n,t)|(I::new(n),t))}");
  need(pass.parent?.()===root,"pass manager imports");
  const ty="./@"+pass.id.split("::").at(-1);
  signature(mir,"pub type LocalDecls<'tcx>=IndexSlice<Local,LocalDecl<'tcx>>;");
  return {s,mir,op,patch,data,ty,forInputs};
}

function inputs(ctx:RecordIndex,d:Directives){
  const {s,op,patch,data,ty}=queueVisitor(ctx,d);
  inputMethod(ctx,op,"impl<'tcx> Place<'tcx>","fn ty<D:?Sized>(&self,local_decls:&D,tcx:TyCtxt<'tcx>)->PlaceTy<'tcx> where D:HasLocalDecls<'tcx>,");
  inputMethod(ctx,op,"impl<'tcx> Rvalue<'tcx>","fn ty<D>(&self,local_decls:&D,tcx:TyCtxt<'tcx>)->Ty<'tcx> where D:?Sized+HasLocalDecls<'tcx>,");
  signature(op,"pub fn as_ref(&self)->PlaceRef<'tcx>{PlaceRef{local:self.local,projection:self.projection}}");
  signature(op,"fn from(local:Local)->Self{Place{local,projection:List::empty()}}");
  signature(op,"pub fn is_generic_reborrow(&self)->bool{matches!(self,Self::Reborrow(..))}");
  const syntax=find(s,"Rvalue").owner;
  const subtype=enumChoices(find(s,"CastKind")).get("Subtype");
  need(subtype&&!subtype.fields&&!subtype.tuple,"unit cast discriminant");
  signature(syntax,"Cast(CastKind,Operand<'tcx>,Ty<'tcx>),");
  signature(syntax,"Reborrow(Ty<'tcx>,Mutability,Place<'tcx>),");
  signature(syntax,"Move(Place<'tcx>),");
  signature(syntax,"Assign(Box<(Place<'tcx>, Rvalue<'tcx>)>),");
  need(syntax.source().items.get("Rvalue")?.attrs.some(a=>a[0]==="derive"&&a.includes("Clone")),"cloneable Rvalue");
  signature(find(s,"TyCtxt").owner.parent?.()?.child("erase_regions"),"pub fn erase_and_anonymize_regions<T>(self,value:T)->T");
  ctx.provide(s,"api",`import type * as m from "${data}";
import type * as p from "${ctx.relative(patch,"inputs")}";
import type {TyCtxt as Ctx} from "${ty}";
export {BasicBlock} from "${ctx.relative(patch,"inputs")}";
export type Location=m.Location;
export type TyCtxt<T>=Ctx<T>&{erase_and_anonymize_regions(ty:m.Ty<T>):m.Ty<T>};
export type LocalDecls<T>=readonly m.LocalDecl<T>[];
export type Place<T>=m.Place<T>&{
    ty(locals:LocalDecls<T>,tcx:Ctx<T>):{ty:m.Ty<T>};
    as_ref():m.PlaceRef<T>;
};
export type Rvalue<T>=m.Rvalue<T>&{
    is_generic_reborrow():boolean;
    ty(locals:LocalDecls<T>,tcx:Ctx<T>):m.Ty<T>;
    clone():m.Rvalue<T>;
};
export type Assign<T>={lhs:m.Place<T>,rvalue:m.Rvalue<T>};
type Slot<T>=Exclude<m.StatementKind<T>,{kind:"Assign"}>|{kind:"Assign";Assign:{lhs:Place<T>,rvalue:Rvalue<T>}};
export interface Block<T> extends p.BasicBlockData<T>{
    statements:(p.Statement<T>&{kind:Slot<T>})[];
}
export interface Body<T> extends p.Body<T>{
    basic_blocks:Omit<p.Body<T>["basic_blocks"],"as_mut_preserves_cfg">&{as_mut_preserves_cfg():Block<T>[]};
}
const empty:readonly never[]=[];
export const Place={from<T>(local:m.Local):m.Place<T>{return {local,projection:empty};}};
export const Operand={Move<T>(place:m.Place<T>):m.Operand<T>{return {tag:"Move",payload:place};}};
export const CastKind={Subtype:{tag:"Subtype"}} as const;
export const Rvalue={
    Cast<T>(kind:typeof CastKind.Subtype,op:m.Operand<T>,ty:m.Ty<T>):m.Rvalue<T>{
        return {kind:"Cast",Cast:[kind,op,ty]};
    }
};
`);
  return {api:ctx.relative(s,"api"),patch:ctx.relative(patch)};
}

function parse(row:Row){
  const a=read(row,`
pub(super) struct @Subtyper;
struct @SubTypeChecker<'@borrow, '@life> {
    tcx: TyCtxt<'@life>,
    @patcher: MirPatch<'@life>,
    @local_decls: &'@borrow LocalDecls<'@life>,
}
impl<'@borrow, '@life> MutVisitor<'@life> for @SubTypeChecker<'@borrow, '@life> {
    fn tcx(&self) -> TyCtxt<'@life> {
        self.tcx
    }
    fn visit_assign(
        &mut self,
        @place: &mut Place<'@life>,
        @rvalue: &mut Rvalue<'@life>,
        @location: Location,
    ) {
        if @rvalue.is_generic_reborrow() {
            return;
        }
        if self.@local_decls[@place.local].is_deref_temp() {
            return;
        }
        let mut @place_ty = @place.ty(self.@local_decls, self.tcx).ty;
        let mut @rval_ty = @rvalue.ty(self.@local_decls, self.tcx);
        @rval_ty = self.tcx.erase_and_anonymize_regions(@rval_ty);
        @place_ty = self.tcx.erase_and_anonymize_regions(@place_ty);
        if @place_ty != @rval_ty {
            let @temp = self
                .@patcher
                .new_temp(@rval_ty, self.@local_decls[@place.as_ref().local].source_info.span);
            let @new_place = Place::from(@temp);
            self.@patcher.add_assign(@location, @new_place, @rvalue.clone());
            *@rvalue = Rvalue::Cast(CastKind::Subtype, Operand::Move(@new_place), @place_ty);
        }
    }
}
impl<'@life> crate::MirPass<'@life> for @Subtyper {
    fn run_pass(&self, tcx: TyCtxt<'@life>, body: &mut Body<'@life>) {
        let @patch = MirPatch::new(body);
        let mut @checker = @SubTypeChecker { tcx, @patcher: @patch, @local_decls: &body.local_decls };
        for (@bb, @data) in body.basic_blocks.as_mut_preserves_cfg().iter_enumerated_mut() {
            @checker.visit_basic_block_data(@bb, @data);
        }
        @checker.@patcher.apply(body);
    }
    fn policy(&self, _ctx: &crate::PassCtx<'_>) -> PassPolicy {
        PassPolicy::Required
    }
}
`);
  const seen=new Set("tcx blocks assign body self _tcx constructor prototype run_pass visit_assign crate PassPolicy MirPatch BasicBlock Place TyCtxt Rvalue".split(" "));
  for(const [key,[v]] of Object.entries(a)){
    if(key==="life"||key==="borrow"){
      need(typeName(v)===v,"lifetime parameter");
      continue;
    }
    need(!seen.has(typeName(v)),"assignment binding "+v);
    seen.add(v);
  }
  return {a};
}

export function patchAssignments(tokens:Row,get:()=>RecordIndex){
  if(!["MutVisitor","MirPatch","visit_assign","erase_and_anonymize_regions","is_generic_reborrow"].every(t=>tokens.includes(t)))return;
  const {a,d,notes,emit}=visitorSource(tokens,parse);
  const {api,patch}=inputs(get(),d);
  return notes(0,"use")+emit`import { MutVisitor } from "rustc_middle/mir/visit";
import {TyCtxt, BasicBlock, Assign, Place, Rvalue, LocalDecls, Location, CastKind, Operand,Body} from "${api}";
import * as crate from ".";
import {PassPolicy} from ".";
import {MirPatch} from "${patch}";

class @SubTypeChecker<@life> extends MutVisitor<@life> {
    constructor(readonly _tcx:TyCtxt<@life>,readonly @patcher:MirPatch<@life>,readonly @local_decls:LocalDecls<@life>){super();}
    tcx(): TyCtxt<@life> {
        return this._tcx;
    }
    visit_assign(@place:Place<@life>, @rvalue:Rvalue<@life>,@location:Location,assign:Assign<@life>){
        const self=this;
        if(@rvalue.is_generic_reborrow())return;
${notes(8,"if","self")}        if(self.@local_decls[@place.local>>>0].is_deref_temp())return;
        let @place_ty = @place.ty(self.@local_decls,self._tcx).ty;
        let @rval_ty = @rvalue.ty(self.@local_decls,self._tcx);
${notes(8,"rval_ty","=","self")}        @rval_ty = self._tcx.erase_and_anonymize_regions(@rval_ty);
        @place_ty = self._tcx.erase_and_anonymize_regions(@place_ty);
        if(@place_ty!==@rval_ty){
            let @temp=self.@patcher.new_temp(@rval_ty,self.@local_decls[@place.as_ref().local>>>0].source_info.span);
            let @new_place=Place.from<@life>(@temp);
            self.@patcher.add_assign(@location,@new_place,@rvalue.clone());
            assign.rvalue=Rvalue.Cast(CastKind.Subtype,Operand.Move(@new_place),@place_ty);
        }
    }
}
${notes(0,"impl","<")}export class @Subtyper<@life> extends crate.MirPass<@life,Body<@life>> {
    readonly type_name = "@Subtyper";
    run_pass(tcx:TyCtxt<@life>,body:Body<@life>){
        let @patch=MirPatch.new(body);
        let @checker=new @SubTypeChecker(tcx,@patch,body.local_decls);
        let blocks=body.basic_blocks.as_mut_preserves_cfg();
        BasicBlock.new(blocks.length);
        let @bb=0;
        for(let @data of blocks){
            @checker.visit_basic_block_data(BasicBlock.new(@bb++),@data);
        }
        @checker.@patcher.apply(body);
    }
    policy(_ctx:crate.PassCtx<unknown>):PassPolicy{
${notes(8,"PassPolicy","::","Required")}        return PassPolicy.Required;
    }
}
`+notes(0);
}

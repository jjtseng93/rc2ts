import {dirname,relative,sep} from "node:path";
import {aliasRigidity} from "./alias-rigidity";
import {argumentBuilders} from "./argument-builder";
import {definition} from "./expansion-bridge";
import {instanceResolution} from "./instance-resolution";
import {signature} from "./lint-handler";
import {publishMutable} from "./mut-walk";
import {find,inputMethod,same} from "./query-contract";
import type {RecordIndex} from "./record-index";
import {project,queryEnvironment} from "./temp-projections";
import {need} from "./traversal-model";

// Preserve the receiver for shim queries. Other variants carry the
// DefId directly, including the index on a virtual call.
export function instanceMir(ctx:RecordIndex){
  const s=ctx.scope,item=find(s,"ty::Instance"),owner=item.owner;
  const ty=definition(s,"ty::TypingEnv","struct","rustc_middle::ty");
  const query=ty.parent?.()?.child("queries"),normalize=ty.child("normalize_erasing_regions");
  need(query&&normalize&&item.kind==="struct"&&owner.id==="rustc_middle::ty::instance","instance module");
  const sty=definition(s,"ty::EarlyBinder","type","rustc_middle::ty::sty");
  const binder=definition(sty,"ir::EarlyBinder","struct","rustc_type_ir::binder");
  const fold=definition(binder,"TypeFoldable","trait","rustc_type_ir::fold");
  const marker=definition(fold,"ty::Unnormalized","struct","rustc_type_ir::unnormalized");
  const generic=find(owner,"GenericArgs");
  definition(s,"TyCtxt","struct","rustc_middle::ty::context");
  definition(s,"ty::InstanceKind","enum",owner.id);
  same(owner,"TyCtxt",find(s,"TyCtxt"));
  same(owner,"EarlyBinder",find(s,"ty::EarlyBinder"));
  signature(sty,"pub type EarlyBinder<'tcx,T>=ir::EarlyBinder<TyCtxt<'tcx>,T>;");
  signature(binder,"pub fn instantiate_identity(self)->Unnormalized<I,T>{Unnormalized::new(self.value)}");
  signature(generic.owner,"pub fn is_empty(&self)->bool{self.as_slice().is_empty()}");
  const bound=")->T where T:TypeFoldable<TyCtxt<'tcx>>,{";
  signature(normalize,"pub fn instantiate_and_normalize_erasing_regions<T>(self,param_args:GenericArgs<'tcx>,typing_env:ty::TypingEnv<'tcx>,value:EarlyBinder<'tcx,T>,"+bound);
  signature(normalize,"pub fn normalize_erasing_regions<T>(self,typing_env:ty::TypingEnv<'tcx>,value:Unnormalized<'tcx,T>,"+bound);
  signature(query,"query def_kind(def_id:DefId)->DefKind{");
  inputMethod(ctx,owner,"impl<'tcx> ShimKind<'tcx>","fn def_id(self)->DefId");
  inputMethod(ctx,owner,"impl<'tcx> ShimKind<'tcx>","fn has_polymorphic_mir_body(&self)->bool");
  const cx=ctx.typeImport(s,["rustc_middle","ty","TyCtxt"],true);
  const env=queryEnvironment(ctx,ty),bind=aliasRigidity(ctx,sty);
  argumentBuilders({...ctx,scope:owner},query,generic,item,"identity_for_item","new_raw");
  const resolution=instanceResolution(ctx,owner);
  const inputs=ctx.relative(fold,"rigidInputs");
  const base=dirname(ctx.relative(owner,"bind"));
  const parent=(path:string)=>relative(base,path).split(sep).join("/");
  const fields=ctx.provide(owner,"bind",`import type {DefId as Id,GenericArgs as Args} from "./@instance";
export type InstanceKind<T>=import("./instance.mir").CallKind<T>;
import type {TyCtxt as Ctxt} from "${cx}";
import type {TypingEnv} from "./mod.queryEnv";
import type {Interner,TypeFoldable} from "${parent(inputs)}";
import {Unnormalized} from "${parent(ctx.relative(marker,"constructors"))}";
export {type bool,type Option} from "@rc2ts/compat";
export {assert_debug as assert} from "@rc2ts/collections";
export * as ty from "./mod.queryEnv";
export type DefId=Id;
export type GenericArgs<T>=Args<T>&{is_empty():boolean};
export type EarlyBinder<I,T>=Bound<I,T>&{readonly value:T&TypeFoldable<Interner,T>};
export class Bound<I,T>{
    constructor(readonly value:T){}
    instantiate_identity(){return Unnormalized.new<Interner,T>(this.value);}
}
export type TyCtxt<T>=Ctxt<T>&Interner&{
    instantiate_and_normalize_erasing_regions<V>(args:GenericArgs<T>,env:TypingEnv<T>,value:EarlyBinder<T,V>):V;
    normalize_erasing_regions<V>(env:TypingEnv<T>,value:Unnormalized<Interner,V>):V;
};
export class Data<T>{
    get def(){return this.fields.def;}
    get args(){return this.fields.args;}
    constructor(private readonly fields:{def:InstanceKind<T>,args:GenericArgs<T>}){}
}
type Shim={def_id():DefId;has_polymorphic_mir_body():boolean};
export class Kind<T>{
    constructor(tag:"Item"|"Intrinsic"|"LlvmIntrinsic",value:DefId);
    constructor(tag:"Virtual",value:DefId,index:number);
    constructor(tag:"Shim",value:Shim);
    constructor(readonly tag:"Item"|"Intrinsic"|"LlvmIntrinsic"|"Virtual"|"Shim",private value:DefId|Shim,readonly index?:number){}
    get id():DefId{if("def_id" in this.value)throw Error("expected definition");return this.value;}
    get shim():Shim{if(!("def_id" in this.value))throw Error("expected shim");return this.value;}
}

export const InstanceKind={Item:"Item",Virtual:"Virtual",Shim:"Shim",Intrinsic:"Intrinsic",LlvmIntrinsic:"LlvmIntrinsic"} as const;
`);
  const instance=project(ctx,owner,"mir",[
    `pub struct Instance<'tcx> {
    pub def: InstanceKind<'tcx>,
    pub args: GenericArgs<'tcx>,
}`,
    `pub enum InstanceKind<'tcx> {
    Item(DefId),
    Intrinsic(DefId),
    LlvmIntrinsic(DefId),
    Virtual(DefId, usize),
    Shim(ShimKind<'tcx>),
}`,
    ["impl<'tcx> InstanceKind<'tcx>",
      `pub fn def_id(self) -> DefId {
        match self {
            InstanceKind::Item(def_id)
            | InstanceKind::Virtual(def_id, _)
            | InstanceKind::Intrinsic(def_id)
            | InstanceKind::LlvmIntrinsic(def_id) => def_id,
            InstanceKind::Shim(shim) => shim.def_id(),
        }
    }`,
      `pub fn has_polymorphic_mir_body(&self) -> bool {
        match *self {
            InstanceKind::Item(_)
            | InstanceKind::Intrinsic(..)
            | InstanceKind::LlvmIntrinsic(..)
            | InstanceKind::Virtual(..) => true,
            InstanceKind::Shim(shim) => shim.has_polymorphic_mir_body(),
        }
    }`,
    ],
    ["impl<'tcx> Instance<'tcx>",
      `pub fn new_raw(def_id: DefId, args: GenericArgs<'tcx>) -> Instance<'tcx> {
        assert!(
            !args.has_escaping_bound_vars(),
            "args of instance {def_id:?} has escaping bound vars: {args:?}"
        );
        Instance { def: InstanceKind::Item(def_id), args }
    }`,
      `pub fn def_id(&self) -> DefId {
        self.def.def_id()
    }`,
      `fn args_for_mir_body(&self) -> Option<GenericArgs<'tcx>> {
        self.def.has_polymorphic_mir_body().then_some(self.args)
    }`,
      `pub fn instantiate_mir_and_normalize_erasing_regions<T>(
        &self,
        tcx: TyCtxt<'tcx>,
        typing_env: ty::TypingEnv<'tcx>,
        v: EarlyBinder<'tcx, T>,
    ) -> T
    where
        T: TypeFoldable<TyCtxt<'tcx>>,
    {
        if let Some(args) = self.args_for_mir_body() {
            tcx.instantiate_and_normalize_erasing_regions(args, typing_env, v)
        } else {
            tcx.normalize_erasing_regions(typing_env, v.instantiate_identity())
        }
    }`,
    ],
  ],`import {DefId,GenericArgs,TyCtxt,ty,EarlyBinder,Data,Kind,InstanceKind,Option,bool,assert} from "./instance.bind";
export interface Instance<tcx>{
    get def():InstanceKind<tcx>,
    get args():GenericArgs<tcx>,
}
export class CallKind<tcx> extends Kind<tcx>{
    public def_id(){
        let self=this;
        switch(self.tag){
            case InstanceKind.Item:
            case InstanceKind.Virtual:
            case InstanceKind.Intrinsic:
            case InstanceKind.LlvmIntrinsic:return self.id;
            case InstanceKind.Shim:return self.shim.def_id();
        }
    }
    public has_polymorphic_mir_body():bool{
        let self=this;
        switch(self.tag){
            case InstanceKind.Item:
            case InstanceKind.Intrinsic:
            case InstanceKind.LlvmIntrinsic:
            case InstanceKind.Virtual:return true;
            case InstanceKind.Shim:return self.shim.has_polymorphic_mir_body();
        }
    }
}
export class Instance<tcx> extends Data<tcx>{
    static new_raw<tcx>(def_id:DefId,args:GenericArgs<tcx>):Instance<tcx>{
        assert(!args.has_escaping_bound_vars(),"args of instance {def_id:?} has escaping bound vars: {args:?}",def_id,args);
        return new Instance({def:new CallKind(InstanceKind.Item,def_id),args});
    }
    public def_id():DefId{return this.def.def_id()}
    args_for_mir_body():Option<GenericArgs<tcx>>{
        return this.def.has_polymorphic_mir_body()?this.args:null;
    }
    public instantiate_mir_and_normalize_erasing_regions<T>(
        tcx:TyCtxt<tcx>,typing_env:ty.TypingEnv<tcx>,v:EarlyBinder<tcx,T>
    ):T{
        let self=this;let args=self.args_for_mir_body();
        if(args!==null){
            return tcx.instantiate_and_normalize_erasing_regions(args,typing_env,v)
        }else{
            return tcx.normalize_erasing_regions(typing_env,v.instantiate_identity())
        }
    }
}
`);
  return {fields,instance,inputs,env,bind,resolution,cx};
}

export function instanceBodies(ctx:RecordIndex){
  const s=ctx.scope,owner=find(s,"ty::Instance").owner,trait=find(s,"MutVisitor");
  const ty=definition(s,"ty::TypingEnv","struct","rustc_middle::ty");
  const {fields,instance,inputs,env,bind,resolution,cx}=instanceMir(ctx);
  definition(s,"DefKind","enum","rustc_hir::def");
  same(owner,"DefKind",find(s,"DefKind"));
  signature(ty,"pub fn instance_mir(self,instance:ty::InstanceKind<'tcx>)->&'tcx Body<'tcx>{");
  const mir=definition(s,"mir::Body","struct","rustc_middle::mir");
  const co=definition(s,"mir::Const","enum","rustc_middle::mir::consts");
  const err=definition(s,"mir::interpret::ErrorHandled","enum","rustc_middle::mir::interpret::error");
  definition(s,"MutVisitor","trait","rustc_middle::mir::visit");
  same(trait.owner,"ConstOperand",find(s,"mir::ConstOperand"));
  same(trait.owner,"Location",find(s,"mir::Location"));
  same(trait.owner,"TyCtxt",find(s,"TyCtxt"));
  signature(mir.child("basic_blocks"),"pub fn as_mut(&mut self)->&mut IndexVec<BasicBlock,BasicBlockData<'tcx>>{self.invalidate_cfg_cache();&mut self.basic_blocks}");
  signature(mir.child("statement"),"pub fn ty(&self)->Ty<'tcx>{self.const_.ty()}");
  signature(co,"pub fn eval(self,tcx:TyCtxt<'tcx>,typing_env:ty::TypingEnv<'tcx>,span:Span,)->Result<ConstValue,ErrorHandled>{");
  signature(co,"Val(ConstValue,Ty<'tcx>),");
  signature(err,"pub enum ErrorHandled{Reported(ReportedErrorInfo,Span),TooGeneric(Span),}");
  const {data,forInputs}=publishMutable({...ctx,scope:mir},trait,{entry:"visit_body",bodyType:"Body",index:"Local",location:"Location",
    life:"tcx",tcx:"tcx",receiver:"TyCtxt",onValue:"visit_const_operand",values:"ConstOperand",visitor:trait.name},cx);
  const value=ctx.typeImport(mir,["ConstValue"],true);
  const contract=`export enum ErrorHandled {Reported,TooGeneric}
export const interpret={ErrorHandled};
type Eval={ok:true;value:ConstValue}|{ok:false;error:{tag:ErrorHandled,span:m.Span}};
type Evaluated<T>=m.Const<T>&{eval(cx:TyCtxt<T>,env:TypingEnv<T>,span:m.Span):Eval;debug():string};
export interface ConstOperand<T>{
    span:m.Span;
    user_ty:m.ConstOperand<T>["user_ty"];
    get const_():Evaluated<T>;
    set const_(v:m.Const<T>);
    ty():m.Ty<T>;
}
import type {OwnedVec} from "@rc2ts/collections";
// Require methods on every operand surface, including nested rvalues,
// debug-info constants and the independently stored required constants.
type Inputs<V,T>=V extends m.ConstOperand<T>?ConstOperand<T>:V extends m.Ty<T>|number|string|boolean|bigint|symbol?V:
    V extends (...args:never[])=>unknown?V:V extends object?{[K in keyof V]:Inputs<V[K],T>}:V;
export type DebugInfo<T>=Inputs<m.VarDebugInfo<T>,T>;
export type Block<T>=m.BasicBlockData<T>&Inputs<m.BasicBlockData<T>,T>;
export interface Body<T> extends Frame<T>,TypeFoldable<Interner,Body<T>>{
    basic_blocks:m.BasicBlocks<T>&{as_mut():readonly Block<T>[]};
    var_debug_info:OwnedVec<DebugInfo<T>>;
    required_consts:OwnedVec<ConstOperand<T>>|null;
    clone():Body<T>;
}
export type TyCtxt<T>=Queries<T>&{
    def_kind(id:DefId):DefKind;
    instance_mir(kind:CallKind<T>):Body<T>;
};
`;
  return ctx.provide(s,"api",`import type * as m from "@/rustc_middle/mir/walk";
import type {Body as Frame} from "${data}";
import type {DefId,TyCtxt as Queries} from "${fields}";
import {Bound} from "${fields}";
import {Instance,CallKind} from "${instance}";
import {TypingEnv} from "${env}";
import {DefKind} from "${resolution.inputs}";
import type {Interner,TypeFoldable} from "${inputs}";
import {impl} from "${bind}";
import type {ConstValue} from "${value}";
import {unreachable as fail} from "@rc2ts/compat";
export {Location} from "@/rustc_middle/mir/walk";
export {Instance,CallKind,DefKind,TypingEnv};
export {InstanceKind} from "${fields}";
export {MutVisitor} from "${forInputs(contract)}";
${contract}export const Const={
    Val<T>(value:ConstValue,ty:m.Ty<T>):m.Const<T>{return {tag:"Val",data:[value,ty]};}
};
export const EarlyBinder={
    bind<T>(cx:TyCtxt<T>,body:Body<T>){
        return new Bound<T,Body<T>>(new impl<Interner,Body<T>>().bind(cx,body).value);
    }
};
export function unreachable(msg:string,constant:{debug():string}):never{
    return fail(msg.replace("{:?}",constant.debug()));
}
`);
}

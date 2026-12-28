// Translate an inherent binder extension, including typed callbacks for
// each bound kind. The caller supplies the interner, binder and collector.
import {print,read} from "./choice-head";
import {definition,distinct} from "./expansion-bridge";
import {sameBinding} from "./input-shapes";
import type {Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {verifyEvent} from "./linked-schema";
import {placeholders} from "./placeholders";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";
import {readDirective,type Directives} from "./use";

export function rankedInputs(ctx:RecordIndex){
  const s=ctx.scope,ir="rustc_type_ir",base="rustc_middle::ty",infer="rustc_infer::infer";
  const fold=definition(s,"FnMutDelegate","struct",ir+"::fold");
  definition(s,"TypeFoldable","trait",fold.id);
  signature(fold,`pub struct FnMutDelegate<'a,I:Interner>{
    pub regions:&'a mut(dyn FnMut(ty::BoundRegion<I>)->Region<I>+'a),
    pub types:&'a mut(dyn FnMut(ty::BoundTy<I>)->I::Ty+'a),
    pub consts:&'a mut(dyn FnMut(ty::BoundConst<I>)->Const<I>+'a),
  }`);
  const visit=definition(s,"TypeVisitableExt","trait",ir+"::visit");
  signature(visit,"fn has_escaping_bound_vars(&self)->bool");
  const ty=definition(s,"Ty","struct",base);
  signature(ty.child("fold"),`pub fn replace_bound_vars_uncached<T:TypeFoldable<TyCtxt<'tcx>>>(
    self,value:Binder<'tcx,T>,delegate:impl BoundVarReplacerDelegate<TyCtxt<'tcx>>,
  )->T`);
  const relate=definition(s,"RelateResult","type",base+"::relate");
  signature(relate,"pub type RelateResult<'tcx,T>=rustc_type_ir::relate::RelateResult<TyCtxt<'tcx>,T>;");
  const result=definition(relate,"rustc_type_ir::relate::RelateResult","type",ir+"::relate");
  signature(result,"pub type RelateResult<I,T>=Result<T,TypeError<I>>;");
  definition(s,"CombinedSnapshot","struct",infer+"::snapshot");
  const cx=definition(s,"InferCtxt","struct",infer);
  signature(cx,"pub tcx:TyCtxt<'tcx>,");
  signature(cx,"pub inner:RefCell<InferCtxtInner<'tcx>>,");
  signature(cx,"skip_leak_check:bool,");
  signature(cx,"pub fn create_next_universe(&self)->ty::UniverseIndex");
  signature(cx,"pub fn universe(&self)->ty::UniverseIndex");
  signature(cx,"pub fn unwrap_region_constraints(&mut self)->RegionConstraintCollector<'_,'tcx>");
  const collect=definition(cx,"RegionConstraintCollector","struct",infer+"::region_constraints");
  const leak=collect.child("leak_check");
  signature(leak,`pub fn leak_check(self,tcx:TyCtxt<'tcx>,outer_universe:ty::UniverseIndex,max_universe:ty::UniverseIndex,
    only_consider_snapshot:Option<&CombinedSnapshot<'tcx>>,)->RelateResult<'tcx,()>`);
  const instrument=s.macro(["instrument"]),debug=s.macro(["debug"]);
  need(instrument?.owner.id==="tracing_attributes"&&instrument.owner===s.macro(["tracing","instrument"])?.owner&&
    debug?.owner.id==="tracing::macros"&&debug.owner===s.macro(["tracing","debug"])?.owner,"tracing imports");
  need(["FnOnce","Option","Ok"].every(k=>s.prelude(k)),"binder prelude");
  const p=placeholders(ctx);
  const input=ctx.inputs(s,`import type * as ty from "${p.exports}";
import type { TyCtxt as Types } from "${p.lookup}";
import type { Interner as Regions } from "${p.region.contract}";
import type { Interner as Constants } from "${p.constant.contract}";
import type { Option, Result } from "@rc2ts/host";

type Slot<I,K extends string> = I extends Record<K,infer V> ? V : never;
export type CombinedSnapshot<I> = Slot<I,"CombinedSnapshot">;
export type RelateResult<I,T> = Result<T,Slot<I,"TypeError">>;
export interface TypeFoldable<C> {
    has_escaping_bound_vars():boolean;
}
export interface FnMutDelegate<I> {
    regions(br:ty.BoundRegion<I>):Regions<I>["Region"];
    types(bound_ty:ty.BoundTy<I>):Types<I>["Ty"];
    consts(bound_const:ty.BoundConst<I>):Constants<I>["Const"];
}
export interface TyCtxt<I> extends Types<I>,Regions<I>,Constants<I> {
    sess:{opts:{unstable_opts:{no_leak_check:boolean}}};
    replace_bound_vars_uncached<T extends TypeFoldable<TyCtxt<I>>>(binder:ty.Binder<I,T>,delegate:FnMutDelegate<I>):T;
}
interface RegionConstraintCollector<I> {
    leak_check(tcx:TyCtxt<I>,outer_universe:number,max_universe:number,snapshot:Option<CombinedSnapshot<I>>):RelateResult<I,void>;
}
export interface InferCtxt<I> {
    tcx:TyCtxt<I>;
    skip_leak_check:boolean;
    inner:{borrow_mut():{unwrap_region_constraints():RegionConstraintCollector<I>}};
    create_next_universe():number;
    universe():number;
}
`);
  return {input,...p};
}

export function higherRanked(tokens:Row,index:()=>RecordIndex){
  if(!["InferCtxt","FnMutDelegate","PlaceholderType","CombinedSnapshot"].every(k=>tokens.includes(k)))return;
  const row:Row=[],notes=new Map<number,Row>();
  for(const t of tokens){
    if(t.startsWith("//"))notes.set(row.length,[...notes.get(row.length)??[],t]);
    else row.push(t);
  }
  const imports:Directives={uses:[],modules:[]};
  let i=0;
  while(row[i]==="use"){
    const end=readDirective(row,i,imports);
    need(end>i,"binder import");i=end;
  }
  const a=read(row.slice(i),`
    impl<'@t> InferCtxt<'@t>{
      #[instrument(level="debug",skip(self),ret)]
      pub fn @enter<T>(&self,@binder:ty::Binder<'@t,T>)->T where T:TypeFoldable<TyCtxt<'@t>>,{
        if !@binder.as_ref().skip_binder().has_escaping_bound_vars(){return @binder.skip_binder();}
        let @u=self.create_next_universe();
        let @delegate=FnMutDelegate{
          regions:&mut|@br:ty::BoundRegion<'@t>|{ty::Region::new_placeholder(self.tcx,ty::PlaceholderRegion::new(@u,@br))},
          types:&mut|@bt:ty::BoundTy<'@t>|{Ty::new_placeholder(self.tcx,ty::PlaceholderType::new(@u,@bt))},
          consts:&mut|@bc:ty::BoundConst<'@t>|{ty::Const::new_placeholder(self.tcx,ty::PlaceholderConst::new(@u,@bc),)},
        };
        debug!(?@u);
        self.tcx.replace_bound_vars_uncached(@binder,@delegate)
      }
      #[instrument(level="debug",skip(self,@f))]
      pub fn @run<T,U>(&self,@forall:ty::Binder<'@t,T>,@f:impl FnOnce(T)->U)->U where T:TypeFoldable<TyCtxt<'@t>>,{
        let @value=self.@enter(@forall);
        debug!(?@value);
        @f(@value)
      }
      pub fn @check(&self,@outer:ty::UniverseIndex,@snapshot:Option<&CombinedSnapshot<'@t>>,)->RelateResult<'@t,()>{
        if self.tcx.sess.opts.unstable_opts.no_leak_check||self.skip_leak_check{return Ok(());}
        self.inner.borrow_mut().unwrap_region_constraints().leak_check(self.tcx,@outer,self.universe(),@snapshot,)
      }
    }
  `);
  const ctx=index(),s=ctx.scope;
  const names=["ty","FnMutDelegate","Ty","TyCtxt","TypeFoldable","TypeVisitableExt","debug","instrument","RelateResult","InferCtxt","CombinedSnapshot"];
  need(imports.uses.map(u=>u.local).join()===names.join()&&imports.uses.every(u=>!u.glob&&!u.extern&&!u.vis&&
    sameBinding(s.find(u.path),s.find([u.local])!)),"binder imports");
  const fixed=[...names,"instrument_ret","Option","Ok","self",a.enter[0],a.run[0],a.check[0]];
  for(const id of [a.br,a.bt,a.bc])distinct([...fixed,a.binder[0],a.u[0],a.delegate[0],id[0]]);
  distinct([...fixed,"exit",a.forall[0],a.f[0],a.value[0]]);
  distinct([...fixed,a.snapshot[0],a.outer[0]]);
  for(const id of [a.u,a.value])verifyEvent(s,"debug",["?",id[0]]);
  const {input,exports}=rankedInputs(ctx);
  const pending=[...notes];let at=0;
  function line(token:string,n=0){
    const end=token?row.indexOf(token,i):Infinity,lines=[];
    while(at<pending.length&&pending[at][0]<=end)lines.push(...pending[at++][1]);
    return lines.map(l=>" ".repeat(n)+l+"\n").join("");
  }
  return line("impl")+`import type { FnMutDelegate, TyCtxt, TypeFoldable, RelateResult, InferCtxt, CombinedSnapshot } from "${input}";
import { Ty } from "${exports}";
import * as ty from "${exports}";
import { debug, instrument, instrument_ret, Option, Ok } from "@rc2ts/host";

`+line(a.enter[0])+print(a,`export function @enter<@t, T extends TypeFoldable<TyCtxt<@t>>>(self:InferCtxt<@t>, @binder:ty.Binder<@t,T>):T {
    return instrument_ret("@enter", { @binder }, () => {
        if (!@binder.as_ref().skip_binder().has_escaping_bound_vars()) {
            return @binder.skip_binder();
        }
        let @u = self.create_next_universe();
        let @delegate: FnMutDelegate<@t> = {
            regions: (@br: ty.BoundRegion<@t>) => {
                return ty.Region.new_placeholder(self.tcx, ty.PlaceholderRegion.new(@u, @br))
            },
            types: (@bt: ty.BoundTy<@t>) => {
                return Ty.new_placeholder(self.tcx, ty.PlaceholderType.new(@u, @bt))
            },
            consts: (@bc: ty.BoundConst<@t>) => {
                return ty.Const.new_placeholder(self.tcx, ty.PlaceholderConst.new(@u, @bc))
            },
        };
        debug("?@u")?.(@u);
        return self.tcx.replace_bound_vars_uncached(@binder, @delegate)
    })
}

`)+line(a.run[0])+print(a,`export function @run<@t, T extends TypeFoldable<TyCtxt<@t>>, U>(
    self:InferCtxt<@t>, @forall:ty.Binder<@t,T>, @f:(t:T)=>U
):U {
    let exit = instrument("@run", { @forall });
    try {
`)+line(a.value[0],8)+print(a,`        let @value = @enter(self, @forall);
        debug("?@value")?.(@value);
        return @f(@value)
    } finally { exit() }
}

`)+line(a.check[0])+print(a,`export function @check<@t>(
    self:InferCtxt<@t>,
    @outer:ty.UniverseIndex,
    @snapshot:Option<CombinedSnapshot<@t>>,
):RelateResult<@t,void> {
`)+line("no_leak_check",4)+print(a,`    if (self.tcx.sess.opts.unstable_opts.no_leak_check || self.skip_leak_check) {
        return Ok(undefined);
    }
    return self.inner.borrow_mut().unwrap_region_constraints().leak_check(
        self.tcx, @outer, self.universe(), @snapshot,
    )
}
`)+line("");
}

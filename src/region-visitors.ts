import {basename} from "node:path";
import {boundRegionInputs} from "./bound-region-inputs";
import {read} from "./choice-head";
import {distinct} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import type {ResolveUse} from "./use";
import {visitorSource} from "./visitor-source";

function grammar(t:Row){
  return {a:read(t,`impl<'@lt> TyCtxt<'@lt> {
    pub fn @each(
        self,
        value: &impl TypeVisitable<TyCtxt<'@lt>>,
        mut callback: impl FnMut(ty::Region<'@lt>),
    ) {
        self.@any(value, |r| {
            callback(r);
            false
        });
    }
    pub fn @all(
        self,
        value: impl TypeVisitable<TyCtxt<'@lt>>,
        mut callback: impl FnMut(ty::Region<'@lt>) -> bool,
    ) -> bool {
        !self.@any(value, |r| !callback(r))
    }
    pub fn @any(
        self,
        value: impl TypeVisitable<TyCtxt<'@lt>>,
        callback: impl FnMut(ty::Region<'@lt>) -> bool,
    ) -> bool {
        struct @Visitor<F> {
            @outer: ty::DebruijnIndex,
            callback: F,
        }
        impl<'@lt, F> TypeVisitor<TyCtxt<'@lt>> for @Visitor<F>
        where
            F: FnMut(ty::Region<'@lt>) -> bool,
        {
            type Result = ControlFlow<()>;
            fn visit_binder<T: TypeVisitable<TyCtxt<'@lt>>>(
                &mut self,
                t: &Binder<'@lt, T>,
            ) -> Self::Result {
                self.@outer.shift_in(1);
                let result = t.super_visit_with(self);
                self.@outer.shift_out(1);
                result
            }
            fn visit_region(&mut self, r: ty::Region<'@lt>) -> Self::Result {
                match r.kind() {
                    ty::ReBound(ty::BoundVarIndexKind::Bound(debruijn), _)
                        if debruijn < self.@outer =>
                    {
                        ControlFlow::Continue(())
                    }
                    _ => {
                        if (self.callback)(r) {
                            ControlFlow::Break(())
                        } else {
                            ControlFlow::Continue(())
                        }
                    }
                }
            }
            fn visit_ty(&mut self, ty: Ty<'@lt>) -> Self::Result {
                if ty.flags().intersects(TypeFlags::HAS_FREE_REGIONS) {
                    ty.super_visit_with(self)
                } else {
                    ControlFlow::Continue(())
                }
            }
        }
        value.visit_with(&mut @Visitor { @outer: ty::INNERMOST, callback }).is_break()
    }
    pub fn @constrained<T>(
        self,
        value: Binder<'@lt, T>,
    ) -> FxIndexSet<ty::BoundRegionKind<'@lt>>
    where
        T: TypeFoldable<TyCtxt<'@lt>>,
    {
        self.@collect(value, true)
    }
    pub fn @referenced<T>(
        self,
        value: Binder<'@lt, T>,
    ) -> FxIndexSet<ty::BoundRegionKind<'@lt>>
    where
        T: TypeFoldable<TyCtxt<'@lt>>,
    {
        self.@collect(value, false)
    }
    fn @collect<T>(
        self,
        value: Binder<'@lt, T>,
        @mode: bool,
    ) -> FxIndexSet<ty::BoundRegionKind<'@lt>>
    where
        T: TypeFoldable<TyCtxt<'@lt>>,
    {
        let mut collector = @Collector::new(@mode);
        let value = value.skip_binder();
        let value = if @mode { self.expand_free_alias_tys(value) } else { value };
        value.visit_with(&mut collector);
        collector.regions
    }
}
struct @Collector<'@lt> {
    @current: ty::DebruijnIndex,
    regions: FxIndexSet<ty::BoundRegionKind<'@lt>>,
    @mode: bool,
}
impl @Collector<'_> {
    fn new(@mode: bool) -> Self {
        Self { @current: ty::INNERMOST, regions: Default::default(), @mode }
    }
}
impl<'@lt> TypeVisitor<TyCtxt<'@lt>> for @Collector<'@lt> {
    fn visit_binder<T: TypeVisitable<TyCtxt<'@lt>>>(&mut self, t: &Binder<'@lt, T>) {
        self.@current.shift_in(1);
        t.super_visit_with(self);
        self.@current.shift_out(1);
    }
    fn visit_ty(&mut self, t: Ty<'@lt>) {
        if self.@mode {
            match t.kind() {
                ty::Alias(_, alias_ty) => {
                    match alias_ty.kind {
                        ty::Projection { .. } | ty::Inherent { .. } | ty::Opaque { .. } => return,
                        ty::Free { .. } => {
                            bug!("unexpected free alias type")
                        }
                    }
                }
                _ => {}
            }
        }
        t.super_visit_with(self)
    }
    fn visit_const(&mut self, c: ty::Const<'@lt>) {
        if self.@mode {
            if let ty::ConstKind::Alias(..) = c.kind() {
                return;
            }
        }
        c.super_visit_with(self)
    }
    fn visit_region(&mut self, r: ty::Region<'@lt>) {
        if let ty::ReBound(ty::BoundVarIndexKind::Bound(debruijn), br) = r.kind() {
            if debruijn == self.@current {
                self.regions.insert(br.kind);
            }
        }
    }
}
`)};
}

export function regionVisitors(tokens:Row,resolve:ResolveUse){
  if(!resolve.recordIndex||!["TypeVisitor","FxIndexSet","HAS_FREE_REGIONS","BoundVarIndexKind","expand_free_alias_tys"].every(k=>tokens.includes(k)))return;
  const {a,emit,d,notes}=visitorSource(tokens,grammar),ctx=resolve.recordIndex();
  distinct([a.Collector[0],a.Visitor[0],"Context","Flow","Pred","call","Unit",...d.uses.map(u=>u.local)]);
  distinct([a.each[0],a.all[0],a.any[0],a.constrained[0],a.referenced[0],a.collect[0],"expand_free_alias_tys"]);
  distinct([a.current[0],a.mode[0],"regions","visit_binder","visit_const","visit_region","visit_ty"]);
  distinct([a.outer[0],"callback","visit_binder","visit_region","visit_ty"]);
  boundRegionInputs(ctx,d,resolve.cfg?.has("debug_assertions")??true);
  return emit`${notes(0,"use")}import {ControlFlow,FxIndexSet,bug,TypeFoldable,ty,Binder,FoldBinder,Flags,Ty,TyCtxt,TypeFlags,TypeSuperVisitable,TypeVisitable,TypeVisitor,Flow,bool,FnMut,Pred,call,Unit} from "./${basename(ctx.scope.file,".rs")}.bound"
export abstract class Context<$tcx> extends TyCtxt<$tcx>{
${notes(4,"fn","each")}    @each(value:TypeVisitable<TyCtxt<$tcx>>,callback:FnMut<ty.Region<$tcx>>){
        this.@any(value,{each:r=>{
            callback(r)
            return false
        }})
    }
${notes(4,"fn","all")}    @all(value:TypeVisitable<TyCtxt<$tcx>>,callback:FnMut<ty.Region<$tcx>,bool>):bool{
        return !this.@any(value,{all:r=>!callback(r)})
    }
${notes(4,"fn","any")}    @any(value:TypeVisitable<TyCtxt<$tcx>>,callback:Pred<ty.Region<$tcx>>):bool{
        class @Visitor<F extends Pred<ty.Region<$tcx>>> extends TypeVisitor<TyCtxt<$tcx>>{
${notes(12,"outer",":")}            @outer:ty.DebruijnIndex=ty.INNERMOST()
            constructor(public callback:F){super()}
${notes(12,"fn","visit_binder")}            visit_binder<T extends TypeVisitable<TyCtxt<$tcx>>>(t:Binder<$tcx,T>):Flow{
                let self=this
                self.@outer.shift_in(1)
                let result=t.super_visit_with(self)
                self.@outer.shift_out(1)
                return result
            }
${notes(12,"fn","visit_region")}            visit_region(r:ty.Region<$tcx>):Flow{
                let self=this
                let bound=ty.Bound(ty.ReBound(r.kind()))
                if(bound&&bound.debruijn.i<self.@outer.i){
                    return ControlFlow.Continue()
                }
                return call(self.callback,r)?ControlFlow.Break(true):ControlFlow.Continue()
            }
${notes(12,"fn","visit_ty")}            visit_ty(ty:Ty<$tcx>):Flow{
${notes(16,"if","ty",".","flags")}                return ty.flags().intersects(TypeFlags.HAS_FREE_REGIONS)?ty.super_visit_with(this):ControlFlow.Continue()
            }
        }
        return value.visit_with(new @Visitor(callback))===true
    }
${notes(4,"fn","constrained")}    @constrained<T>(value:FoldBinder<$tcx,T>):FxIndexSet<ty.BoundRegionKind<$tcx>>{
        return this.@collect(value,true)
    }
${notes(4,"fn","referenced")}    @referenced<T>(value:FoldBinder<$tcx,T>):FxIndexSet<ty.BoundRegionKind<$tcx>>{
        return this.@collect(value,false)
    }
${notes(4,"fn","collect")}    @collect<T>(value:FoldBinder<$tcx,T>,@mode:bool):FxIndexSet<ty.BoundRegionKind<$tcx>>{
        let self=this
        let collector=@Collector.new<$tcx>(@mode)
        let value_=value.skip_binder()
        value_=@mode?self.expand_free_alias_tys(value_):value_
        value_.visit_with(collector)
        return collector.regions
    }
}
${notes(0,"struct","Collector")}class @Collector<$tcx> extends Unit<TyCtxt<$tcx>>{
    @current:ty.DebruijnIndex=ty.INNERMOST()
    regions:FxIndexSet<ty.BoundRegionKind<$tcx>>=FxIndexSet.default()
${notes(4,"mode",":")}    constructor(public @mode:bool){super()}
    static new<$tcx>(@mode:bool){
        return new @Collector<$tcx>(@mode)
    }
${notes(4,"fn","visit_binder")}    visit_binder<T extends TypeVisitable<TyCtxt<$tcx>>>(t:Binder<$tcx,T>){
        let self=this
        self.@current.shift_in(1)
        t.super_visit_with(self)
        self.@current.shift_out(1)
    }
${notes(4,"fn","visit_ty")}    visit_ty(t:Ty<$tcx>){
        if(this.@mode){
${notes(12,"match","alias_ty")}            let alias_ty=ty.Alias(t.kind())
            if(alias_ty){
                switch(alias_ty.kind.tag){
                    case ty.Projection:case ty.Inherent:case ty.Opaque:return
${notes(20,"bug","!")}                    case ty.Free:return bug("unexpected free alias type")
                }
            }
        }
        t.super_visit_with(this)
    }
${notes(4,"fn","visit_const")}    visit_const(c:ty.Const<$tcx>){
        if(this.@mode){
${notes(12,"if","self",".","mode")}            if(ty.ConstKind.Alias(c.kind()))return
        }
        c.super_visit_with(this)
    }
${notes(4,"fn","visit_region")}    visit_region(r:ty.Region<$tcx>){
        let self=this
        let bound=ty.Bound(ty.ReBound(r.kind()))
        if(bound){
            let {debruijn,br}=bound
            if(debruijn.i===self.@current.i){
                self.regions.insert(br.kind)
            }
        }
    }
}
`+notes(0);
}

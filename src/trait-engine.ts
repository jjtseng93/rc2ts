import {implementationItems} from "./associated-impl-syntax";
import {distinct} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import type {RecordIndex} from "./record-index";
import {requireShape,type Capture} from "./record-repetitions";
import {engineAPI,evaluation} from "./trait-engine-inputs";
import {need} from "./traversal-model";
import {substitute} from "./visitor-walker";

export function traitEngines(tokens:Row,get:(()=>RecordIndex)|undefined){
  if(!get||!["PredicateObligations","ExactSizeIterator","Upcast","thin_vec","TyVid","IntoIterator"].every(k=>tokens.includes(k)))return;
  const plan=implementationItems(tokens,["enum","impl","trait"]);
  need(plan?.items.map(v=>v.kind).join()==="enum,impl,impl,enum,impl,impl,impl,trait,trait,trait","trait solver and errors");
  const {items,groups,notes}=plan,a:Capture={};
  const paths=["std::fmt::Debug","rustc_hir::def_id::DefId","rustc_middle::ty","rustc_middle::ty::Ty",
    "rustc_middle::ty::TyVid","rustc_middle::ty::Upcast","thin_vec::ThinVec","thin_vec::thin_vec",
    "super::ObligationCause","super::PredicateObligation","super::PredicateObligations","crate::infer::InferCtxt","crate::traits::Obligation"];
  const imports=groups.flat();
  need(imports.length===paths.length&&imports.every((u,i)=>u.path.join("::")===paths[i]&&
    !u.glob&&u.local===u.path.at(-1)),"trait solver imports");

  requireShape(items[0].d.row,`#[derive(Clone,Debug)] pub enum @detail<'tcx>{@yes,@maybe,@cycle(PredicateObligations<'tcx>),}`,a);
  requireShape(items[1].d.row,`impl<'tcx> @detail<'tcx>{
    pub fn @actual(&self) -> bool{match self{@detail::@yes => true,@detail::@maybe | @detail::@cycle(_) => false,}}}`,a);
  requireShape(items[2].d.row,`impl<'tcx> @handler<'tcx> for @detail<'tcx>{
    fn @report(@unused: &InferCtxt<'tcx>,@ignored: ThinVec<Self>){}}`,a);
  requireShape(items[3].d.row,`#[derive(Debug,Clone)] #[must_use] pub enum @batch<E>{@full(ThinVec<E>),@empty,}`,a);
  requireShape(items[4].d.row,`impl<E> @batch<E>{
    #[inline] pub fn @from(iter: impl ExactSizeIterator<Item = E>) -> @batch<E>{if iter.len() == 0{@batch::@empty}else{@batch::@full(iter.collect())}}
    #[inline] pub fn @has(&self) -> bool{matches!(self,@batch::@full(_))}
    #[inline] pub fn @none(&self) -> bool{matches!(self,@batch::@empty)}
    #[inline] pub fn as_slice(&self) -> &[E]{match self{@batch::@full(errors) => errors.as_slice(),@batch::@empty => &[],}}
    #[inline] pub fn as_mut_slice(&mut self) -> &mut [E]{match self{@batch::@full(errors) => errors.as_mut_slice(),@batch::@empty => &mut [],}}
    #[inline] pub fn @into(self) -> ThinVec<E>{match self{@batch::@full(errors) => errors,@batch::@empty => ThinVec::new(),}}
    #[cold] pub fn push(&mut self,@err: E){match self{@batch::@full(errors) => errors.push(@err),@batch::@empty => *self = @batch::@full(thin_vec![@err]),}}
    #[inline] pub fn len(&self) -> usize{match self{@batch::@full(errors) => errors.len(),@batch::@empty => 0,}}}`,a);
  requireShape(items[5].d.row,`impl<E> IntoIterator for @batch<E>{type Item = E;type IntoIter = thin_vec::IntoIter<E>;
    #[inline] fn into_iter(self) -> Self::IntoIter{self.@into().into_iter()}}`,a);
  requireShape(items[6].d.row,`impl<'a,E> IntoIterator for &'a @batch<E>{type Item = &'a E;type IntoIter = std::slice::Iter<'a,E>;
    #[inline] fn into_iter(self) -> Self::IntoIter{self.as_slice().iter()}}`,a);
  requireShape(items[7].d.row,`pub trait @engine<'tcx,E: 'tcx>: 'tcx{
    fn @register( &mut self,@cx: &InferCtxt<'tcx>,param_env: ty::ParamEnv<'tcx>,ty: Ty<'tcx>,@id: DefId,cause: ObligationCause<'tcx>,){let @reference = ty::TraitRef::new(@cx.tcx,@id,[ty]);self.@one( @cx,Obligation{cause,recursion_depth: 0,param_env,predicate: @reference.upcast(@cx.tcx),},);}
    fn @one( &mut self,@cx: &InferCtxt<'tcx>,@obligation: PredicateObligation<'tcx>,);
    fn @many( &mut self,@cx: &InferCtxt<'tcx>,@list: PredicateObligations<'tcx>,){for @obligation in @list{self.@one(@cx,@obligation);}}
    #[must_use] fn @attempt(&mut self,@cx: &InferCtxt<'tcx>) -> @batch<E>;
    fn @collect(&mut self,@cx: &InferCtxt<'tcx>) -> @batch<E>;
    #[must_use] fn @evaluate( &mut self,@cx: &InferCtxt<'tcx>,) -> @batch<E>{let @result = self.@attempt(@cx);if @result.@has(){return @result;}self.@collect(@cx)}
    fn @any(&self) -> bool;
    fn @pending(&self) -> PredicateObligations<'tcx>;
    fn @byRoot( &self,@unused: &InferCtxt<'tcx>,@root: TyVid,) -> PredicateObligations<'tcx>{self.@pending()}
    fn @byFloat( &self,@unused: &InferCtxt<'tcx>,) -> PredicateObligations<'tcx>{self.@pending()}
    fn @drain( &mut self,@cx: &InferCtxt<'tcx>,) -> PredicateObligations<'tcx>;}`,a);
  requireShape(items[8].d.row,`pub trait @handler<'tcx>: Sized + 'tcx{
    fn @report(@cx: &InferCtxt<'tcx>,errors: ThinVec<Self>);}`,a);
  requireShape(items[9].d.row,`pub trait @solver<'tcx,E>: @handler<'tcx> + Debug{
    fn @convert(@cx: &InferCtxt<'tcx>,@issue: E) -> Self;}`,a);

  distinct([a.detail,a.batch,a.engine,a.handler,a.solver,"impl","Storage","Tagged","E","Self","tcx",...imports.map(u=>u.local)]);
  distinct([a.yes,a.maybe,a.cycle]);
  distinct([a.full,a.empty,a.from,"prototype","name","length"]);
  distinct([a.has,a.none,a.into,"tag","errors","as_slice","as_mut_slice","push","len","into_iter","iter","constructor"]);
  distinct([a.register,a.one,a.many,a.attempt,a.collect,a.evaluate,a.any,a.pending,a.byRoot,a.byFloat,a.drain,"constructor"]);
  distinct([a.cx,a.id,"param_env","ty","cause",a.reference]);
  distinct([a.cx,a.obligation,a.list,a.result]);
  distinct([a.unused,a.ignored]);
  distinct([a.unused,a.root]);
  distinct([a.cx,a.issue]);
  const api=engineAPI(get());
  const mark=(i:number,key:string,n=4)=>notes(items[i].at+items[i].d.row.indexOf(key)+1).map(s=>" ".repeat(n)+s+"\n").join("");
  const docs:Record<string,string>={
    docs:mark(0,a.detail,0),yes:mark(0,a.yes),maybe:mark(0,a.maybe),cycle:mark(0,a.cycle),
    report:mark(2,"}",12),register:mark(7,a.register),
    eval:mark(7,a.attempt)+mark(7,a.evaluate)+evaluation("tcx",a.batch,"E",a.cx,a.result,a.attempt,a.collect,a.evaluate,a.has),
    byRoot:mark(7,a.byRoot),byFloat:mark(7,a.byFloat),drain:mark(7,a.drain),
  };
  const code=substitute(`import {Debug,DefId,ty,Ty,TyVid,Upcast,ThinVec,thin_vec,ObligationCause,PredicateObligation,PredicateObligations,InferCtxt,Obligation,bool,usize,ExactSizeIterator,Slice,IntoIter,Tagged,Storage} from ${JSON.stringify(api)}
%docs%export enum @detail{
%yes%    @yes,
%maybe%    @maybe,
%cycle%    @cycle
}
export function impl<tcx>(){
    type Self=Tagged<typeof @detail,{@cycle:PredicateObligations<tcx>}>
    return new class {
        public @actual(self:Self):bool{
            switch(self.tag){
                case @detail.@yes:return true
                case @detail.@maybe:case @detail.@cycle:return false
            }
        }
        @report(@unused:InferCtxt<tcx>,@ignored:ThinVec<Self>){
%report%        }
    }
}
export class @batch<E> extends Storage<ThinVec<E>>{
    static get @full():0{return 0}
    static get @empty():1{return 1}
    public static @from<E>(iter:ExactSizeIterator<E>):@batch<E>{
        if(iter.len()===0)return new @batch<E>(null)
        else return new @batch(iter.collect())
    }
    public @has():bool{
        return this.tag===@batch.@full
    }
    public @none():bool{
        return this.tag===@batch.@empty
    }
    public as_slice():readonly E[]{
        switch(this.tag){
            case @batch.@full:return this.errors!
            case @batch.@empty:return []
        }
    }
    public as_mut_slice():Slice<E>{
        switch(this.tag){
            case @batch.@full:return this.errors!
            case @batch.@empty:return []
        }
    }
    public @into():ThinVec<E>{
        switch(this.tag){
            case @batch.@full:return this.errors!
            case @batch.@empty:return ThinVec.new()
        }
    }
    public push(@err:E){
        switch(this.tag){
            case @batch.@full:this.errors!.push(@err);break
            case @batch.@empty:this.errors=thin_vec(@err)
        }
    }
    public len():usize{
        switch(this.tag){
            case @batch.@full:return this.errors!.length
            case @batch.@empty:return 0
        }
    }
    into_iter():IntoIter<E>{
        return this.@into().values()
    }
    iter():IntoIter<E>{
        return this.as_slice().values()
    }
}
export abstract class @engine<tcx,E>{
%register%    @register(
        @cx:InferCtxt<tcx>,
        param_env:ty.ParamEnv<tcx>,
        ty:Ty<tcx>,
        @id:DefId,
        cause:ObligationCause<tcx>,
    ){
        let @reference=@cx.tcx.TraitRef.new(@cx.tcx,@id,[ty])
        this.@one(
            @cx,
            {
                cause,
                recursion_depth:0,
                param_env,
                predicate:@reference.upcast(@cx.tcx),
            },
        )
    }
    abstract @one(
        @cx:InferCtxt<tcx>,
        @obligation:PredicateObligation<tcx>,
    ):void
    @many(
        @cx:InferCtxt<tcx>,
        @list:PredicateObligations<tcx>,
    ){
        for(let @obligation of @list){
            this.@one(@cx,@obligation)
        }
    }
%eval%
    abstract @any():bool
    abstract @pending():PredicateObligations<tcx>
%byRoot%    @byRoot(
        @unused:InferCtxt<tcx>,
        @root:TyVid,
    ):PredicateObligations<tcx>{
        return this.@pending()
    }
%byFloat%    @byFloat(
        @unused:InferCtxt<tcx>,
    ):PredicateObligations<tcx>{
        return this.@pending()
    }
%drain%    abstract @drain(
        @cx:InferCtxt<tcx>,
    ):PredicateObligations<tcx>
}
export interface @handler<tcx,Self>{
    @report(@cx:InferCtxt<tcx>,errors:ThinVec<Self>):void
}
export interface @solver<tcx,E,Self> extends @handler<tcx,Self>,Debug<Self>{
    @convert(@cx:InferCtxt<tcx>,@issue:E):Self
}
`,a);
  return code.replace(/%(\w+)%/g,(_,k)=>docs[k])+notes(Infinity).map(t=>t+"\n").join("");
}

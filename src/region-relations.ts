// Free lifetimes use the interner's identity, including 'static. The
// immutable relation is supplied by the caller. In particular, its
// postdominator query cannot be replaced by the first upper bound.
import {implementationItems} from "./associated-impl-syntax";
import {definition,distinct} from "./expansion-bridge";
import {sameBinding} from "./input-shapes";
import type {Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {linkedSpecifier,verifyEvent} from "./linked-schema";
import {decl} from "./receiver-types";
import {stringToken} from "./record-code";
import type {RecordIndex,RecordScope} from "./record-index";
import {requireShape,type Capture} from "./record-repetitions";
import {need} from "./traversal-model";
import {substitute} from "./visitor-walker";

export function internedRegions(s:RecordScope,path="Region"){
  const module=definition(s,path,"type","rustc_middle::ty::region");
  signature(module,"pub type Region<'tcx>=IrRegion<TyCtxt<'tcx>>;");
  const b=module.find(["IrRegion"]);
  need(b?.kind==="struct"&&b.name==="Region"&&b.owner.id==="rustc_type_ir::sty","IR region");
  need(decl(b).attrs.some(r=>r[0]==="derive_where"&&r.includes("Copy")&&r.includes("PartialEq")),"region identity");
  signature(b.owner,"pub struct Region<I:Interner>(pub I::InternedRegionKind);");
  signature(b.owner,"pub fn kind(self)->RegionKind<I>{self.0.get()}");
  return b.owner;
}

function regionInputs(s:RecordScope){
  const regions=internedRegions(s);
  signature(regions,"pub fn is_param(self)->bool");
  signature(regions,"pub fn is_free(self)->bool");
  const tcx=definition(s,"TyCtxt","struct","rustc_middle::ty::context");
  signature(tcx,"pub lifetimes:CommonLifetimes<'tcx>,");
  signature(tcx,"pub re_static:Region<'tcx>,");
  const relation=definition(s,"TransitiveRelation","struct","rustc_data_structures::transitive_relation");
  for(const text of ["pub fn elements(&self)->impl Iterator<Item=&T>","pub fn is_empty(&self)->bool",
    "pub fn contains(&self,a:T,b:T)->bool","pub fn postdom_upper_bound(&self,a:T,b:T)->Option<T>"])signature(relation,text);
  for(const key of ["Iterator","None","Some"])need(s.prelude(key),"region prelude "+key);
  return `export { debug, assert, type bool } from "${linkedSpecifier}";
export type Iterator<T> = IterableIterator<T>;
export interface Region<T> {
    is_param():boolean;
    is_free():boolean;
}
export interface TyCtxt<T> { lifetimes:{re_static:Region<T>} }
export interface TransitiveRelation<T> {
    elements():Iterator<T>;
    is_empty():boolean;
    contains(a:T,b:T):boolean;
    postdom_upper_bound(a:T,b:T):T|null;
}
`;
}

export function regionRelations(tokens:Row,get:(()=>RecordIndex)|undefined){
  if(!get||!["TransitiveRelation","postdom_upper_bound","is_param","re_static"].every(t=>tokens.includes(t)))return;
  const plan=implementationItems(tokens,["struct","impl"]);
  need(plan&&plan.items.length===4,"region map declarations");
  const {items,notes,groups}=plan,ctx=get(),s=ctx.scope;
  const expected=new Set(["TransitiveRelation","Region","TyCtxt","debug"]);
  const names=groups.flat().map(u=>{
    const b=s.find([u.local]);
    need(!u.glob&&u.path.at(-1)===u.local&&expected.delete(u.local)&&b&&sameBinding(s.find(u.path),b),"region input "+u.local);
    return u.local;
  });
  need(!expected.size,"region inputs");
  const [view,delegate,map,impl]=items,a:Capture={};
  requireShape(view.d.row,`pub(crate) struct @view<'@borrow,'@lt>{
    pub @tcx:TyCtxt<'@lt>,pub @field:&'@borrow @map<'@lt>,
  }`,a);
  requireShape(delegate.d.row,`impl<'@borrow,'@lt> @view<'@borrow,'@lt>{
    pub(crate) fn @new(@tcx:TyCtxt<'@lt>,@field:&'@borrow @map<'@lt>)->Self{Self{@tcx,@field}}
    pub(crate) fn @bound(&self,@left:Region<'@lt>,@right:Region<'@lt>)->Region<'@lt>{
      self.@field.@lub(self.@tcx,@left,@right)
    }
  }`,a);
  requireShape(map.d.row,`#[derive(Clone,Debug)] pub struct @map<'@lt>{
    pub(crate) @relation:TransitiveRelation<Region<'@lt>>,
  }`,a);
  const r=impl.d.row,traces:Row=[];
  for(let i=0;i<r.length;i++)if(r[i]==="debug"&&r[i+1]==="!"){
    const end=r.indexOf(")",i),msg=stringToken(r[i+3]);
    need(msg&&msg.split("{:?}").length===3+traces.length&&!/[{}]/.test(msg.replaceAll("{:?}","")),"region trace format");
    verifyEvent(s,"debug",r.slice(i+3,end));
    traces.push(r[i+3]);
  }
  need(traces.length===2,"bound events");
  requireShape(r,`impl<'@lt> @map<'@lt>{
    pub fn @elements(&self)->impl Iterator<Item=Region<'@lt>>{self.@relation.elements().copied()}
    pub fn @empty(&self)->bool{self.@relation.is_empty()}
    pub fn @sub(&self,@tcx:TyCtxt<'@lt>,@left:Region<'@lt>,@right:Region<'@lt>,)->bool{
      assert!(@left.is_free()&&@right.is_free());
      let @static=@tcx.lifetimes.re_static;
      if self.@check(@static,@right){true}else{self.@check(@left,@right)}
    }
    fn @check(&self,@left:Region<'@lt>,@right:Region<'@lt>)->bool{
      @left==@right||self.@relation.contains(@left,@right)
    }
    pub(crate) fn @lub(&self,@tcx:TyCtxt<'@lt>,@left:Region<'@lt>,@right:Region<'@lt>,)->Region<'@lt>{
      debug!(${traces[0]},@left,@right);
      assert!(@left.is_param());assert!(@right.is_param());
      let @result=if @left==@right{@left}else{
        match self.@relation.postdom_upper_bound(@left,@right){None=>@tcx.lifetimes.re_static,Some(@v)=>@v,}
      };
      debug!(${traces[1]},@left,@right,@result);
      @result
    }
  }`,a);
  names.push("assert","Iterator","bool");
  distinct([...names,a.view,a.map,a.tcx,a.field,a.left,a.right,a.relation,a.elements,a.empty,a.sub,a.check,a.lub,
    a.result,a.static,"constructor"]);
  need(a.new==="new"&&a.borrow!==a.lt&&![a.tcx,a.field,"constructor"].includes(a.bound),"region map members");
  ctx.provide(s,"inputs",regionInputs(s));
  const comments=(end:number,pad:string)=>notes(end).map(t=>pad+t+"\n").join("");
  const annotations:Row=[];
  const mark=(end:number,pad="    ")=>{
    annotations.push(comments(end,pad));return "%NOTE%";
  };
  const prefix=notes(1),intro=notes(view.at+1);
  const code=substitute(`export class @view<$@borrow, $@lt> {
    constructor(
        public @tcx: TyCtxt<$@lt>,
${mark(delegate.at,"        ")}        public @field: @map<$@lt>,
    ) {}
    static new<$@borrow, $@lt>(@tcx: TyCtxt<$@lt>, @field: @map<$@lt>): @view<$@borrow, $@lt> {
        return new @view(@tcx, @field)
    }
    @bound(@left: Region<$@lt>, @right: Region<$@lt>): Region<$@lt> {
        return this.@field.@lub(this.@tcx, @left, @right)
    }
}

${mark(map.at+1,"")}export class @map<$@lt> {
${mark(impl.at)}    constructor(public @relation: TransitiveRelation<Region<$@lt>>) {}
    @elements(): Iterator<Region<$@lt>> {
        return this.@relation.elements()
    }
    @empty(): bool {
        return this.@relation.is_empty()
    }

${mark(impl.at+r.indexOf(a.sub)+1)}    @sub(@tcx: TyCtxt<$@lt>, @left: Region<$@lt>, @right: Region<$@lt>): bool {
        assert(@left.is_free() && @right.is_free());
        let @static = @tcx.lifetimes.re_static;
        if (this.@check(@static, @right)) {
${mark(impl.at+r.indexOf("true")+1,"            ")}            return true
        } else {
            return this.@check(@left, @right)
        }
    }

${mark(impl.at+r.lastIndexOf(a.check)+1)}    private @check(@left: Region<$@lt>, @right: Region<$@lt>): bool {
        return @left === @right || this.@relation.contains(@left, @right)
    }

${mark(impl.at+r.indexOf(a.lub)+1)}    @lub(@tcx: TyCtxt<$@lt>, @left: Region<$@lt>, @right: Region<$@lt>): Region<$@lt> {
        debug(%FIRST%)?.(@left, @right);
        assert(@left.is_param());
        assert(@right.is_param());
        let @result = @left === @right ? @left :
            this.@relation.postdom_upper_bound(@left, @right) ?? @tcx.lifetimes.re_static;
        debug(%SECOND%)?.(@left, @right, @result);
        return @result
    }
}`,a).replace(/%(NOTE|FIRST|SECOND)%/g,(_,key)=>key==="NOTE"?annotations.shift()!:JSON.stringify(stringToken(traces[key==="FIRST"?0:1])));
  return [...prefix,"import { "+names.join(", ")+" } from "+JSON.stringify(ctx.relative(s,"inputs"))+";","",...intro,code,...notes(Infinity),""].join("\n");
}

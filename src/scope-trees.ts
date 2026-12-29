import {inside,read} from "./choice-head";
import {distinct} from "./expansion-bridge";
import {parts,type Row} from "./item-syntax";
import {scopeInputs} from "./scope-queries";
import {rustTokens} from "./rust";
import {need} from "./traversal-model";
import type {ResolveUse} from "./use";
import {visitorSource} from "./visitor-source";

const header=`use std::fmt;
use rustc_data_structures::fx::FxIndexMap;
use rustc_data_structures::unord::UnordMap;
use rustc_hir as hir;
use rustc_hir::{HirId, ItemLocalMap, Node};
use rustc_macros::{StableHash, TyDecodable, TyEncodable};
use rustc_span::{DUMMY_SP, Span, span_bug};
use tracing::debug;
use crate::ty::{self, TyCtxt};`;

function grammar(t:Row){
  const a=read(t,`#[derive(Clone, PartialEq, PartialOrd, Eq, Ord, Hash, Copy, TyEncodable, TyDecodable)]
#[derive(StableHash)]
pub struct Scope {
    pub local_id: hir::ItemLocalId,
    pub data: ScopeData,
}
impl fmt::Debug for Scope {
    fn fmt(&self, fmt: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self.data @@formatters
    }
}
#[derive(Clone, PartialEq, PartialOrd, Eq, Ord, Hash, Debug, Copy, TyEncodable, TyDecodable)]
#[derive(StableHash)]
pub enum ScopeData {
    Node,
    CallSite,
    Arguments,
    Destruction,
    IfThen,
    IfThenRescope,
    MatchGuard,
    Remainder(FirstStatementIndex),
}
rustc_index::newtype_index! @@index
rustc_data_structures::static_assert_size!(ScopeData, 4);
impl Scope {
    pub fn hir_id(&self, @scope_tree: &ScopeTree) -> Option<HirId> {
        @scope_tree.root_body.map(|hir_id| HirId { owner: hir_id.owner, local_id: self.local_id })
    }
    pub fn span(&self, tcx: TyCtxt<'_>, @scope_tree: &ScopeTree) -> Span {
        let Some(hir_id) = self.hir_id(@scope_tree) else {
            return DUMMY_SP;
        };
        let span = tcx.hir_span(hir_id);
        if let ScopeData::Remainder(@first_statement_index) = self.data
            && let Node::Block(@blk) = tcx.hir_node(hir_id)
        {
            let @stmt_span = @blk.stmts[@first_statement_index.index()].span;
            if span.lo() <= @stmt_span.lo() && @stmt_span.lo() <= span.hi() {
                return span.with_lo(@stmt_span.lo());
            }
        }
        span
    }
}
#[derive(Default, Debug, StableHash)]
pub struct ScopeTree {
    pub root_body: Option<HirId>,
    pub parent_map: FxIndexMap<Scope, Scope>,
    var_map: FxIndexMap<hir::ItemLocalId, Scope>,
    extended_temp_scopes: ItemLocalMap<Option<Scope>>,
    pub backwards_incompatible_scope: UnordMap<hir::ItemLocalId, Scope>,
}
#[derive(Clone, Copy, Debug, StableHash)]
pub struct TempLifetime {
    pub temp_lifetime: Option<Scope>,
    pub backwards_incompatible: Option<Scope>,
}
impl ScopeTree {
    pub fn record_scope_parent(&mut self, @child: Scope, @parent: Option<Scope>) {
        debug!("{:?}.parent = {:?}", @child, @parent);
        if let Some(p) = @parent {
            let @prev = self.parent_map.insert(@child, p);
            assert!(@prev.is_none());
        }
    }
    pub fn record_var_scope(&mut self, var: hir::ItemLocalId, lifetime: Scope) {
        debug!("record_var_scope(sub={:?}, sup={:?})", var, lifetime);
        assert!(var != lifetime.local_id);
        self.var_map.insert(var, lifetime);
    }
    pub fn record_extended_temp_scope(&mut self, var: hir::ItemLocalId, lifetime: Option<Scope>) {
        debug!(?var, ?lifetime);
        if let Some(lifetime) = lifetime {
            assert!(var != lifetime.local_id);
        }
        self.extended_temp_scopes.insert(var, lifetime);
    }
    pub fn opt_encl_scope(&self, id: Scope) -> Option<Scope> {
        self.parent_map.get(&id).cloned()
    }
    pub fn var_scope(&self, @var_id: hir::ItemLocalId) -> Option<Scope> {
        self.var_map.get(&@var_id).cloned()
    }
    pub fn is_subscope_of(&self, @subscope: Scope, @superscope: Scope) -> bool {
        let mut s = @subscope;
        debug!("is_subscope_of({:?}, {:?})", @subscope, @superscope);
        while @superscope != s {
            match self.opt_encl_scope(s) {
                None => {
                    debug!("is_subscope_of({:?}, {:?}, s={:?})=false", @subscope, @superscope, s);
                    return false;
                }
                Some(scope) => s = scope,
            }
        }
        debug!("is_subscope_of({:?}, {:?})=true", @subscope, @superscope);
        true
    }
    pub fn default_temporary_scope(&self, inner: Scope) -> (Scope, Option<Scope>) {
        let mut id = inner;
        let mut backwards_incompatible = None;
        while let Some(&p) = self.parent_map.get(&id) {
            match p.data {
                ScopeData::Destruction => {
                    debug!("temporary_scope({inner:?}) = {id:?} [enclosing]");
                    return (id, backwards_incompatible);
                }
                ScopeData::IfThenRescope | ScopeData::MatchGuard => {
                    debug!("temporary_scope({inner:?}) = {p:?} [enclosing]");
                    return (p, backwards_incompatible);
                }
                ScopeData::Node
                | ScopeData::CallSite
                | ScopeData::Arguments
                | ScopeData::IfThen
                | ScopeData::Remainder(_) => {
                    if backwards_incompatible.is_none() {
                        backwards_incompatible =
                            self.backwards_incompatible_scope.get(&p.local_id).copied();
                    }
                    id = p
                }
            }
        }
        span_bug!(ty::tls::with(|tcx| inner.span(tcx, self)), "no enclosing temporary scope")
    }
    pub fn temporary_scope(&self, expr_id: hir::ItemLocalId) -> TempLifetime {
        if let Some(&s) = self.extended_temp_scopes.get(&expr_id) {
            debug!("temporary_scope({expr_id:?}) = {s:?} [custom]");
            return TempLifetime { temp_lifetime: s, backwards_incompatible: None };
        }
        let (scope, backwards_incompatible) =
            self.default_temporary_scope(Scope { local_id: expr_id, data: ScopeData::Node });
        TempLifetime { temp_lifetime: Some(scope), backwards_incompatible }
    }
}`);
  read(a.index,`{
    #[stable_hash]
    #[encodable]
    #[orderable]
    pub struct FirstStatementIndex {}
}`);
  const names=new Set(["Node","CallSite","Arguments","Destruction","IfThen","IfThenRescope","MatchGuard"]);
  const arms=parts(inside(a.formatters),true);
  need(arms.length===names.size+1,"complete debug dispatch");
  const formatters=arms.map((arm,i)=>{
    if(i<arms.length-1){
      const {kind,pattern}=read(arm,"ScopeData::@kind=>write!(fmt,@@pattern,self.local_id)");
      need(names.delete(kind[0])&&/^"[^{}"\\]*\{:\?\}[^{}"\\]*"$/.test(pattern[0]),"scope debug format");
      return "            case ScopeData."+kind[0]+":return write(fmt,"+pattern[0]+",self.local_id)";
    }
    const {value,pattern}=read(arm,"ScopeData::Remainder(@value)=>write!(fmt,@@pattern,self.local_id,@value.as_u32(),)");
    distinct([value[0],"self","fmt","write","FirstStatementIndex","remainder"]);
    need(pattern[0]==='"Remainder {{ block: {:?}, first_statement_index: {}}}"',"scope remainder format");
    return "            default:{\n                const "+value[0]+"=remainder(self.data)!\n                return write(fmt,"+pattern[0]+",self.local_id,FirstStatementIndex.as_u32("+value[0]+"))\n            }";
  }).join("\n");
  const locals=Object.entries(a).filter(([,v])=>v.length===1).map(([,v])=>v[0]);
  distinct([...locals,"self","Scope","ScopeData","None","hir_id","tcx","span","debug","p","id","assert","eq","s","scope","Node","node","methods","remainder","ScopeTree","DUMMY_SP","FirstStatementIndex"]);
  return {a,formatters};
}

export function scopeSyntax(tokens:Row){
  const {d,notes,emit,a,formatters}=visitorSource(tokens,grammar);
  const expected=visitorSource(rustTokens(header),()=>({a:{}})).d;
  need(!d.modules.length&&d.uses.length===expected.uses.length&&d.uses.every(u=>
    !u.vis&&!u.extern&&!u.glob&&expected.uses.some(v=>v.local===u.local&&v.path.join("::")===u.path.join("::"))),
    "scope tree imports");
  distinct(d.uses.map(u=>u.local));
  return {index:a.index,render({api,indices}:{api:string,indices:string}){
    return emit`${notes(0,"use")}import {remainder,eq,Variant,fmt,write,FxIndexMap,UnordMap,hir,HirId,ItemLocalMap,Node,DUMMY_SP,Span,span_bug,debug,ty,TyCtxt,Option,None,Some,assert,bool} from ${JSON.stringify(api)}
import {FirstStatementIndex} from ${JSON.stringify(indices)}
export {FirstStatementIndex}
${notes(0,"struct","Scope")}export class Scope{
    constructor(public readonly local_id:hir.ItemLocalId,public readonly data:ScopeData){remainder(data)}
${notes(4,"fn","fmt")}    fmt(fmt:fmt.Formatter):fmt.Result{
        let self=this
        switch(self.data){
${formatters}
        }
    }
}
${notes(0,"enum","ScopeData")}export const ScopeData={
${notes(4,"Node")}    Node:0,
${notes(4,"CallSite")}    CallSite:0xffffffff,
${notes(4,"Arguments")}    Arguments:0xfffffffe,
${notes(4,"Destruction")}    Destruction:0xfffffffd,
${notes(4,"IfThen")}    IfThen:0xfffffffc,
${notes(4,"IfThenRescope")}    IfThenRescope:0xfffffffb,
${notes(4,"MatchGuard")}    MatchGuard:0xfffffffa,
${notes(4,"Remainder")}    Remainder(fsi:FirstStatementIndex){return fsi+1}
} as const
export type ScopeData=Variant<typeof ScopeData>
${notes(0,"impl","Scope")}export namespace methods{
${notes(4,"fn","hir_id")}    export function hir_id(self:Scope,@scope_tree:ScopeTree):Option<HirId>{
        const hir_id=@scope_tree.root_body
        return hir_id===None?None:{owner:hir_id.owner,local_id:self.local_id}
    }
${notes(4,"fn","span")}    export function span(self:Scope,tcx:TyCtxt,@scope_tree:ScopeTree):Span{
        const hir_id=methods.hir_id(self,@scope_tree)
        if(hir_id===None)return DUMMY_SP
        const span=tcx.hir_span(hir_id)
        const @first_statement_index=remainder(self.data)
        if(@first_statement_index!==None){
            const node=tcx.hir_node(hir_id)
            if(node.tag===Node.Block){
                const @blk=node.value
                const @stmt_span=@blk.stmts.get(FirstStatementIndex.index(@first_statement_index)).span
                if(span.lo()<=@stmt_span.lo()&&@stmt_span.lo()<=span.hi()){
                    return span.with_lo(@stmt_span.lo())
                }
            }
        }
        return span
    }
}
${notes(0,"struct","ScopeTree")}export interface TempLifetime{
    temp_lifetime:Option<Scope>
    backwards_incompatible:Option<Scope>
}
export class ScopeTree{
    static default(){return new ScopeTree()}
    root_body:Option<HirId>=None
    parent_map=new FxIndexMap<Scope,Scope>()
    private var_map=new FxIndexMap<hir.ItemLocalId,Scope>()
    private extended_temp_scopes=new ItemLocalMap<Option<Scope>>()
    backwards_incompatible_scope=new UnordMap<hir.ItemLocalId,Scope>()
${notes(4,"fn","record_scope_parent")}    record_scope_parent(@child:Scope,@parent:Option<Scope>){
        let self=this
        debug("{:?}.parent = {:?}")?.([@child,@parent])
        if(@parent!==None){
            const @prev=self.parent_map.insert(@child,@parent)
            assert(@prev===None)
        }
    }
${notes(4,"fn","record_var_scope")}    record_var_scope($var:hir.ItemLocalId,lifetime:Scope){
        let self=this
        debug("record_var_scope(sub={:?}, sup={:?})")?.([$var,lifetime])
        assert(!eq($var,lifetime.local_id))
        self.var_map.insert($var,lifetime)
    }
${notes(4,"fn","record_extended_temp_scope")}    record_extended_temp_scope($var:hir.ItemLocalId,lifetime:Option<Scope>){
        let self=this
        debug({var:"?",lifetime:"?"},"")?.([$var,lifetime])
        if(lifetime!==None){
            assert(!eq($var,lifetime.local_id))
        }
        self.extended_temp_scopes.insert($var,lifetime)
    }
${notes(4,"fn","opt_encl_scope")}    opt_encl_scope(id:Scope):Option<Scope>{
        let self=this
        return self.parent_map.get(id)??None
    }
${notes(4,"fn","var_scope")}    var_scope(@var_id:hir.ItemLocalId):Option<Scope>{
        let self=this
        return self.var_map.get(@var_id)??None
    }
${notes(4,"fn","is_subscope_of")}    is_subscope_of(@subscope:Scope,@superscope:Scope):bool{
        let self=this
        let s=@subscope
        debug("is_subscope_of({:?}, {:?})")?.([@subscope,@superscope])
        while(!eq(@superscope,s)){
            const scope=self.opt_encl_scope(s)
            if(scope===None){
                debug("is_subscope_of({:?}, {:?}, s={:?})=false")?.([@subscope,@superscope,s])
                return false
            }
            s=scope
        }
        debug("is_subscope_of({:?}, {:?})=true")?.([@subscope,@superscope])
        return true
    }
${notes(4,"fn","default_temporary_scope")}    default_temporary_scope(inner:Scope):[Scope,Option<Scope>]{
        let self=this
        let id=inner
        let backwards_incompatible:Option<Scope>=None
        while(true){
            const p=self.parent_map.get(id)
            if(!p)break
            switch(p.data){
                case ScopeData.Destruction:
                    debug("temporary_scope({inner:?}) = {id:?} [enclosing]")?.([inner,id])
                    return [id,backwards_incompatible]
                case ScopeData.IfThenRescope:case ScopeData.MatchGuard:
                    debug("temporary_scope({inner:?}) = {p:?} [enclosing]")?.([inner,p])
                    return [p,backwards_incompatible]
                case ScopeData.Node:
                case ScopeData.CallSite:
                case ScopeData.Arguments:
                case ScopeData.IfThen:
                default:
                    if(backwards_incompatible===None){
                        backwards_incompatible=self.backwards_incompatible_scope.get(p.local_id)??None
                    }
                    id=p
            }
        }
        return span_bug(ty.tls.with(tcx=>methods.span(inner,ty.context(tcx),self)),"no enclosing temporary scope")
    }
${notes(4,"fn","temporary_scope")}    temporary_scope(expr_id:hir.ItemLocalId):TempLifetime{
        let self=this
${notes(8,"if","let")}        const s=self.extended_temp_scopes.get(expr_id)
        if(s!==undefined){
            debug("temporary_scope({expr_id:?}) = {s:?} [custom]")?.([expr_id,s])
            return {temp_lifetime:s,backwards_incompatible:None}
        }
${notes(8,"let","(")}        const [scope,backwards_incompatible]=self.default_temporary_scope(new Scope(expr_id,ScopeData.Node))
        return {temp_lifetime:Some(scope),backwards_incompatible}
    }
}
${notes(0)}`;
  }};
}

export function scopeTrees(tokens:Row,resolve:ResolveUse){
  if(!resolve.recordIndex||!["record_scope_parent","default_temporary_scope","ScopeData","span_bug","newtype_index"].every(k=>tokens.includes(k)))return;
  const {index,render}=scopeSyntax(tokens);
  return render(scopeInputs(resolve.recordIndex(),index));
}

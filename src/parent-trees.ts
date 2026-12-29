import {read} from "./choice-head";
import {distinct} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import {parentInputs} from "./parent-inputs";
import type {ResolveUse} from "./use";
import {visitorSource} from "./visitor-source";

// A table and method may share a Rust spelling. Preserve parent(child)
// as the method, and lower the table to parents. Keep both impl blocks
// of the iterator in source order across the intervening record.
function parse(items:Row){
  return {a:read(items,`#[derive(TyEncodable, TyDecodable, StableHash, Debug)]
pub struct @Graph {
    pub parent: DefIdMap<DefId>,
    pub children: DefIdMap<@Children>,
}
impl @Graph {
    pub fn new() -> @Graph {
        @Graph { parent: Default::default(), children: Default::default() }
    }
    #[track_caller]
    pub fn parent(&self, child: DefId) -> DefId {
        *self.parent.get(&child).unwrap_or_else(|| panic!("Failed to get parent for {child:?}"))
    }
}
#[derive(Copy, Clone, PartialEq, Eq, Hash, StableHash, Debug, TyEncodable, TyDecodable)]
pub enum @OverlapMode {
    Stable,
    WithNegative,
    Strict,
}
impl @OverlapMode {
    pub fn get(tcx: TyCtxt<'_>, trait_id: DefId) -> @OverlapMode {
        let with_negative_coherence = tcx.features().with_negative_coherence();
        let @strict_coherence = find_attr!(tcx, trait_id, RustcStrictCoherence(span) => *span);
        if with_negative_coherence {
            if @strict_coherence.is_some() { @OverlapMode::Strict } else { @OverlapMode::WithNegative }
        } else {
            if let Some(span) = @strict_coherence {
                tcx.dcx().emit_err(StrictCoherenceNeedsNegativeCoherence {
                    span: tcx.def_span(trait_id),
                    attr_span: span,
                });
            }
            @OverlapMode::Stable
        }
    }
    pub fn @use_negative_impl(&self) -> bool {
        *self == @OverlapMode::Strict || *self == @OverlapMode::WithNegative
    }
    pub fn @use_implicit_negative(&self) -> bool {
        *self == @OverlapMode::Stable || *self == @OverlapMode::WithNegative
    }
}
#[derive(Default, TyEncodable, TyDecodable, Debug, StableHash)]
pub struct @Children {
    pub non_blanket_impls: FxIndexMap<SimplifiedType, Vec<DefId>>,
    pub blanket_impls: Vec<DefId>,
}
#[derive(Debug, Copy, Clone)]
pub enum @Node {
    Impl(DefId),
    Trait(DefId),
}
impl @Node {
    pub fn @is_from_trait(&self) -> bool {
        matches!(self, @Node::Trait(..))
    }
    pub fn item<'tcx>(&self, tcx: TyCtxt<'tcx>, @trait_item_def_id: DefId) -> Option<ty::AssocItem> {
        match *self {
            @Node::Trait(_) => Some(tcx.associated_item(@trait_item_def_id)),
            @Node::Impl(@impl_def_id) => {
                let id = tcx.impl_item_implementor_ids(@impl_def_id).get(&@trait_item_def_id)?;
                Some(tcx.associated_item(*id))
            }
        }
    }
    pub fn def_id(&self) -> DefId {
        match *self {
            @Node::Impl(did) => did,
            @Node::Trait(did) => did,
        }
    }
}
#[derive(Copy, Clone)]
pub struct @Ancestors<'tcx> {
    tcx: TyCtxt<'tcx>,
    @trait_def_id: DefId,
    specialization_graph: &'tcx @Graph,
    current_source: Option<@Node>,
}
impl Iterator for @Ancestors<'_> {
    type Item = @Node;
    fn next(&mut self) -> Option<@Node> {
        let cur = self.current_source.take();
        if let Some(@Node::Impl(@cur_impl)) = cur {
            let parent = if @cur_impl.is_local() {
                self.specialization_graph.parent(@cur_impl)
            } else {
                self.tcx.impl_parent(@cur_impl).unwrap_or(self.@trait_def_id)
            };
            self.current_source = if parent == self.@trait_def_id {
                Some(@Node::Trait(parent))
            } else {
                Some(@Node::Impl(parent))
            };
        }
        cur
    }
}
#[derive(Debug)]
pub struct @LeafDef {
    pub item: ty::AssocItem,
    pub defining_node: @Node,
    pub finalizing_node: Option<@Node>,
}
impl @LeafDef {
    pub fn @is_final(&self) -> bool {
        self.finalizing_node.is_some()
    }
}
impl<'tcx> @Ancestors<'tcx> {
    pub fn @leaf_def(mut self, tcx: TyCtxt<'tcx>, @trait_item_def_id: DefId) -> Option<@LeafDef> {
        let mut finalizing_node = None;
        self.find_map(|node| {
            if let Some(item) = node.item(tcx, @trait_item_def_id) {
                if finalizing_node.is_none() {
                    let @is_specializable = item.defaultness(tcx).is_default()
                        || tcx.defaultness(node.def_id()).is_default();
                    if !@is_specializable {
                        finalizing_node = Some(node);
                    }
                }
                Some(@LeafDef { item, defining_node: node, finalizing_node })
            } else {
                finalizing_node = Some(node);
                None
            }
        })
    }
}
pub fn @ancestors(
    tcx: TyCtxt<'_>,
    @trait_def_id: DefId,
    @start_from_impl: DefId,
) -> Result<@Ancestors<'_>, ErrorGuaranteed> {
    let specialization_graph = tcx.specialization_graph_of(@trait_def_id)?;
    if let Err(@reported) =
        tcx.type_of(@start_from_impl).instantiate_identity().skip_normalization().error_reported()
    {
        Err(@reported)
    } else {
        Ok(@Ancestors {
            tcx,
            @trait_def_id,
            specialization_graph,
            current_source: Some(@Node::Impl(@start_from_impl)),
        })
    }
}`)};
}

export function parentTrees(tokens:Row,resolve:ResolveUse){
  if(!resolve.recordIndex||!["impl_parent","impl_item_implementor_ids","specialization_graph_of","DefIdMap"].every(k=>tokens.includes(k)))return;
  const {d,a,notes,emit}=visitorSource(tokens,parse);
  distinct([...Object.values(a).map(r=>r[0]),"AncestorsIter","parent","parents","children","is_default","trait_id",
    "current_source","with_negative_coherence","None","Some","Ok","Err","Default","Iterator","ty","find_attr",
    "DefId","DefIdMap","Vec","tcx","span","did","item","node","id","cur","specialization_graph","error","finalizing_node","TyCtxt"]);
  const ctx=resolve.recordIndex(),{api,spec}=parentInputs(ctx,resolve,d,a.Graph[0]);
  return notes(0,"use")+emit`import {find_attr,FxIndexMap,ErrorGuaranteed,DefId,DefIdMap}
from "${api}";
import type {StableHash,TyDecodable,TyEncodable} from "${spec}";
import {
 StrictCoherenceNeedsNegativeCoherence,SimplifiedType,ty,TyCtxt,
 RustcStrictCoherence,Option,Result,Some,None,Ok,Err,eq,Vec,Default,panic,bool,Iterator} from "${api}";

${notes(0,"struct","Graph")}export class @Graph{
${notes(2,"pub","children")}  constructor(public parents:DefIdMap<DefId>,public children:DefIdMap<@Children>){}
${notes(2,"fn","new")}  static new():@Graph{return new @Graph(Default.default(),Default.default())}
${notes(2,"fn","parent")}  parent(child:DefId):DefId{
    return this.parents.get(child).unwrap_or_else(()=>panic("Failed to get parent for {child:?}",child)).clone()
  }
}
${notes(0,"enum","OverlapMode")}export type @OverlapMode=0|1|2;
export namespace @OverlapMode{
 export const Stable=0,WithNegative=1,Strict=2;
${notes(2,"fn","get")}  export function get(tcx:TyCtxt,trait_id:DefId):@OverlapMode{
    let with_negative_coherence=tcx.features().with_negative_coherence();
    let @strict_coherence=find_attr(tcx,trait_id,RustcStrictCoherence);
    if(with_negative_coherence){
      return @strict_coherence!==None?@OverlapMode.Strict:@OverlapMode.WithNegative;
    }else{
      if(@strict_coherence!==None){
        let span=@strict_coherence;
        tcx.dcx().emit_err(StrictCoherenceNeedsNegativeCoherence({
          span:tcx.def_span(trait_id),
          attr_span:span,
        }));
      }
      return @OverlapMode.Stable
    }
  }
${notes(2,"fn","use_negative_impl")}  export function @use_negative_impl(self:@OverlapMode):bool{
    return self===@OverlapMode.Strict||self===@OverlapMode.WithNegative
  }
${notes(2,"fn","use_implicit_negative")}  export function @use_implicit_negative(self:@OverlapMode):bool{
    return self===@OverlapMode.Stable||self===@OverlapMode.WithNegative
  }
}
${notes(0,"struct","Children")}export class @Children{
${notes(1,"pub","non_blanket_impls")} non_blanket_impls=new FxIndexMap<SimplifiedType,Vec<DefId>>();
${notes(1,"pub","blanket_impls")} blanket_impls:Vec<DefId>=[];
}
${notes(0,"enum","Node")}export class @Node{
  constructor(readonly tag:"Impl"|"Trait",readonly did:DefId){}
  static Impl(did:DefId){return new @Node("Impl",did)}
  static Trait(did:DefId){return new @Node("Trait",did)}
${notes(2,"fn","is_from_trait")}  @is_from_trait():bool{return this.tag==="Trait"}
${notes(2,"fn","item")}  item<tcx>(tcx:TyCtxt<tcx>,@trait_item_def_id:DefId):Option<ty.AssocItem>{
    switch(this.tag){
      case "Trait":return Some(tcx.associated_item(@trait_item_def_id));
      case "Impl":{
        let @impl_def_id=this.did;
        let id=tcx.impl_item_implementor_ids(@impl_def_id).get(@trait_item_def_id).value;
        if(id===None)return None;
        return Some(tcx.associated_item(id.clone()))
      }
    }
  }
${notes(2,"fn","def_id")}  def_id():DefId{return this.did}
}
${notes(0,"struct","Ancestors")}class AncestorsIter<tcx> extends Iterator<@Node>{
 constructor(public tcx:TyCtxt<tcx>,public @trait_def_id:DefId,
    public specialization_graph:@Graph,public current_source:Option<@Node>){super()}
${notes(1,"fn","next")} next():Option<@Node>{
   let cur=this.current_source;this.current_source=None;
   if(cur?.tag==="Impl"){
      let @cur_impl=cur.did;
      let parent=@cur_impl.is_local()?
        this.specialization_graph.parent(@cur_impl):
        this.tcx.impl_parent(@cur_impl).unwrap_or(this.@trait_def_id).clone();
      this.current_source=eq(parent,this.@trait_def_id)?Some(@Node.Trait(parent)):Some(@Node.Impl(parent));
   }
   return cur
 }
}
${notes(0,"struct","LeafDef")}export class @LeafDef{
${notes(1,"pub","finalizing_node")} constructor(public item:ty.AssocItem,public defining_node:@Node,public finalizing_node:Option<@Node>){}
${notes(1,"fn","is_final")} @is_final():bool{return this.finalizing_node!==None}
}
export class @Ancestors<tcx> extends AncestorsIter<tcx>{
${notes(1,"fn","leaf_def")} @leaf_def(tcx:TyCtxt<tcx>,@trait_item_def_id:DefId):Option<@LeafDef>{
   let finalizing_node:Option<@Node>=None;
   return this.find_map(node=>{
      let item=node.item(tcx,@trait_item_def_id);
      if(item!==None){
         if(finalizing_node===None){
            let @is_specializable=item.defaultness(tcx).is_default()||
                tcx.defaultness(node.def_id()).is_default();
            if(!@is_specializable){
               finalizing_node=Some(node);
            }
         }
         return Some(new @LeafDef(item,node,finalizing_node))
      }else{
${notes(9,"finalizing_node","=","Some","(","node",")",";","None")}         finalizing_node=Some(node);
         return None;
      }
   })
 }
}
${notes(0,"fn","ancestors")}export function @ancestors(tcx:TyCtxt,@trait_def_id:DefId,@start_from_impl:DefId):Result<@Ancestors<unknown>,ErrorGuaranteed>{
 const {value:specialization_graph,error}=tcx.specialization_graph_of(@trait_def_id);
 if(error)return Err(error);
 let {error:@reported}=tcx.type_of(@start_from_impl).instantiate_identity().skip_normalization().error_reported();
 if(@reported){
   return Err(@reported)
 }else{
   return Ok(new @Ancestors(tcx,@trait_def_id,specialization_graph,Some(@Node.Impl(@start_from_impl))))
 }
}${notes(0)}`+"\n";
}

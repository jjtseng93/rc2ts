// HIR query pairs with ordered guarded matches, parent fallback, and
// promotion checks that become active only under cfg!(debug_assertions).
import {read} from "./choice-head";
import {functionPolicyInputs} from "./function-policy-inputs";
import type {Row} from "./item-syntax";
import {stringToken} from "./record-code";
import {typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";
import {visitorSource} from "./visitor-source";

function parse(row:Row){
  const a=read(row,`
    fn @policy(@cx:TyCtxt<'_>,@id:LocalDefId)->Constness{
      let @node=@cx.hir_node_by_def_id(@id);
      match @node{
        Node::Ctor(VariantData::Tuple(..))=>Constness::Const{always:false},
        Node::ForeignItem(@foreign) if let ForeignItemKind::Fn(..)=@foreign.kind=>{Constness::NotConst}
        Node::Expr(@expr) if let ExprKind::Closure(@closure)=@expr.kind=>{
          if let Constness::Const{..}=@closure.constness&&@cx.hir_body_const_context(@cx.local_parent(@id)).is_none(){
            @cx.dcx().span_err(@cx.def_span(@id),@@error);
            return Constness::NotConst;
          }
          @closure.constness
        },
        Node::Item(@item) if let ItemKind::Impl(@implementation)=@item.kind=>@implementation.constness,
        Node::Item(Item{kind:ItemKind::Fn{sig,..},..})=>sig.header.constness,
        Node::ImplItem(ImplItem{impl_kind:ImplItemImplKind::Trait{..},kind:ImplItemKind::Fn(..),..})
          =>@cx.impl_trait_header(@cx.local_parent(@id)).constness,
        Node::ImplItem(ImplItem{impl_kind:ImplItemImplKind::Inherent{..},kind:ImplItemKind::Fn(@sig,_),..})=>{
          match @sig.header.constness{
            Constness::Const{always}=>Constness::Const{always},
            Constness::NotConst=>@cx.constness(@cx.local_parent(@id)),
          }
        }
        Node::TraitItem(@ti @@at TraitItem{kind:TraitItemKind::Fn(..),..})=>{
          if find_attr!@@attr{Constness::NotConst}else{@cx.trait_def(@cx.local_parent(@id)).constness}
        }
        _=>{@cx.dcx().span_bug(@cx.def_span(@id),format!(@@bug,@cx.def_kind(@id)))}
      }
    }
    fn @promote(@cx:TyCtxt<'_>,@id:DefId)->bool{
      @cx.is_const_fn(@id)&&match @cx.lookup_const_stability(@id){
        Some(@stab)=>{
          if cfg!(debug_assertions)&&@stab.promotable{
            let @sig=@cx.fn_sig(@id);
            assert!(@sig.skip_binder().safety().is_safe(),@@panic,);
          }
          @stab.promotable
        }
        None=>false,
      }
    }
    pub fn @provide(@table:&mut Providers){*@table=Providers{@policy,@promote,..*@table};}`);
  const reserved=new Set(["find_attr","assert","format","Node","Item","ImplItem","TraitItem","DefId","LocalDefId",
    "Constness","ExprKind","ForeignItemKind","ImplItemImplKind","ImplItemKind","ItemKind","TraitItemKind",
    "VariantData","TyCtxt","Providers","RustcNonConstTraitMethod","cfg","Object","TypeError","impl_kind","kind","always"]);
  for(const [k,[word]] of Object.entries(a)){
    if(["attr","at","error","panic","bug"].includes(k))continue;
    const name=typeName(word);
    need(!reserved.has(name),"shadowed function query binding");
    reserved.add(name);
  }
  const error=stringToken(a.error[0]),panic=stringToken(a.panic[0]),bug=stringToken(a.bug[0]);
  const pretty="{"+a.node[0]+":#?}";
  need(a.at[0]==="@"&&error!==undefined&&panic!==undefined&&!/[{}]/.test(panic)&&bug&&
    bug.includes(pretty)&&bug.indexOf("{:?}")>bug.indexOf(pretty)&&!/[{}]/.test(bug.replace(pretty,"").replace("{:?}","")),
    "function query messages");
  return {a,error,panic,bug};
}

export function functionPolicy(tokens:Row,get:()=>RecordIndex,debug:boolean){
  if(!["Constness","ImplItemImplKind","hir_body_const_context","lookup_const_stability","RustcNonConstTraitMethod"].every(t=>tokens.includes(t)))return;
  const {a,d,notes,emit,error,panic,bug}=visitorSource(tokens,parse);
  const input=functionPolicyInputs(get(),d,a);
  return `import { assert, find_attr } from "@rc2ts/compat";
import { format_debug_pair as format } from "@rc2ts/host";
import {
    DefId, LocalDefId, Constness, ExprKind, ForeignItemKind, ImplItem, ImplItemImplKind,
    ImplItemKind, Item, ItemKind, Node, TraitItem, TraitItemKind, VariantData,
    Providers, TyCtxt, RustcNonConstTraitMethod
} from ${JSON.stringify(input)};

const cfg = { debug_assertions: ${debug} };

`+emit`${notes(0,"fn")}function @policy(@cx: TyCtxt, @id: LocalDefId): Constness {
    let @node = @cx.hir_node_by_def_id(@id);

    switch (@node.tag) {
        case Node.Ctor:
            if (@node.data.tag === VariantData.Tuple) return {tag: "Const", always: false};
            break;
        case Node.ForeignItem:
            if (@node.foreign_item.kind.tag === ForeignItemKind.Fn) {
${notes(16,"Constness","::","NotConst")}                return {tag: "NotConst"};
            }
            break;
        case Node.Expr:
            if (@node.e.kind.tag === ExprKind.Closure && "c" in @node.e.kind) {
                let @closure = @node.e.kind.c;
                if (@closure.constness.tag === "Const" && @cx.hir_body_const_context(@cx.local_parent(@id)) === null) {
                    @cx.dcx().span_err(@cx.def_span(@id), ${JSON.stringify(error)});
                    return {tag: "NotConst"};
                }
                return @closure.constness;
            }
            break;
${notes(8,"Node","::","Item")}        case Node.Item: {
            let @item: Item = @node.item;
            if (@item.kind.tag === ItemKind.Impl && "impl_" in @item.kind) return @item.kind.impl_.constness;
            if (@item.kind.tag === ItemKind.Fn && "sig" in @item.kind) return @item.kind.sig.header.constness;
            break;
        }
        case Node.ImplItem: {
            let {impl_kind, kind}: ImplItem = @node.impl_item;
            if (impl_kind.tag === ImplItemImplKind.Trait && kind.tag === ImplItemKind.Fn)
                return @cx.impl_trait_header(@cx.local_parent(@id)).constness;
            if (impl_kind.tag === ImplItemImplKind.Inherent && kind.tag === ImplItemKind.Fn) {
                let @sig = kind.sig;
                switch (@sig.header.constness.tag) {
                    case "Const": {
                        if (!("always" in @sig.header.constness)) throw TypeError();
                        let {always} = @sig.header.constness;
                        return {tag: "Const", always};
                    }
${notes(20,"Constness","::","NotConst")}                    case "NotConst": return @cx.constness(@cx.local_parent(@id));
                }
            }
            break;
        }
        case Node.TraitItem: {
            let @ti: TraitItem = @node.trait_item;
            if (@ti.kind.tag === TraitItemKind.Fn) {
                if (find_attr(@cx, @ti.hir_id(), RustcNonConstTraitMethod)) {
                    return {tag: "NotConst"};
                } else {
                    return @cx.trait_def(@cx.local_parent(@id)).constness;
                }
            }
        }
    }
    return @cx.dcx().span_bug(
        @cx.def_span(@id),
        format(${JSON.stringify(bug)}, @node, @cx.def_kind(@id))
    );
}

function @promote(@cx: TyCtxt, @id: DefId): boolean {
    if (!@cx.is_const_fn(@id)) return false;
    let @stab = @cx.lookup_const_stability(@id);
    if (@stab !== null) {
        if (cfg.debug_assertions && @stab.promotable) {
            let @sig = @cx.fn_sig(@id);
            assert(
                @sig.skip_binder().safety().is_safe(),
                ${JSON.stringify(panic)},
${notes(16,")",";","}")}            );
        }
        return @stab.promotable;
    }
    return false;
}

export function @provide(@table: Providers) {
    Object.assign(@table, { @policy, @promote });
}
${notes(0)}`;
}

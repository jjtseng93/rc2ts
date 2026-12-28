import {functionExpansion} from "./attr-fn";
import {streamExpansion} from "./attr-stream";
import {attrBuilder} from "./attr-builder";
import {accessExpansion} from "./attr-access";
import {bodyExpansion} from "./attr-body";
// Attribute expansions that select a mutable AST field and replace its
// contents with paths collected from a list of meta items.
import {definition,sections,distinct} from "./expansion-bridge";
import {selectField} from "./attr-match";
import {top} from "./fragment";
import type {Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {stringToken} from "./record-code";
import type {RecordIndex} from "./record-index";
import {requireShape,shape,type Capture} from "./record-repetitions";
import {need} from "./traversal-model";

export function attrExpansion(input:Row,index:(()=>RecordIndex)|undefined){
  if(index&&input.includes("AttrProcMacro")&&input.includes("FnOnce")&&input.includes("TokenTree"))return streamExpansion(input,index());
  if(!index||!input.includes("Annotatable"))return;
  if(input.includes("NormalAttr")&&input.includes("item_fn")&&input.includes("stmt_item"))return functionExpansion(input,index());
  if(input.includes("item_const_underscore")&&input.includes("fn_decl"))return attrBuilder(input,index());
  if(input.includes("attr_nested")&&input.includes("expr_block"))return bodyExpansion(input,index());
  if(!input.includes("meta_item_list"))return;
  if(input.includes("MultiItemModifier")&&input.includes("validate_attr"))return accessExpansion(input,index());
  const r=sections(input);
  if(r.items.length!==1||!shape(r.imports,"use rustc_ast::{DUMMY_NODE_ID,ast};use rustc_expand::base::{Annotatable,ExtCtxt};use rustc_span::Span;"))return;
  const s=index().scope;
  const base=definition(s,"Annotatable","enum","rustc_expand::base");
  definition(s,"ExtCtxt","struct",base.id);
  definition(s,"Span","struct","rustc_span::span_encoding");
  const ids=definition(s,"DUMMY_NODE_ID","const","rustc_ast::node_id");
  const ast=definition(s,"ast::MetaItem","struct","rustc_ast::ast");
  definition(s,"ast::MetaItemInner","enum",ast.id);
  const diag=definition(s,"rustc_errors::DiagCtxtHandle","struct","rustc_errors");
  signature(diag,"pub fn span_err(self,span:impl Into<MultiSpan>,msg:impl Into<DiagMessage>,)->ErrorGuaranteed");
  signature(base,"pub fn dcx(&self)->DiagCtxtHandle<'a>");
  signature(ids,"pub const DUMMY_NODE_ID:NodeId=NodeId::MAX;");
  signature(ast,"pub type AssocItem=Item<AssocItemKind>;");
  signature(ast,"pub kind:StmtKind,");
  signature(ast,"MetaItem(MetaItem),");
  const attr=ast.parent?.()?.child("attr");
  signature(attr,"pub fn meta_item_list(&self)->Option<&[MetaItemInner]>");
  signature(attr,"pub fn is_word(&self)->bool{matches!(self.kind,MetaItemKind::Word)}");
  signature(attr,"pub fn span(&self)->Span{match self{MetaItemInner::MetaItem(item)=>item.span,MetaItemInner::Lit(lit)=>lit.span,}}");
  need(s.prelude("Some")&&s.prelude("None")&&s.prelude("Vec")&&s.prelude("Clone"),"attribute prelude");
  const [{body,docs,comments}]=r.items;
  const open=top(body,"{"),start=top(body,"=",open+1),end=top(body,";",start+1);
  const a:Capture=Object.create(null);
  requireShape(body.slice(0,start+1),"pub(crate) fn @entry(@cx:&mut ExtCtxt<'_>,@sp:Span,@meta:&ast::MetaItem,mut @item:Annotatable,)->Vec<Annotatable>{let @out=",a);
  const selected=selectField(base,ast,body.slice(start+1,end),a.item);
  const messages:Row=[];
  const tail=body.slice(end+1).map(t=>{
    const text=stringToken(t);
    if(text===undefined)return t;
    messages.push(JSON.stringify(text));
    return '"$'+(messages.length-1)+'"';
  });
  requireShape(tail,'let Some(@list)=@meta.meta_item_list()else{@cx.dcx().span_err(@meta.span,"$0");return vec![@item];};'+
    'if let Some(@out)=@out{*@out=Some(@list.iter().filter_map(|@x|match @x{'+
    'ast::MetaItemInner::MetaItem(@inner)if @inner.is_word()=>{Some((DUMMY_NODE_ID,@inner.path.clone()))}'+
    '_=>{@cx.dcx().span_err(@x.span(),"$1");None}}).collect(),);'+
    '}else{@cx.dcx().span_err(@meta.span,"$2",);}vec![@item]}',a);
  const {entry,cx,sp,meta,item,out,list,x,inner}=a;
  const imports=["DUMMY_NODE_ID","Annotatable","ExtCtxt","Span","MetaItem","Some","None","Vec","Pair"];
  distinct([...imports,entry,cx,sp,meta,item,out,list,x]);
  distinct([...imports,cx,x,inner]);
  need(messages.length===3,"attribute diagnostics");
  return [...r.header,
    'import { DUMMY_NODE_ID, Annotatable, AttrCtxt as ExtCtxt, Span, MetaItem, Some, None, Vec, Pair } from "@rc2ts/expand";',
    "",...docs,
    "export function "+entry+"("+cx+": ExtCtxt, "+sp+": Span, "+meta+": MetaItem, "+item+": Annotatable): Vec<Annotatable> {",
    ...comments.map(c=>"    "+c),
    "    let "+out+" = "+selected+";",
    "    let "+list+" = "+meta+".meta_item_list();",
    "    if (!"+list+") {",
    "        "+cx+".dcx().span_err("+meta+".span, "+messages[0]+");",
    "        return ["+item+"];",
    "    }",
    "    if ("+out+") {",
    "        "+out+".value = Some("+list+".iter().filter_map("+x+" => {",
    '            if ('+x+'.tag === "MetaItem") {',
    "                let "+inner+" = "+x+".meta_item;",
    "                if ("+inner+".is_word()) return Some(new Pair(DUMMY_NODE_ID, "+inner+".path.clone()));",
    "            }",
    "            "+cx+".dcx().span_err("+x+".span(), "+messages[1]+");",
    "            return None;",
    "        }).collect());",
    "    } else {",
    "        "+cx+".dcx().span_err("+meta+".span, "+messages[2]+");",
    "    }",
    "    return ["+item+"];","}",...r.footer,""].join("\n");
}

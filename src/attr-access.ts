// Resolve a path through the caller-owned expansion context. The resolver
// may request a retry and only the compiler's force mode turns it into a
// diagnostic. Check the template and symbol before selecting a validator.
import {validation} from "./attr-template";
import {definition,distinct,sections} from "./expansion-bridge";
import {parts,type Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {MethodSyntax} from "./method-syntax";
import {stringToken} from "./record-code";
import {typeName} from "./record-fields";
import {attributes,type RecordIndex,type RecordScope} from "./record-index";
import {requireShape,shape,type Capture} from "./record-repetitions";
import {need} from "./traversal-model";
import {substitute} from "./visitor-walker";

const quote=(v:string)=>JSON.stringify(v);
function diagnostic(s:RecordScope,a:Capture){
  function decl(name:string,kind:string){
    const b=s.find(["diagnostics",name]),d=b?.owner.source().items.get(name);
    need(b?.name===name&&b.kind===kind&&d&&d.attrs.some(t=>shape(t,"derive(Diagnostic)")),"diagnostic input "+name);
    return d;
  }
  function message(attrs:Row[]){
    const row=attrs.find(t=>t[0]==="diag");
    const value=row&&row.length===4&&row[1]==="("&&row[3]===")"?stringToken(row[2]):undefined;
    need(value!==undefined&&!/[{}]/.test(value),"span diagnostic");
    return quote(value);
  }
  const invalid=decl(a.invalid,"enum"),other=decl(a.other,"struct"),messages=new Map<string,string>();
  for(const row of parts(invalid.row.slice(invalid.start+3,-1))){
    const {attrs,end}=attributes(row),name=typeName(row[end]);
    requireShape(row.slice(end+1),"(#[primary_span] Span)",{});
    messages.set(name,message(attrs));
  }
  requireShape(other.row.slice(other.start+2),"{#[primary_span] pub(crate) span:Span,}",{});
  const variants=[a.zero,a.many,a.lit,a.args];
  need(variants.every(k=>messages.has(k)),"missing span diagnostic");
  return [
    "export const diagnostics = {",
    "    "+a.invalid+": {",
    ...[...new Set(variants)].map(k=>"        "+k+": (span: Span) => host.primary_span(span, "+messages.get(k)+"),"),
    "    },",
    "    "+a.other+": ({span}: {span: Span}) => host.primary_span(span, "+message(other.attrs)+"),",
    "};"
  ];
}
function imports(ctx:RecordIndex,a:Capture){
  const s=ctx.scope,base=definition(s,"ExtCtxt","struct","rustc_expand::base");
  for(const [name,kind] of [["MultiItemModifier","trait"],["Annotatable","enum"],["ExpandResult","enum"],["Indeterminate","struct"]])
    definition(s,name,kind,base.id);
  definition(s,"Span","struct","rustc_span::span_encoding");
  const ast=definition(s,"ast::MetaItem","struct","rustc_ast::ast");
  definition(s,"ast::Path","struct",ast.id);
  definition(s,"ast::AttrStyle","enum",ast.id);
  signature(base,"pub struct Indeterminate;");
  signature(base,"pub trait MultiItemModifier{fn expand(&self,ecx:&mut ExtCtxt<'_>,span:Span,meta_item:&ast::MetaItem,item:Annotatable,is_derive_const:bool,)->ExpandResult<Vec<Annotatable>,Annotatable>;");
  signature(base,"pub fn dcx(&self)->DiagCtxtHandle<'a>");
  signature(base,"pub sess:&'a Session,");
  signature(base,"pub resolver:&'a mut dyn ResolverExpand,");
  signature(base,"pub current_expansion:ExpansionData,");
  signature(base,"pub struct ExpansionData{pub id:LocalExpnId,");
  signature(base,"pub force_mode:bool,");
  signature(base,"fn "+a.resolve+"(&mut self,expn_id:LocalExpnId,path:&ast::Path,)->Result<bool,Indeterminate>;");
  const session=base.find(["Session"])?.owner;
  signature(session,"pub psess:ParseSess,");
  const v=s.find(["validate_attr",a.check]),value=s.find(["sym",a.key])?.symbolValue;
  need(v?.name===a.check&&v.kind==="fn"&&value!==undefined&&v.owner.find(["sym",a.key])?.symbolValue===value,"static attribute validator");
  need(s.find(["AttributeTemplate"])?.owner===v.owner.find(["AttributeTemplate"])?.owner
    &&session?.find(["ParseSess"])?.owner===v.owner.find(["ParseSess"])?.owner,"attribute template inputs");
  need(["Default","Some","None","Option","Vec","Ok","Err","vec"].every(k=>s.prelude(k))&&!s.macro(["vec"]),"modifier prelude");
  const {inputs,spec}=validation(ctx,v.owner,a.check,value);
  return ctx.provide(s,"imports",[
    'import { diagnostics as host, type Annotatable, type ExpandResult, type Span } from "@rc2ts/expand";',
    'import type { Result } from "@rc2ts/compat";',
    'import type { ast, ParseSess } from '+quote(inputs)+';',
    'export { ast, type AttributeTemplate } from '+quote(inputs)+';',
    'export * as validate_attr from '+quote(spec)+';',
    'export { type Annotatable, ExpandResult, type Span } from "@rc2ts/expand";',
    'export { Option, Some, None, Vec } from "@rc2ts/compat";',
    'export const sym = { '+a.key+': '+quote(value)+' } as const;',
    'export const Indeterminate = "Indeterminate";',
    'export interface MultiItemModifier {',
    '    expand(ecx: ExtCtxt, span: Span, meta_item: ast.MetaItem, item: Annotatable, is_derive_const: boolean): ExpandResult<Annotatable[], Annotatable>;',
    '}',
    'export interface ExtCtxt {',
    '    sess: { psess: ParseSess };',
    '    current_expansion: { id: number };',
    '    resolver: { '+a.resolve+'(id: number, path: ast.Path): Result<boolean, typeof Indeterminate> };',
    '    force_mode: boolean;',
    '    dcx(): { emit_err(d: {span: Span; message: string}): unknown };',
    '}',
    ...diagnostic(s,a),""
  ].join("\n"));
}

function singlePath(row:Row,a:Capture){
  requireShape(row,`fn @helper<'a>(@cx:&ExtCtxt<'_>,@mi:&'a ast::MetaItem)->Option<&'a ast::Path>{
    use diagnostics::@invalid::*;
    match @mi.meta_item_list(){
      None=>{}
      Some([])=>{@cx.dcx().emit_err(@zero(@mi.span));}
      Some([_,..,@last])=>{@cx.dcx().emit_err(@many(@last.span()));}
      Some([@inner])=>match @inner.meta_item(){
        None=>{@cx.dcx().emit_err(@lit(@inner.span()));}
        Some(@pathItem)=>{
          if !@pathItem.is_word(){@cx.dcx().emit_err(@args(@pathItem.span));}
          return Some(&@pathItem.path);
        }
      },
    }
    None
  }`,a);
  distinct([a.cx,a.mi,a.inner,a.last,"list",a.zero,a.many,a.lit,a.args]);
  distinct([a.cx,a.inner,a.pathItem]);
  return substitute(`function @helper(@cx: ExtCtxt, @mi: ast.MetaItem): Option<ast.Path> {
    let { @zero, @many, @lit, @args } = diagnostics.@invalid;
    let list = @mi.meta_item_list();
    if (list !== None) {
        if (list.length === 0) {
            @cx.dcx().emit_err(@zero(@mi.span));
        } else if (list.length > 1) {
            let @last = list[list.length - 1];
            @cx.dcx().emit_err(@many(@last.span()));
        } else {
            let [@inner] = list;
            let @pathItem = @inner.meta_item();
            if (!@pathItem) @cx.dcx().emit_err(@lit(@inner.span()));
            else {
                if (!@pathItem.is_word()) @cx.dcx().emit_err(@args(@pathItem.span));
                return Some(@pathItem.path);
            }
        }
    }
    return None;
}`,a);
}
function modifier(row:Row,a:Capture){
  const list=row.indexOf("[");
  need(list>0,"template list");
  requireShape(row.slice(0,list),`impl MultiItemModifier for @owner{
    fn expand(&self,@context:&mut ExtCtxt<'_>,@span:Span,@meta:&ast::MetaItem,@item:Annotatable,@derive:bool,)->ExpandResult<Vec<Annotatable>,Annotatable>{
      let @template=AttributeTemplate{list:Some(&`,a);
  const cursor=new MethodSyntax(row.slice(list));
  const args=parts(cursor.group("[")).map(t=>{
    const text=t.length===1?stringToken(t[0]):undefined;
    need(text!==undefined,"template literal");
    return quote(text);
  });
  requireShape(cursor.rest(),`) ,..Default::default()};
    validate_attr::@check(&@context.sess.psess,@meta,ast::AttrStyle::Outer,sym::@key,@template,true,);
    let Some(@path)=@helper(@context,@meta)else{return ExpandResult::Ready(Vec::new());};
    match @context.resolver.@resolve(@context.current_expansion.id,@path){
      Ok(true)=>ExpandResult::Ready(vec![@item]),
      Ok(false)=>ExpandResult::Ready(Vec::new()),
      Err(Indeterminate) if @context.force_mode=>{
        @context.dcx().emit_err(diagnostics::@other{@span});
        ExpandResult::Ready(vec![@item])
      }
      Err(Indeterminate)=>ExpandResult::Retry(@item),
    }
  }}`,a);
  distinct([a.context,a.span,a.meta,a.item,a.derive,a.template,a.path,"match",a.helper]);
  need(a.span==="span","diagnostic field");
  return substitute(`export class @owner implements MultiItemModifier {
    expand(@context: ExtCtxt, @span: Span, @meta: ast.MetaItem, @item: Annotatable, @derive: boolean): ExpandResult<Vec<Annotatable>, Annotatable> {
        let @template: AttributeTemplate = { list: Some([$values]), word: false, one_of: [], name_value_str: null, docs: null };
        validate_attr.@check(@context.sess.psess, @meta, ast.AttrStyle.Outer, sym.@key, @template, true);

        let @path = @helper(@context, @meta);
        if (!@path) return ExpandResult.Ready(Vec.new());
        let match = @context.resolver.@resolve(@context.current_expansion.id, @path);
        if (match.ok && match.value) return ExpandResult.Ready([@item]);
        if (match.ok) return ExpandResult.Ready(Vec.new());
        if (match.error === Indeterminate && @context.force_mode) {
            @context.dcx().emit_err(diagnostics.@other({ @span }));
            return ExpandResult.Ready([@item]);
        }
        if (match.error === Indeterminate) return ExpandResult.Retry(@item);
        throw TypeError();
    }
}`,a).replace("$values",()=>args.join(", "));
}
export function accessExpansion(input:Row,ctx:RecordIndex){
  const r=sections(input),a:Capture=Object.create(null);
  need(r.items.length===3,"modifier items");
  requireShape(r.imports,`use rustc_ast as ast;
    use rustc_attr_parsing::{AttributeTemplate,validate_attr};
    use rustc_expand::base::{Annotatable,ExpandResult,ExtCtxt,Indeterminate,MultiItemModifier};
    use rustc_span::{Span,sym};
    use crate::diagnostics;`,a);
  requireShape(r.items[0].body,"pub(crate) struct @owner;",a);
  const first=singlePath(r.items[1].body,a),second=modifier(r.items[2].body,a),spec=imports(ctx,a);
  const names=["ast","AttributeTemplate","validate_attr","Annotatable","ExpandResult","ExtCtxt","Indeterminate","MultiItemModifier",
    "Span","sym","diagnostics","Vec","Some","None","Option"];
  distinct([...names,a.owner,a.helper]);
  const notes=(i:number)=>[...r.items[i].docs,...r.items[i].comments];
  return [...r.header,'import { '+names.join(", ")+' } from '+quote(spec)+';',"",
    ...notes(1),first,"",...notes(0),...notes(2),second,...r.footer,""].join("\n");
}

// Specialize attribute validation for callers that supply a known symbol.
// The warning set comes from the selected Rust matches! predicate. An
// unresolved input or one reaching dyn_buffer_lint needs the full callback
// translation, so it cannot use this error-only projection.
import {validationContracts} from "./attr-template-model";
import {parts,type Row} from "./item-syntax";
import {MethodSyntax} from "./method-syntax";
import {indent,stringToken} from "./record-code";
import {typeName} from "./record-fields";
import type {RecordIndex,RecordScope} from "./record-index";
import {requireShape,shape,type Capture} from "./record-repetitions";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";
import {substitute} from "./visitor-walker";

function string(lit:string){
  const text=stringToken(lit);need(text!==undefined,"expected static text");return text;
}
export function formatted(lit:string,params:Row){
  const text=string(lit);
  need(!/[{}]/.test(text.replace(/\{\w+\}/g,"")),"unsupported interpolation");
  const value=text.replaceAll("\\","\\\\").replaceAll("`","\\`").replaceAll("$","\\$").replace(/\{(\w+)\}/g,(_,id)=>{
    need(params.includes(id),"unknown formatting argument");return "${"+id+"}";
  });
  return "`"+value+"`";
}
function compatibility(row:Row){
  const a:Capture={};
  requireShape(row,`fn @predicate(@template:&AttributeTemplate,@meta:&ast::MetaItemKind)->bool{
    let @single=|@items:&[MetaItemInner]| match @items{
      [@item]=>@item.is_word()&&@template.one_of.iter().any(|&@word|@item.has_name(@word)),
      _=>false,
    };
    match @meta{
      MetaItemKind::Word=>@template.word,
      MetaItemKind::List(@items)=>@template.list.is_some()||@single(@items),
      MetaItemKind::NameValue(@lit) if @lit.kind.is_str()=>@template.name_value_str.is_some(),
      MetaItemKind::NameValue(..)=>false,
    }
  }`,a);
  return substitute(`function @predicate(@template: AttributeTemplate, @meta: ast.MetaItemKind): boolean {
    let @single = (@items: MetaItemInner[]) => {
        if (@items.length === 1) {
            let [@item] = @items;
            return @item.is_word() && @template.one_of.some(@word => @item.has_name(@word));
        }
        return false;
    };
    switch (@meta.tag) {
        case "Word": return @template.word;
        case "List": return Option(@template.list).is_some() || @single(@meta.items);
        case "NameValue": return @meta.lit.kind.is_str() && Option(@template.name_value_str).is_some();
    }
}`,a);
}

function validate(row:Row,a:Capture){
  requireShape(row,`pub fn @check(@psess:&ParseSess,@meta:&MetaItem,@style:ast::AttrStyle,@name:Symbol,@template:AttributeTemplate,@deny:bool,){
    if !@predicate(&@template,&@meta.kind){@emit(@psess,@style,@meta.span,@name,@template);}
    if @deny&&let Safety::Unsafe(@unsafeSpan)=@meta.unsafety{
      @psess.dcx().emit_err(errors::InvalidAttrUnsafe{span:@unsafeSpan,name:AttrPath::from_ast(&@meta.path,identity),});
    }
  }`,a);
  return substitute(`export function @check(@psess: ParseSess, @meta: MetaItem, @style: ast.AttrStyle, @name: Symbol, @template: AttributeTemplate, @deny: boolean) {
    if (!@predicate(@template, @meta.kind)) {
        @emit(@psess, @style, @meta.span, @name, @template);
    }
    if (@deny && @meta.unsafety.tag === "Unsafe") {
        let { span: @unsafeSpan } = @meta.unsafety;
        @psess.dcx().emit_err(record<errors.InvalidAttrUnsafe>({
            tag: "InvalidAttrUnsafe", span: @unsafeSpan, name: AttrPath.from_ast(@meta.path, identity),
        }));
    }
}`,a);
}

function malformed(row:Row,a:Capture,s:RecordScope,constant:string){
  const c=new MethodSyntax(row);
  c.need("pub","fn",a.emit);
  requireShape(c.group("("),"@psess:&ParseSess,@style:ast::AttrStyle,@span:Span,@name:Symbol,@template:AttributeTemplate,",a);
  c.need("{","let");a.warn=typeName(c.take());c.need("=","|",a.name,"|","matches","!");
  const args=parts(c.group("("),true);
  need(args.length===2&&shape(args[0],a.name)&&s.prelude("matches")&&!s.macro(["matches"]),"symbol predicate");
  const guard=new MethodSyntax(args[1]),symbols=new Map<string,string>();
  do{
    guard.need("sym","::");const key=typeName(guard.take()),value=s.find(["sym",key])?.symbolValue;
    need(value!==undefined&&value!==constant,"unresolved or reachable warning arm "+key);
    symbols.set(key,value);
  }while(guard.accept("|"));
  guard.done();c.need(";","let");a.msg=typeName(c.take());c.need("=","format","!","(");
  const message=formatted(c.take(),[a.name]);c.need(")",";","let","mut");a.values=typeName(c.take());
  c.need("=","vec","!","[","]",";","let");a.inner=typeName(c.take());
  c.need("=","if",a.style,"==","ast","::","AttrStyle","::","Inner","{");const yes=string(c.take());
  c.need("}","else","{");const no=string(c.take());c.need("}",";");
  const lines:Row=[];
  // Keep the original order when a template has several alternative forms.
  while(!c.accept("if",a.values,".","len","(",")",">")){
    if(c.accept("if",a.template,".","word","{")){
      c.need(a.values,".","push","(","format","!","(");
      lines.push("if ("+a.template+".word) "+a.values+".push("+formatted(c.take(),[a.inner,a.name])+");");
      c.need(")",")",";","}");
    }else if(c.accept("if","let","Some","(")){
      const id=typeName(c.take());c.need(")","=",a.template,".");
      const field=c.take();need(field==="list"||field==="name_value_str","template values");
      c.need("{","for",id,"in",id,"{",a.values,".","push","(","format","!","(");
      const value=formatted(c.take(),[a.inner,a.name,id]);
      c.need(")",")",";","}","}");
      lines.push("if ("+a.template+"."+field+") {","    for (const "+id+" of "+a.template+"."+field+") "+a.values+".push("+value+");","}");
    }else{
      c.need(a.values,".","extend","(",a.template,".","one_of",".","iter","(",")",".","map","(","|","&");
      const id=typeName(c.take());c.need("|","format","!","(");const value=formatted(c.take(),[a.inner,a.name,id]);
      c.need(")",")",")",";");
      lines.push("for (const "+id+" of "+a.template+".one_of) "+a.values+".push("+value+");");
    }
  }
  const limit=c.take();need(/^\d+$/.test(limit)&&Number.isSafeInteger(Number(limit)),"suggestion limit");
  c.need("{",a.values,".","clear","(",")",";","}","if",a.warn,"(",a.name,")");
  // Proven unreachable for this invocation. The entire original function,
  // including the unused arm, is included in the projection score.
  c.group("{");c.need("else","{",a.values,".","sort","(",")",";","let","mut");
  a.err=typeName(c.take());c.need("=",a.psess,".","dcx","(",")",".","struct_span_err","(",a.span,",",a.msg,")",".","with_span_suggestions",
    "(",a.span,",","if",a.values,".","len","(",")","==","1","{");
  const single=string(c.take());c.need("}","else","{");const many=string(c.take());
  c.need("}",",",a.values,",","Applicability","::","HasPlaceholders",",",")",";","if","let","Some","(");
  a.link=typeName(c.take());c.need(")","=",a.template,".","docs","{",a.err,".","note","(","format","!","(");
  const note=formatted(c.take(),[a.link]);c.need(")",")",";","}",a.err,".","emit","(",")",";","}","}");c.done();
  const keys=[...symbols.keys()].map(k=>"sym."+k).join(", ");
  const code=[
    substitute("function @emit(@psess: ParseSess, @style: ast.AttrStyle, @span: Span, @name: Symbol, @template: AttributeTemplate) {",a),
    substitute("    let @warn = (@name: Symbol) => matches(@name, "+keys+");",a),
    "    let "+a.msg+" = "+message+";",
    substitute("    let @values: string[] = [];",a),
    substitute("    let @inner = @style === ast.AttrStyle.Inner ? ",a)+JSON.stringify(yes)+" : "+JSON.stringify(no)+";",
    indent(lines.join("\n")),
    substitute("    if (@values.length > "+limit+") @values.length = 0;",a),
    substitute("    if (@warn(@name)) throw TypeError(\"unexpected warning\");",a),
    "    else {",
    substitute("        @values.sort(utf8_compare);",a),
    substitute("        let @err = @psess.dcx().struct_span_err(@span, @msg).with_span_suggestions(",a),
    substitute("            @span, @values.length === 1 ? ",a)+JSON.stringify(single)+" : "+JSON.stringify(many)+",",
    substitute("            @values, Applicability.HasPlaceholders,",a),
    "        );",
    substitute("        let @link = @template.docs;",a),
    substitute("        if (@link !== null) @err.note(",a)+note+");",
    substitute("        @err.emit();",a),
    "    }","}"
  ].join("\n");
  return {symbols,code};
}

export function validation(ctx:RecordIndex,s:RecordScope,check:string,constant:string){
  const a:Capture={check},items=s.source().items;
  const checked=items.get(check);
  need(checked&&checked.vis==="pub"&&s.local,"validation entry");
  const entry=validate(checked.row,a);
  const helper=items.get(a.predicate),error=items.get(a.emit);
  need(helper&&error&&["Some","format","vec"].every(id=>s.prelude(id)&&!s.macro([id]))&&
    ["std::convert::identity","core::convert::identity"].includes(s.find(["identity"])?.external??""),"attribute validation dependencies");
  const comp=compatibility(helper.row),mal=malformed(error.row,a,s,constant);
  const inputs=validationContracts(ctx,s,mal.symbols);
  const imports=`use std::convert::identity;
use rustc_ast::{self as ast,MetaItem,MetaItemInner,MetaItemKind,Safety};
use rustc_attr_ir::AttrPath;
use rustc_errors::Applicability;
use rustc_session::parse::ParseSess;
use rustc_span::{Span,Symbol,sym};
use crate::{AttributeTemplate,diagnostics as errors};`;
  const source=[imports,...helper.row,...checked.row,...error.row].join(" ");
  const ts=[
    'import { identity, ast, MetaItem, MetaItemInner, AttrPath, Applicability, ParseSess, Span, Symbol, sym, AttributeTemplate, errors, record, Option, matches, utf8_compare } from '+JSON.stringify(inputs)+';',
    "",comp,"",entry,"",mal.code,""
  ].join("\n");
  checkSimilarity(s.id+"::"+check,source,ts);
  return {inputs,spec:ctx.provide(s,"error",ts)};
}

// Attribute helpers share split components, name lookup, literal matching
// and a fallible conversion. Keep each receiver's bindings local.
import {attributeValueInputs} from "./attribute-value-inputs";
import {distinct,sections} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import {MethodSyntax} from "./method-syntax";
import {binding,quotedText} from "./numeric-component";
import type {RecordIndex} from "./record-index";
import {requireShape,shape,type Capture} from "./record-repetitions";
import {localModule,members} from "./scalar-cursor";
import {need} from "./traversal-model";
import {substitute} from "./visitor-walker";

function version(row:Row){
  const a:Capture={};
  requireShape(row,`pub fn @parse_version(@s:Symbol)->Option<RustcVersion>{
    let mut @components=@s.as_str().split('-');
    let @d=@components.next()?;
    if @components.next().is_some(){return None;}
    let mut @digits=@d.splitn(3,'.');
    let major=@digits.next()?.parse().ok()?;
    let minor=@digits.next()?.parse().ok()?;
    let patch=@digits.next().unwrap_or("0").parse().ok()?;
    Some(RustcVersion{major,minor,patch})
  }`,a);
  distinct([...Object.values(a),"major","minor","patch","str","None","Some","none","RustcVersion"]);
  // str::split always yields at least one segment, even on empty input.
  return substitute(`export function @parse_version(@s: Symbol): Option<RustcVersion> {
    let @components = str(@s).split('-')
    let @d = @components.next().unwrap()
    if (@components.next().is_some()) {
        return None
    }
    let @digits = @d.splitn(3, '.')
    try {
        let major = @digits.next().parse(16).ok()
        let minor = @digits.next().parse(16).ok()
        let patch = @digits.next().unwrap_or("0").parse(16).ok()
        return Some(new RustcVersion(major, minor, patch))
    } catch (e) { return none(e) }
}`,a);
}

function builtin(row:Row){
  const a:Capture={};
  requireShape(row,`pub fn @is_builtin_attr(@attr:&ast::AttrItem)->bool{
    @attr.name().is_some_and(|@name|is_builtin_attr_name(@name))
  }`,a);
  distinct([...Object.values(a),"is_builtin_attr_name","Option"]);
  return substitute(`export function @is_builtin_attr(@attr: ast.AttrItem): bool {
    return Option(@attr.name()).is_some_and(@name => is_builtin_attr_name(@name))
}`,a);
}

function singleInteger(row:Row){
  const a:Capture={};
  requireShape(row,`pub(crate) fn @parse_single_integer(@cx:&mut AcceptContext<'_,'_>,@args:&ArgParser,)->Option<u128>{
    let @single=@cx.expect_single_element_list(@args,@cx.attr_span)?;
    let Some(@lit)=@single.as_lit()else{@cx.adcx().expected_integer_literal(@single.span());return None;};
    let LitKind::Int(@num,@ty)=@lit.kind else{@cx.adcx().expected_integer_literal(@single.span());return None;};
    Some(@num.0)
  }`,a);
  distinct([...Object.values(a),"None","Some","LitKind"]);
  return substitute(`export function @parse_single_integer(
    @cx: AcceptContext,
    @args: ArgParser,
): Option<u128> {
    let @single = @cx.expect_single_element_list(@args, @cx.attr_span)
    if (@single === None) return None
    let @lit = @single.as_lit()
    if (@lit === None) {
        @cx.adcx().expected_integer_literal(@single.span())
        return None
    }
    if (@lit.kind.tag !== LitKind.Int) {
        @cx.adcx().expected_integer_literal(@single.span())
        return None
    }
    let @num = @lit.kind.int
    return Some(@num.get())
}`,a);
}

function integerErrors(c:MethodSyntax,a:Capture){
  const pending=new Set(["Empty","InvalidDigit","PosOverflow","NegOverflow","Zero"]);
  const lines:Row=[];
  while(c.accept("IntErrorKind","::")){
    const name=binding(c);
    need(pending.delete(name),"unknown or duplicate parse error");
    c.need("=>");
    const start="            case IntErrorKind."+name+": ";
    if(c.accept("{")){
      c.need("panic","!","(");
      const message=quotedText(c);
      need(!/[{}]/.test(message),"panic argument capture");
      lines.push(start+"return panic("+JSON.stringify(message)+")");
      c.need(")","}");
      c.accept(",");
    }else{
      lines.push(start+"error_str = "+JSON.stringify(quotedText(c))+"; break");
      c.need(",");
    }
  }
  need(!pending.size,"missing parse error kind");
  a.kind=binding(c);
  c.need("=>","panic","!","(");
  const message=quotedText(c),suffix="{"+a.kind+":?}";
  need(message.endsWith(suffix)&&!/[\{\}]/.test(message.slice(0,-suffix.length)),"parse error capture");
  c.need(")");c.accept(",");c.done();
  lines.push("            default: return panic("+JSON.stringify(message.slice(0,-suffix.length))+"+"+a.kind+")");
  return lines.join("\n");
}

function integerMethod(row:Row){
  const a:Capture={},methods=members(row,"impl AcceptContext<'_,'_>",a);
  need(methods.length===1,"parser integer method");
  const r=methods[0],begin=r.indexOf("kind");
  need(begin>1,"integer parse match");
  requireShape(r.slice(0,begin),`pub(crate) fn @parse_limit_int(&mut self,@nv:&NameValueParser)->Option<Limit>{
    let @limit=self.expect_string_literal(@nv)?;
    let error_str=match @limit.as_str().parse(){
      Ok(@i)=>return Some(Limit::new(@i)),
      Err(@e)=>match @e.`,a);
  const c=new MethodSyntax(r.slice(begin));
  c.need("kind","(",")");
  const arms=integerErrors(new MethodSyntax(c.group("{")),a);
  c.accept(",");
  requireShape(c.rest(),`};
    self.emit_err(LimitInvalid{span:self.attr_span,value_span:@nv.value_span,error_str});
    None
  }`,a);
  distinct([...Object.values(a),"self","error_str","result","Limit","LimitInvalid","parse_usize","Some","None","panic","IntErrorKind"]);
  return substitute(`export const impl = {
    @parse_limit_int(self: AcceptContext, @nv: NameValueParser): Option<Limit> {
        let @limit = self.expect_string_literal(@nv)
        if (@limit === None) return None

        let error_str: string
        let result = parse_usize(@limit)
        if (result.ok) {
            let @i = result.value
            return Some(Limit.new(@i))
        }
        let @e = result.error
        let @kind: string = @e.kind()
        switch (@kind) {
__ARMS__
        }

        self.emit_err(LimitInvalid({ span: self.attr_span, value_span: @nv.value_span, error_str }))

        return None
    }
}`,a).replace("__ARMS__",()=>arms);
}

export function attributeValues(tokens:Row,get?:()=>RecordIndex){
  if(!get||!["NameValueParser","RustcVersion","Limit","LitKind","expect_single_element_list"].every(t=>tokens.includes(t)))return;
  const {items,header,footer,imports}=sections(tokens);
  if(!shape(imports,`use std::num::IntErrorKind;
    use rustc_ast::{LitKind,ast};use rustc_attr_ir::RustcVersion;use rustc_feature::is_builtin_attr_name;
    use rustc_span::Symbol;use rustc_structures::Limit;use crate::context::AcceptContext;
    use crate::diagnostics::LimitInvalid;use crate::parser::{ArgParser,NameValueParser};`))return;
  const ctx=get(),seen=new Set<string>();
  const code=items.flatMap(item=>{
    const row=item.body;
    const kind=row[0]==="impl"?"impl":row.includes("splitn")?"version":row.includes("LitKind")?"literal":"builtin";
    need(!seen.has(kind),"duplicate attribute helper");
    seen.add(kind);
    const render=kind==="impl"?integerMethod:kind==="literal"?singleInteger:kind==="version"?version:builtin;
    return ["",...item.docs,...item.comments,render(row)];
  });
  need(seen.size===4,"missing attribute helper");
  ctx.provide(ctx.scope,"api",attributeValueInputs(ctx));
  return [...header,'import { IntErrorKind, LitKind, ast, RustcVersion, is_builtin_attr_name, Symbol, Limit,',
    '    AcceptContext, LimitInvalid, ArgParser, NameValueParser, Option, Some, None,',
    '    u128, bool, str, none, parse_usize, panic } from '+JSON.stringify(localModule(ctx.scope,"api")),
    ...code,...footer,""].join("\n");
}

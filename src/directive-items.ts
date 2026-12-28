// Attribute item loops. The local try macro is expanded at every use; its
// continue always targets this loop, including inside nested conditions.
import {bind,braces,fn,inside,print,read,type Captures} from "./choice-head";
import {modeTest,symbolTest,type Keys} from "./directive-format";
import {matchArms,parts} from "./fragment";
import type {Row} from "./item-syntax";
import {indent} from "./record-code";
import type {Declaration} from "./record-index";
import {need} from "./traversal-model";

function macros(p:Captures){
  const a=read(inside(p.issue),`{@cx.emit_lint(@lint,@malform{
    attribute:@mode.as_str(),options:@mode.@options(),span,},span,);continue;}`,p);
  read(inside(p.try),`{let Some(@ret)=(try{$($code)*}) else {@issueName!()};@ret}`,p);
  const b=read(inside(p.dup),`{let first_span=$($first_span)*;
    @cx.emit_lint(@other,@ignored{first_span,later_span:span,option_name:$name,},span,);}`,a);
  return print(b,`function @issueName() {
    @cx.emit_lint(@lint, @malform({
        attribute: @mode.as_str(), options: @mode.@options(), span
    }), span);
}
function @dupName(name: Symbol, first_span: Span) {
    @cx.emit_lint(@other, @ignored({ first_span, later_span: span, option_name: name }), span);
}`);
}
function formatting(p:Captures){
  const a=read(inside(p.closure),`
    let @snippet=@cx.sess.source_map().span_to_snippet(@input.span).ok();
    let @has=@snippet.is_some();
    match parse_format_string(@input.name,@snippet,@input.span,@mode,@cx.ast_target){
      Ok((@f,@warnings))=>{
        for (span,@warning) in @warnings{
          @cx.emit_lint(@lint,@warning,span);
        }
        @f
      }
      Err(@e)=>{
        @cx.emit_lint(@bad,@error{
          description:@e.description,label:@e.label,span:slice_span(@input.span,@e.span,@has),
        },@input.span,);
        FormatString{input:@input.name,span:@input.span,pieces:thin_vec![Piece::Lit(@input.name)],}
      }
    }`,p);
  return print(a,`let @parse = (@input: Ident): FormatString => {
    let @snippet = @cx.sess.source_map().span_to_snippet(@input.span).ok();
    let @has = @snippet !== None;
    let result = parse_format_string(@input.name, @snippet, @input.span, @mode, @cx.ast_target);
    if (result instanceof Parsed) {
        let { f: @f, warnings: @warnings } = result.value;
        for (const [span, @warning] of @warnings) {
            @cx.emit_lint(@lint, @warning, span);
        }
        return @f;
    } else {
        if (!(result instanceof ParseFailed)) throw Error("invalid parse result");
        let @e = result.error;
        @cx.emit_lint(@bad, @error({
            description: @e.description, label: @e.label,
            span: slice_span(@input.span, @e.span, @has),
        }), @input.span);
        return { input: @input.name, span: @input.span, pieces: thin_vec({ Lit: @input.name }) };
    }
};`);
}
function nested(t:Row,p:Captures){
  const a=read(t,`
    if @root{
      let @nested=@tryName!(item.args().as_list()?);
      let mut @iter=@nested.mixed();
      let @filter=if let Some(@c)=@iter.next(){@c}else{
        @cx.emit_lint(@lint,InvalidOnClause::@empty{span},span,);
        continue;
      };
      let @filter=parse_filter(@filter);
      if @nested.len()<2{@issueName!();}
      match @filter{
        Ok(@filter)=>{
          let @directive=@tryName!(parse_directive_items(@cx,@mode,@iter,false)?);
          filters.push((@filter,@directive));
        }
        Err(@e)=>{@cx.emit_lint(@other,@e,span);}
      }
    }else{@issueName!();}`,p);
  return print(a,`if (@root) {
    let @nested = item.args().as_list();
    if (@nested === None) { @issueName(); continue; }
    let @iter = @nested.mixed();
    let @c = @iter.next();
    if (@c === None) {
        @cx.emit_lint(@lint, InvalidOnClause.@empty({ span }), span);
        continue;
    }
    let @filter = parse_filter(@c);
    if (@nested.len() < 2) { @issueName(); continue; }
    if (@filter instanceof Success) {
        let @directive = parse_directive_items(@cx, @mode, @iter, false);
        if (@directive === None) { @issueName(); continue; }
        filters.push([@filter.value, @directive]);
    } else {
        if (!(@filter instanceof Failure)) throw Error("invalid filter result");
        let @e = @filter.error;
        @cx.emit_lint(@other, @e, span);
    }
} else { @issueName(); continue; }`);
}
function arm(t:Row,p:Captures){
  if(t[0]==="if")return nested(t,p);
  const a=read(t,"let value=@tryName!(value?);@@@body",p);
  const guard=print(p,"if (value === None) { @issueName(); continue; }\n");
  if(bind(a.body,"notes.push(@parse(value))",p))return guard+print(p,"notes.push(@parse(value));");
  const b=read(a.body,`
    let @format=@parse(value);
    if let Some(@key)=&@key{
      @dupName!(name,@key.0)
    }else{
      @key=Some((@@@location,@format));
    }`,p);
  need(["message","label","parent_label"].includes(b.key[0]),"not a format slot");
  const span=bind(b.location,"item.span()")?"item.span()":print(read(b.location,"@format.span",b),"@format.span");
  return guard+print(b,`let @format = @parse(value);
if (@key !== None) {
    @dupName(name, @key[0]);
} else {
    @key = [${span}, @format];
}`);
}
function branches(p:Captures,k:Keys){
  let fallback=false;
  const lines=matchArms(inside(p.arms)).map(({pattern,value})=>{
    need(!fallback,"unreachable directive arm");
    if(pattern.length===1){
      read(pattern,"@other");read(inside(value),"@issueName!();",p);
      fallback=true;
      return print(p,"{ @issueName(); continue; }");
    }
    const [m,s,...rest]=parts(inside(pattern,"("));
    need(m&&s&&!rest.length,"directive case");
    const test=(m.join("")==="_"?"":modeTest(k,m,p.mode[0])+" && ")+symbolTest(k,s,"name");
    return "if ("+test+") "+braces(arm(inside(value),p));
  });
  need(fallback,"missing fallback");
  return lines.join(" else ");
}
export function directiveItems(items:Map<string,Declaration>,k:Keys){
  const h=fn(items,"parse_directive_items",`<'@p>(@cx:&mut AcceptContext<'_,'_>,@mode:Mode,
      @items:impl Iterator<Item=&'@p MetaItemOrLitParser>,@root:bool,)->Option<Directive>`,
    "(@cx:AcceptContext, @mode:Mode, @items:Iterator<MetaItemOrLitParser>, @root:bool):Option<Directive>");
  const a=read(h.body,`
    let mut message:Option<(Span,_)> = None;
    let mut label:Option<(Span,_)> = None;
    let mut notes=ThinVec::new();
    let mut parent_label:Option<(Span,FormatString)> = None;
    let mut filters=ThinVec::new();
    for item in @items @@loop
    Some(Directive{is_rustc_attr:matches!(@mode,Mode::@kind),filters,message,label,notes,parent_label,})`,h.a);
  need(k.modes.has(a.kind[0]),"unknown root mode");
  const b=read(inside(a.loop),`
    let span=item.span();
    macro @issueName() @@issue
    macro @tryName($($code:tt)*) @@try
    macro @dupName($name:ident,$($first_span:tt)*) @@dup
    let item:&MetaItemParser=@tryName!(item.meta_item()?);
    let name=@tryName!(item.ident()?).name;
    let value:Option<Ident> = match item.args().as_name_value(){
      Some(@nv)=>Some(@tryName!(@nv.value_as_ident()?)),
      None=>None,
    };
    let mut @parse=|@input:Ident| @@closure;
    match (@mode,name) @@arms`,a);
  const loop=print(b,`let span = raw.span();
${macros(b)}
let item: MetaItemParser | null = raw.meta_item();
if (item === None) { @issueName(); continue; }
let ident = item.ident();
if (ident === None) { @issueName(); continue; }
let name = ident.name;
let @nv = item.args().as_name_value();
let value: Option<Ident> = None;
if (@nv !== None) {
    value = @nv.value_as_ident();
    if (value === None) { @issueName(); continue; }
}
${formatting(b)}
${branches(b,k)}`);
  return "export "+h.emit(print(a,`let message: Option<[Span, FormatString]> = None;
let label: Option<[Span, FormatString]> = None;
let notes = ThinVec.new<FormatString>();
let parent_label: Option<[Span, FormatString]> = None;
let filters = ThinVec.new<[Filter, Directive]>();
for (;;) {
    let raw = @items.next();
    if (raw === None) break;
${indent(loop)}
}
return { is_rustc_attr: @mode === Mode.@kind, filters, message, label, notes, parent_label };`));
}

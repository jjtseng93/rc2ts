// A gate is transparent to the callback's lexical scope. Return a boolean
// to propagate the macro's early return, before any state is mutated.
import {bind,braces,fn,inside,print,read} from "./choice-head";
import type {Keys} from "./directive-format";
import {parts} from "./fragment";
import type {Row} from "./item-syntax";
import {indent} from "./record-code";
import type {Declaration} from "./record-index";
import {groupEnd} from "./rust";
import {need} from "./traversal-model";

type Items=Map<string,Declaration>;
export function gate(tokens:Row,id:string,features:Row){
  const i=tokens.findIndex((t,j)=>t==="macro"&&tokens[j+1]===id);
  need(i>=6&&tokens.slice(i-6,i).join("")==='#[rustc_macro_transparency="transparent"]',"transparent gate");
  const row=tokens.slice(i,groupEnd(tokens,groupEnd(tokens,i+2)));
  const p=read(row,`macro @gate($feature:ident){{
    if let Some(@features)=cx.features_option()&&!@features.$feature(){
      args.ignore_args();
      let nightly_build=cx.sess.is_nightly_build();
      let span=cx.attr_span;
      cx.emit_lint(
        rustc_lint_defs::builtin::@lint,
        $crate::diagnostics::@diag{feature:sym::$feature,nightly_build,},
        span,
      );
      return;
    }
  }}`);
  need(features.length,"missing feature callbacks");
  const dispatch=features.map((name,i)=>(i===features.length-1?"":"feature === "+JSON.stringify(name)+" ? ")+"@features."+name+"()").join(" :\n        ");
  return {source:row.join(" "),lint:p.lint[0],diag:p.diag[0],ts:print(p,`export function @gate(cx:AcceptContext, args:ArgParser, feature:Feature) {
    let @features = cx.features_option();
    if (@features !== null && !(${dispatch})) {
        args.ignore_args();
        let nightly_build = cx.sess.is_nightly_build();
        let span = cx.attr_span;
        cx.emit_lint(@lint, @diag({ feature, nightly_build }), span);
        return false;
    }
    return true;
}`)};
}

function merge(items:Items,k:Keys){
  const h=fn(items,"merge_directives","(@cx:&mut AcceptContext<'_,'_>,@first:&mut Option<(Span,Directive)>,@later:(Span,Directive),)",
    "(@cx:AcceptContext, @first$:Slot<[Span, Directive]>, @later:[Span, Directive])");
  const a=read(h.body,"if let Some((_,@inner))=@first @@yes else {*@first=Some(@later);}",h.a);
  const p=read(inside(a.yes),"let Directive @@fields = @later.1; @@@body",a);
  const keys=new Set(parts(inside(p.fields)).map(v=>read(v,"@field").field[0]));
  need(keys.size===6&&[...keys].sort().join()==="filters,is_rustc_attr,label,message,notes,parent_label","directive fields");
  const lines=parts(p.body,";").map(t=>{
    const x=bind(t,"@inner.@name |= @name",a);
    if(x){need(x.name[0]==="is_rustc_attr","boolean assignment");return print(x,"@inner.@name ||= @name;");}
    const e=bind(t,"@inner.@name.extend(@name)",a);
    if(e){need(["notes","filters"].includes(e.name[0]),"invalid extend");return print(e,"@inner.@name.extend(@name);");}
    const m=read(t,"merge(@cx,&mut @inner.@key,@value,sym::@tag)",a);
    need(keys.has(m.key[0])&&keys.has(m.value[0]),"missing merge field");
    k.symbols.add("sym."+m.tag[0]);
    return print(m,"@inner.@key = merge(@cx, @inner.@key, @value, sym.@tag);");
  });
  return h.emit(print(a,`if (@first$.value !== null) {
    let @inner = @first$.value[1];
    let { ${[...keys].join(", ")} } = @later[1];
${indent(lines.join("\n"))}
} else {
    @first$.value = @later;
}`));
}
function pair(items:Items){
  const h=fn(items,"merge","<@t>(@cx:&mut AcceptContext<'_,'_>,@first:&mut Option<(Span,@t)>,@later:Option<(Span,@t)>,option_name:Symbol,)",
    "<@t>(@cx:AcceptContext, @first:Option<[Span, @t]>, @later:Option<[Span, @t]>, option_name:Symbol):Option<[Span, @t]>");
  const a=read(h.body,`match (@first,@later) {
    (Some(_)|None,None)=>{}
    (Some((first_span,_)),Some((later_span,_)))=>{
      let first_span=*first_span;
      @cx.emit_lint(@lint,@diag{first_span,later_span,option_name},later_span,);
    }
    @@pattern=>{@first.get_or_insert(@later);}
  }`,h.a);
  const pat=inside(a.pattern,"(");
  need(pat[1]==="@","missing option binding");
  read([pat[0],...pat.slice(2)],"@first None,Some(@later)",a);
  return h.emit(print(a,`if (@later === None) return @first;
if (@first !== None) {
    let first_span = @first[0], later_span = @later[0];
    @cx.emit_lint(@lint, @diag({ first_span, later_span, option_name }), later_span);
    return @first;
}
return @later;`));
}
function parseList(items:Items){
  const h=fn(items,"parse_list","<'@p>(@cx:&mut AcceptContext<'_,'_>,@args:&'@p ArgParser,@mode:Mode,)->Option<&'@p MetaItemListParser>",
    "(@cx:AcceptContext, @args:ArgParser, @mode:Mode):Option<MetaItemListParser>");
  const a=read(h.body,`let span=@cx.attr_span;
    match @args{
      ArgParser::List(@items) if @items.len()!=0=>return Some(@items),
      ArgParser::List(@list)=>{@cx.emit_lint(@first,@nonmeta,@list.span,);}
      ArgParser::NoArgs=>{@cx.emit_lint(@second,@missing{attribute:@mode.as_str(),options:@mode.@expected(),},span,);}
      ArgParser::NameValue(_)=>{@cx.emit_lint(@third,@malformed{attribute:@mode.as_str(),options:@mode.@allowed(),span,},span,);}
    }
    None`,h.a);
  return "export "+h.emit(print(a,`let span = @cx.attr_span;
switch (@args.tag) {
    case ArgParser.List: {
        let @items = @args.v0;
        if (!(@items instanceof MetaItemListParser)) throw Error("invalid list");
        if (@items.len() !== 0) return @items;
        let @list = @items;
        @cx.emit_lint(@first, @nonmeta, @list.span);
        break;
    }
    case ArgParser.NoArgs:
        @cx.emit_lint(@second, @missing({ attribute: @mode.as_str(), options: @mode.@expected() }), span);
        break;
    case ArgParser.NameValue:
        @cx.emit_lint(@third, @malformed({ attribute: @mode.as_str(), options: @mode.@allowed(), span }), span);
        break;
}
return None;`));
}
export function directiveList(items:Items,k:Keys){
  return ["export "+merge(items,k),pair(items),parseList(items)].join("\n\n");
}

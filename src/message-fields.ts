import {read} from "./choice-head";
import {distinct} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import {messageBindings} from "./message-bindings";
import {checks} from "./message-validation";
import {stringToken} from "./record-code";
import {need} from "./traversal-model";
import type {ResolveUse} from "./use";
import {visitorSource} from "./visitor-source";

function grammar(t:Row){
  const at=t.findIndex((x,i)=>x==="const"&&t[i+1]==="ALLOWED_CAPITALIZED_WORDS");
  need(at>=0,"message verification tail");
  return {tail:t.slice(at),a:read(t.slice(0,at),`#[derive(Clone)]
pub(crate) struct @Message {
    pub attr_span: Span,
    pub message_span: Span,
    pub value: String,
}
impl @Message {
    pub(crate) fn new(
        attr_span: Span,
        message_span: Span,
        @message_str: String,
        @field_map: &FieldMap,
        @used_fields: &mut HashSet<proc_macro2::Ident>,
    ) -> Self {
        const @GENERATED_MSG_ID: &str = @@gen;
        let @resource =
            FluentResource::try_new(format!(@@resourceFormat)).unwrap();
        assert_eq!(@resource.entries().count(), 1);
        let Some(fluent_syntax::ast::Entry::Message(@flt_message)) = @resource.get_entry(0) else {
            panic!(@@panicText)
        };
        let mut @fields: IndexMap<String, (&syn::Ident, bool)> =
            IndexMap::with_capacity(@field_map.len());
        for (_, (ident, _)) in @field_map {
            @fields.insert(ident.unraw().to_string(), (ident, false));
        }
        for variable in @variable_references(&@flt_message) {
            match @fields.get_mut(variable) {
                Some((_, seen)) => *seen = true,
                None => {
                    span_err(
                        message_span.unwrap(),
                        format!(@@variableText),
                    )
                    .help(format!(
                        @@available,
                        @fields.keys().map(|s| s.as_str()).collect::<Vec<&str>>().join(", ")
                    ))
                    .emit();
                }
            }
        }
        for (name, seen) in @fields.values() {
            if *seen {
                @used_fields.insert((*name).clone());
            }
        }
        Self { attr_span, message_span, value: @message_str }
    }
    pub(crate) fn @diag_message(&self) -> TokenStream {
        let message = &self.value;
        self.@verify();
        quote! { rustc_errors::DiagMessage::Inline(std::borrow::Cow::Borrowed(#message)) }
    }
    fn @verify(&self) {
        verify_message_style(self.message_span, &self.value);
        verify_message_formatting(self.attr_span, self.message_span, &self.value);
    }
}
fn @variable_references<'a>(msg: &fluent_syntax::ast::Message<&'a str>) -> Vec<&'a str> {
    let mut @refs = vec![];
    if let Some(Pattern { elements }) = &msg.value {
        for elt in elements {
            @traverse_pattern(elt, &mut @refs);
        }
    }
    for attr in &msg.attributes {
        for elt in &attr.value.elements {
            @traverse_pattern(elt, &mut @refs);
        }
    }
    fn @traverse_pattern<'a>(elem: &PatternElement<&'a str>, @refs: &mut Vec<&'a str>) {
        match elem {
            PatternElement::TextElement { .. } => {}
            PatternElement::Placeable { expression } => @traverse_expression(expression, @refs),
        }
    }
    fn @traverse_expression<'a>(expr: &Expression<&'a str>, @refs: &mut Vec<&'a str>) {
        match expr {
            Expression::Select { selector, variants } => {
                @traverse_inline_expr(selector, @refs);
                for variant in variants {
                    for pattern in &variant.value.elements {
                        @traverse_pattern(pattern, @refs);
                    }
                }
            }
            Expression::Inline(expr) => {
                @traverse_inline_expr(expr, @refs);
            }
        }
    }
    fn @traverse_inline_expr<'a>(elem: &InlineExpression<&'a str>, @refs: &mut Vec<&'a str>) {
        match elem {
            InlineExpression::VariableReference { id } => @refs.push(id.name),
            _ => {}
        }
    }
    @refs
}`)};
}

export function messageFields(tokens:Row,resolve:ResolveUse){
  if(!resolve.recordIndex||!["InlineExpression","PatternElement","FluentResource","FieldMap","IdentExt"].every(k=>tokens.includes(k)))return;
  const {a,d,emit,notes,tail}=visitorSource(tokens,grammar);
  const ctx=resolve.recordIndex(),s=ctx.scope;
  const spec=messageBindings(ctx,d);
  const validation=checks(s,{style:"verify_message_style",layout:"verify_message_formatting"});
  need(validation.source.join(" ")===tail.join(" "),"modified message verification");
  distinct(Object.values(a).filter(t=>!t[0].startsWith('"')).map(t=>t[0]).concat(d.uses.map(u=>u.local),
    "msg","value","fields_seen","attr_span","message_span","format","str","Ident","quoted","variable","ident","name","seen","elem","expr","attr","elt","pattern","variant","message"));
  const host="@rc2ts/ftl";
  function quoted(k:string){
    const text=stringToken(a[k][0]);
    need(text!==undefined,"string literal");
    return JSON.stringify(text);
  }
  function message(key:string,slot:string){
    const text=stringToken(a[key][0]);
    need(text!==undefined&&text.includes(slot)&&!/[{}]/.test(text.replace(slot,"")),"diagnostic format");
    return JSON.stringify(text.replace(slot,"{}"));
  }
  need(stringToken(a.resourceFormat[0])==="{"+a.GENERATED_MSG_ID[0]+"} = {"+a.message_str[0]+"}\n","message resource");
  return emit`import {HashSet,FluentResource,Expression,InlineExpression,Pattern,PatternElement,IndexMap,Span,TokenStream,quote,IdentExt,
   FieldMap,Ident,fluent_syntax,format,quoted,str} from "${host}";
import {span_err} from "${spec}"

export class @Message{
    constructor(public attr_span:Span,public message_span:Span,public value:string){}
    static new(attr_span:Span,message_span:Span,@message_str:string,@field_map:FieldMap,@used_fields:HashSet<Ident>):@Message{
${notes(8,"const","GENERATED_MSG_ID")}        const @GENERATED_MSG_ID:str=${quoted("gen")}
        let @resource=FluentResource.try_new(format("{} = {}\\n",@GENERATED_MSG_ID,@message_str)).unwrap()
        if(@resource.entries().count()!==1)throw Error("assertion failed")
        let @flt_message=@resource.get_entry(0)
        if(!@flt_message)throw Error(${quoted("panicText")})
        let @fields:IndexMap<string,{name:Ident,seen:boolean}>=IndexMap.with_capacity(@field_map.size)
        for(const {ident} of @field_map.values()){
            @fields.set(IdentExt.unraw(ident),{name:ident,seen:false})
        }
        for(const variable of @variable_references(@flt_message)){
            let seen=@fields.get(variable)
            if(seen)seen.seen=true
            else{
                span_err(
                    message_span.unwrap(),
                    format(${message("variableText","{variable}")},variable)
                )
                .help(format(${message("available","{:?}")},quoted(Array.from(@fields.keys()).join(", "))))
                .emit()
            }
        }
        for(const {name,seen} of @fields.values()){
            if(seen)@used_fields.add(name)
        }
        return new @Message(attr_span,message_span,@message_str)
    }
${notes(4,"fn","diag_message")}    @diag_message():TokenStream{
        let message=this.value
        this.@verify()
        return quote("rustc_errors::DiagMessage::Inline(std::borrow::Cow::Borrowed(" + quoted(message) + "))")
    }
    @verify(){
        verify_message_style(this.message_span,this.value)
        verify_message_formatting(this.attr_span,this.message_span,this.value)
    }
}
function @variable_references(msg:fluent_syntax.ast.Message):str[]{
    let @refs:str[]=[]
    if(msg.value){
        for(const elt of msg.value.elements){
            @traverse_pattern(elt,@refs)
        }
    }
    for(const attr of msg.attributes){
        for(const elt of attr.value.elements){
            @traverse_pattern(elt,@refs)
        }
    }
    function @traverse_pattern(elem:PatternElement,@refs:str[]){
        switch(elem.tag){
            case PatternElement.TextElement:break
            case PatternElement.Placeable:@traverse_expression(elem.expression,@refs)
        }
    }
    function @traverse_expression(expr:Expression,@refs:str[]){
        switch(expr.tag){
            case Expression.Select:
                @traverse_inline_expr(expr.selector,@refs)
                for(const variant of expr.variants){
                    for(const pattern of variant.value.elements){
                        @traverse_pattern(pattern,@refs)
                    }
                }
                break
            case Expression.Inline:@traverse_inline_expr(expr.inline,@refs)
        }
    }
    function @traverse_inline_expr(elem:InlineExpression,@refs:str[]){
        switch(elem.tag){
            case InlineExpression.VariableReference:@refs.push(elem.id.name)
        }
    }
    return @refs
}
${validation.code.map(line=>{
    if(line.startsWith("const "))return notes(0,"const","ALLOWED_CAPITALIZED_WORDS")+line;
    if(line.startsWith('    "'))return notes(4,line.trim().slice(0,-1))+line;
    if(line==="];")return notes(4,"]",";")+line;
    if(line.startsWith("function verify_message_style"))return notes(0,"fn","verify_message_style")+line;
    if(line.startsWith("    let first_word"))return notes(4,"let","Some")+line;
    if(line.startsWith("    if (message.endsWith"))return notes(4,"if","message",".","ends_with")+line;
    if(line.startsWith("function verify_message_formatting"))return notes(0,"fn","verify_message_formatting")+line;
    if(line.startsWith("    let start"))return notes(4,"let","start")+line;
    return line;
  }).join("\n")}
${notes(0)}`;
}

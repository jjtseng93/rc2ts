// The macro consumes the syntax tree, independently of the runtime formatter.
// Keep selectors and *every* variant, including branches that would not render.
// Offsets are used only at ASCII delimiters, never for splitting a code point.
export type Ident=string;
export const IdentExt={unraw(id:Ident){return id.startsWith("r#")?id.slice(2):id;}};
export type FieldMap=ReadonlyMap<string,{readonly ident:Ident;readonly tokens:import("./host-token-stream").TokenStream}>;
export type HashSet<T>=Set<T>;
export type IndexMap<K,V>=Map<K,V>;
export const IndexMap={with_capacity<K,V>(n:number){
  if(!Number.isSafeInteger(n)||n<0)throw RangeError("invalid map capacity");
  return new Map<K,V>();
}};

export namespace fluent_syntax.ast{
  export interface Message{value:Pattern|null;attributes:Attribute[]}
}
class Attribute{constructor(readonly id:{name:string},readonly value:Pattern){}}
class Variant{constructor(readonly key:string,readonly is_default:boolean,readonly value:Pattern){}}
export interface Pattern{elements:PatternElement[]}
export const PatternElement={TextElement:"TextElement",Placeable:"Placeable"} as const;
export type PatternElement={tag:"TextElement";value:string;expression:null}|{tag:"Placeable";value:null;expression:Expression};
export const Expression={Select:"Select",Inline:"Inline"} as const;
export type Expression={tag:"Select";inline:null;selector:InlineExpression;variants:Variant[]}|{tag:"Inline";selector:null;variants:null;inline:InlineExpression};
export const InlineExpression={VariableReference:"VariableReference"} as const;
export type InlineExpression={tag:"VariableReference";source:null;id:{name:string}}|
  {tag:"NumberLiteral"|"StringLiteral"|"FunctionReference"|"MessageReference"|"TermReference"|"Placeable";id:null;source:string};

class FluentReader{
  private at=0;
  constructor(private text:string){}
  private take(token:string){
    if(!this.text.startsWith(token,this.at))return false;
    this.at+=token.length;
    return true;
  }
  private expect(token:string){
    if(!this.take(token))throw SyntaxError("expected "+token+" at "+this.at);
  }
  private spaces(){while(this.take(" ")){}}
  private whitespace(){while(this.take(" ")||this.take("\n")){}}
  private name(){
    const start=this.at;
    if(!/[A-Za-z]/.test(this.text.charAt(start)))throw SyntaxError("expected Fluent identifier at "+start);
    do this.at++;while(/[A-Za-z0-9_-]/.test(this.text.charAt(this.at)));
    return this.text.slice(start,this.at);
  }
  private digits(){
    const start=this.at;
    while(/[0-9]/.test(this.text.charAt(this.at)))this.at++;
    if(start===this.at)throw SyntaxError("expected Fluent digits");
  }
  private number(){
    const start=this.at;
    this.take("-");
    this.digits();
    if(this.take("."))this.digits();
    return this.text.slice(start,this.at);
  }
  private literal(){
    while(!this.take('"')){
      if(this.at===this.text.length||this.take("\n"))throw SyntaxError("unclosed Fluent string");
      if(!this.take("\\")){this.at++;continue;}
      if(this.take("\\")||this.take('"'))continue;
      const size=this.take("u")?4:this.take("U")?6:0;
      if(!size)throw SyntaxError("unexpected Fluent escape");
      for(let i=0;i<size;i++)if(!/[0-9a-fA-F]/.test(this.text.charAt(this.at++)))throw SyntaxError("invalid Unicode escape");
    }
  }
  private args(depth:number){
    this.whitespace();
    const named=new Set<string>();
    while(!this.take(")")){
      const before=this.at;
      let key="";
      if(/[A-Za-z]/.test(this.text.charAt(this.at))){
        const name=this.name();
        this.whitespace();
        if(this.take(":")){
          if(named.has(name))throw SyntaxError("duplicate named Fluent argument");
          key=name;
          named.add(key);
          this.whitespace();
        }else this.at=before;
      }
      if(!key&&named.size)throw SyntaxError("positional argument after named argument");
      const arg=this.inline(depth+1);
      if(key&&!(arg.tag==="NumberLiteral"&&!arg.source.startsWith("-")||arg.tag==="StringLiteral"))throw SyntaxError("expected a literal");
      this.whitespace();
      if(!this.take(",")){this.expect(")");return;}
      this.whitespace();
    }
  }
  private inline(depth:number):InlineExpression{
    if(depth>100)throw SyntaxError("Fluent expression depth");
    const start=this.at;
    if(this.take("$"))return {tag:"VariableReference",source:null,id:{name:this.name()}};
    if(this.take('"')){
      this.literal();
      return {tag:"StringLiteral",id:null,source:this.text.slice(start,this.at)};
    }
    if(/^[0-9]/.test(this.text.charAt(start))||this.text.charAt(start)==="-"&&/[0-9]/.test(this.text.charAt(start+1)))
      return {tag:"NumberLiteral",id:null,source:this.number()};
    if(this.take("{")){
      this.expression(depth+1);
      return {tag:"Placeable",id:null,source:this.text.slice(start,this.at)};
    }
    const term=this.take("-"),name=this.name();
    if(!term)this.whitespace();
    if(!term&&this.take("(")){
      if(!/^[A-Z][A-Z0-9_-]*$/.test(name))throw SyntaxError("bad Fluent function name");
      this.args(depth);
      return {tag:"FunctionReference",id:null,source:this.text.slice(start,this.at)};
    }
    if(this.take("."))this.name();
    if(term){this.whitespace();if(this.take("("))this.args(depth);}
    return {tag:term?"TermReference":"MessageReference",id:null,source:this.text.slice(start,this.at)};
  }
  private expression(depth:number):Expression{
    this.whitespace();
    const selector=this.inline(depth);
    this.whitespace();
    const termAttr=selector.tag==="TermReference"&&/^-[A-Za-z][A-Za-z0-9_-]*\./.test(selector.source);
    if(this.take("}")){
      if(termAttr)throw SyntaxError("term attribute requires a selector");
      return {tag:"Inline",selector:null,variants:null,inline:selector};
    }
    if(selector.tag==="MessageReference"||selector.tag==="Placeable"||selector.tag==="TermReference"&&!termAttr)
      throw SyntaxError("unexpected Fluent selector");
    this.expect("->");
    this.spaces();
    this.expect("\n");
    const variants:Variant[]=[];
    let fallback=false;
    this.whitespace();
    while(!this.take("}")){
      const def=this.take("*");
      if(def&&fallback)throw SyntaxError("duplicate default variant");
      if(def)fallback=true;
      this.expect("[");
      this.whitespace();
      const key=/[-0-9]/.test(this.text.charAt(this.at))?this.number():this.name();
      this.whitespace();
      this.expect("]");
      this.spaces();
      const value=this.pattern(depth);
      if(!value)throw SyntaxError("empty Fluent variant");
      variants.push(new Variant(key,def,value));
    }
    if(!fallback)throw SyntaxError("missing default variant");
    return {tag:"Select",inline:null,selector,variants};
  }
  private pattern(depth:number):Pattern|null{
    const elements:PatternElement[]=[];
    let start=this.at;
    while(this.at<this.text.length){
      if(this.text[this.at]==="}"){
        if(!depth)throw SyntaxError("unmatched closing Fluent brace");
        break;
      }
      if(this.text[this.at]==="{"){
        if(start!==this.at)elements.push({tag:"TextElement",expression:null,value:this.text.slice(start,this.at)});
        this.at++;
        elements.push({tag:"Placeable",value:null,expression:this.expression(depth+1)});
        start=this.at;
        continue;
      }
      if(!this.take("\n")){this.at++;continue;}
      const line=this.at;
      this.spaces();
      if(depth&&(this.text[this.at]==="}"||this.text[this.at]==="["||this.text.startsWith("*[",this.at)))break;
      if(!depth&&this.text[this.at]==="."&&line<this.at)break;
      if(this.at===line&&this.at<this.text.length&&this.text[this.at]!=="{"&&this.text[this.at]!=="\n")
        throw SyntaxError("unexpected Fluent entry");
    }
    const tail=this.text.slice(start,this.at).trimEnd();
    if(tail)elements.push({tag:"TextElement",expression:null,value:tail});
    return elements.length?{elements}:null;
  }
  message():fluent_syntax.ast.Message{
    const value=this.pattern(0),attributes:Attribute[]=[];
    while(this.take(".")){
      const name=this.name();
      this.spaces();
      this.expect("=");
      this.spaces();
      const pattern=this.pattern(0);
      if(!pattern)throw SyntaxError("empty Fluent attribute");
      attributes.push(new Attribute({name},pattern));
    }
    if(this.at!==this.text.length||!value&&!attributes.length)throw SyntaxError("invalid diagnostic message");
    return {value,attributes};
  }
}

export class MessageEntries{
  private rows:fluent_syntax.ast.Message[]=[];
  constructor(text:string){
    // A newline without indentation terminates a message. Let the compiler
    // check the entry count instead of dropping any later message.
    for(const row of text.split(/\n[A-Za-z][A-Za-z0-9_-]* *= */)){
      this.rows.push(new FluentReader(row).message());
    }
  }
  count(){return this.rows.length;}
  get(index:number){return Number.isInteger(index)&&index>=0&&index<this.rows.length?this.rows[index|0]:undefined;}
}

// The macro needs an AST for every branch. Keep those types out of
// consumers that only render a message with the runtime formatter.
import {FluentResource as TextResource} from "./host-fluent";
export {Span,TokenStream,quote,format,quoted,str} from "./host-api";

class ParsedResource{
  constructor(private readonly resource:FluentResource){}
  unwrap(){return this.resource;}
}
export class FluentResource{
  private constructor(private readonly syntax:MessageEntries){}
  static try_new(source:string){
    const resource=TextResource.try_new(source).unwrap();
    return new ParsedResource(new FluentResource(new MessageEntries(resource.text)));
  }
  entries(){return this.syntax;}
  get_entry(index:number){return this.syntax.get(index);}
}

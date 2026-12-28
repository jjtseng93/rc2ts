import {bind,inside,print,read} from "./choice-head";
import type {Entry} from "./associated-impl-syntax";
import type {Row} from "./item-syntax";
import {parts} from "./item-syntax";
import {literal,type Tags} from "./labelled-graph-code";
import {typeName} from "./record-fields";
import {matchRows} from "./record-repetitions";
import {need} from "./traversal-model";
import {decodeRustString} from "./unescape";

export type Notes=(token:string,depth?:number)=>string;

export function identifierClass(data:Entry,methods:Entry,notes:Notes){
  const decl=read(data.d.row,"pub struct Id<'@a>{name:Cow<'@a,str>,}");
  const a=read(methods.d.row,`impl<'@a> Id<'@a>{
    pub fn new<@Name:Into<Cow<'@a,str>>>(@name:@Name)->Result<Id<'@a>,()>{
        let @name=@name.into();
        match @name.chars().next(){
            Some(@c) if @c.is_ascii_alphabetic()||@c=='_'=>{}
            _=>return Err(()),
        }
        if !@name.chars().all(|@n|@n.is_ascii_alphanumeric()||@n=='_'){return Err(());}
        Ok(Id{@name})
    }
    pub fn as_slice(&'@a self)->&'@a str{&self.name}
  }`,decl);
  need(a.name[0]==="name"&&a.c[0]!==a.name[0],"name binding");
  return print(a,`export class Id<@a> {
    private constructor(readonly name: Cow<@a,str>) {}
${notes("new",1)}    static new<@a,@Name extends Cow<@a,str>>(@name: @Name): Result<Id<@a>,void> {
        let @c = impl.chars(@name).next()
        if (!(@c && (@c.is_ascii_alphabetic() || @c.text === '_'))) return Err()
        if (!impl.chars(@name).all(@n => @n.is_ascii_alphanumeric() || @n.text === '_')) return Err()
        return Ok(new Id(@name))
    }
${notes("as_slice",1)}    as_slice(): str { return this.name }
}`);
}

export function labeller(d:Entry,notes:Notes,labels:Row,style:Tags){
  const a=read(d.d.row,`pub trait Labeller<'@a>{
    type Node;type Edge;
    fn graph_id(&'@a self)->Id<'@a>;
    fn node_id(&'@a self,@index:&Self::Node)->Id<'@a>;
    fn node_shape(&'@a self,@unused:&Self::Node)->Option<LabelText<'@a>>{None}
    fn node_label(&'@a self,@node:&Self::Node)->LabelText<'@a>{@label(self.node_id(@node).name)}
    fn edge_label(&'@a self,@edge:&Self::Edge)->LabelText<'@a>{@edgeText(@@text.into())}
    fn node_style(&'@a self,@n:&Self::Node)->Style{Style::@nodeStyle}
    fn edge_style(&'@a self,@e:&Self::Edge)->Style{Style::@edgeStyle}
  }`);
  need([a.label,a.edgeText].every(x=>labels.includes(x[0]))&&[a.nodeStyle,a.edgeStyle].every(x=>style.unit.includes(x[0])),"graph defaults");
  return print(a,`export abstract class Labeller<@a,Node,Edge> {
${notes("graph_id",1)}    abstract graph_id(): Id<@a>
${notes("node_id",1)}    abstract node_id(@index: Node): Id<@a>
${notes("node_shape",1)}    node_shape(@unused: Node): Option<LabelText<@a>> { return None }
${notes("node_label",1)}    node_label(@node: Node): LabelText<@a> { return @label(this.node_id(@node).name) }
${notes("edge_label",1)}    edge_label(@edge: Edge): LabelText<@a> { return @edgeText(${JSON.stringify(literal(a.text)).replaceAll("@","\\u0040")}) }
${notes("node_style",1)}    node_style(@n: Node): Style { return Style.@nodeStyle }
${notes("edge_style",1)}    edge_style(@e: Edge): Style { return Style.@edgeStyle }
}`);
}

export function aliases(d:Entry,name:string){
  const a=read(d.d.row,"pub type "+name+"<'@a,@n>=Cow<'@a,[@n]>;");
  return print(a,"export type "+name+"<@a,@n> = Cow<@a,@n[]>");
}
export function graphWalk(d:Entry,notes:Notes){
  const a=read(d.d.row,`pub trait GraphWalk<'@a>{
    type Node:Clone;type Edge:Clone;
    fn nodes(&'@a self)->Nodes<'@a,Self::Node>;
    fn edges(&'@a self)->Edges<'@a,Self::Edge>;
    fn source(&'@a self,@source:&Self::Edge)->Self::Node;
    fn target(&'@a self,@target:&Self::Edge)->Self::Node;
  }`);
  return print(a,`export interface GraphWalk<@a,Node,Edge> {
${notes("nodes",1)}    nodes(): Nodes<@a,Node>
${notes("edges",1)}    edges(): Edges<@a,Edge>
${notes("source",1)}    source(@source: Edge): Node
${notes("target",1)}    target(@target: Edge): Node
}`);
}

// Rust str::replace replaces every non-overlapping match literally. Dollar
// sequences in the replacement must not activate JS substitution syntax.
export function replaceCharacters(d:Entry){
  const a=read(d.d.row,"pub fn @escape(@s:&str)->String @@body");
  const body=inside(a.body),out=[print(a,"export function @escape(@s: str): string {\n    return @s")];
  need(body[0]===a.s[0]&&body.length>1,"replace receiver");
  for(let i=1;i<body.length;i+=7){
    const b=read(body.slice(i,i+7),".replace(@@char,@@replacement)");
    const c=b.char[0];
    need(c.startsWith("'")&&c.endsWith("'"),"char pattern");
    const from=decodeRustString(c.slice(1,-1)),to=literal(b.replacement);
    need([...from].length===1,"one scalar");
    const scalar=JSON.stringify(from).slice(1,-1).replaceAll("'","\\'");
    out.push("        .replaceAll('"+scalar+"', "+JSON.stringify(to.replaceAll("$","$$$$"))+")");
  }
  return [...out,"}"].join("\n");
}

export function labelVariants(d:Entry){
  const a=read(d.d.row,"pub enum LabelText<'@a> @@tags");
  const names=parts(inside(a.tags)).map(p=>typeName(read(p,"@name(Cow<'@a,str>)",a).name[0]));
  need(names.length&&new Set(names).size===names.length,"distinct string variants");
  return {names,life:typeName(a.a[0])};
}

export function labelMethods(d:Entry,names:Row,notes:Notes){
  const a=read(d.d.row,String.raw`impl<'@a>LabelText<'@a>{
    pub fn @label<@S:Into<Cow<'@a,str>>>(@l:@S)->LabelText<'@a>{@plain(@l.into())}
    pub fn @html<@T:Into<Cow<'@a,str>>>(@h:@T)->LabelText<'@a>{@rich(@h.into())}
    fn escape_char<@F>(@c:char,mut @f:@F)where @F:FnMut(char),{
      match @c{'\\'=>@f(@c),_=>{for @x in @c.escape_default(){@f(@x)}}}
    }
    fn escape_str(@s:&str)->String{
      let mut @out=String::with_capacity(@s.len());
      for @v in @s.chars(){LabelText::escape_char(@v,|@e|@out.push(@e));}
      @out
    }
    pub fn to_dot_string(&self)->String{match *self @@arms}
  }`);
  const cases=matchRows(["match","*","self",...a.arms],3),todo=new Set(names);
  need(cases&&todo.has(a.plain[0])&&todo.has(a.rich[0])&&a.c[0]!==a.f[0],"string labels");
  const code=cases.map(({pattern,expr})=>{
    const p=read(pattern,"@tag(ref @s)");
    need(todo.delete(p.tag[0])&&p.s[0]==="s","one text binding");
    const r=read(expr,"format!@@args");
    const args=parts(inside(r.args,"(")),fmt=literal(args[0]);
    let value:string;
    if(args.length===1&&fmt.split("{s}").length===2&&!/[{}]/.test(fmt.replace("{s}","")))value="s";
    else{
      need(args.length===2&&fmt.split("{}").length===2&&!/[{}]/.test(fmt.replace("{}","")),"one string placeholder");
      if(bind(args[1],"@s.escape_default()",p))value="escape_default(s)";
      else{read(args[1],"LabelText::escape_str(@s)",p);value="LabelText.escape_str(s)";}
    }
    return '            case '+JSON.stringify(p.tag[0])+': return format('+JSON.stringify(fmt).replaceAll("@","\\u0040")+', '+value+')';
  });
  need(!todo.size,"exhaustive text formatting");
  const x=[a.c[0],a.f[0]].includes(a.x[0])?["x","ch","scalar"].find(k=>k!==a.c[0]&&k!==a.f[0]):typeName(a.x[0]);
  return print(a,`export const LabelText = impl.LabelText({
${notes(a.label[0],1)}    @label<@a,@S extends Cow<@a,str>>(@l: @S): LabelText<@a> { return @plain(@l) },
${notes(a.html[0],1)}    @html<@a,@T extends Cow<@a,str>>(@h: @T): LabelText<@a> { return @rich(@h) },
${notes("escape_char",1)}    escape_char(@c: char, @f: (c: char) => void) {
        if (@c === '\\\\') @f(@c)
        else { for (const ${x} of escape_default(@c)) { @f(${x}) } }
    },
${notes("escape_str",1)}    escape_str(@s: str): string {
        let @out = String()
        for (const @v of @s) { LabelText.escape_char(@v, @e => @out += @e) }
        return @out
    },
${notes("to_dot_string",1)}    to_dot_string<@a>(self: LabelText<@a>): string {
        const { s } = self
        switch (self.tag) {
${code.join("\n")}
        }
    }
})`);
}

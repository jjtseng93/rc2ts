// A payload that wraps a record and a payload that carries a byte span.
// Bind each pattern to the declared constructors, including references in
// the or-patterns and the separate mutating operations on those spans.
import {formatTranslation} from "./conversion-flags";
import {sections,distinct} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import type {Capture} from "./record-repetitions";
import {requireShape} from "./record-repetitions";
import {members} from "./scalar-cursor";
import {need} from "./traversal-model";
import {substitute} from "./visitor-walker";

type Item=ReturnType<typeof sections>["items"][number];

function emit(item:Item,code:string,a:Capture){
  return [...item.docs,...item.comments,substitute(code,a)].join("\n");
}

function constructors(item:Item,a:Capture){
  requireShape(item.body,`#[derive(Clone,PartialEq,Debug)] pub(crate) enum @Substitution<'@variant_life>{
    @Case(@Format<'@variant_life>),@Escape((usize,usize)),
  }`,a);
  distinct([a.Case,a.Escape]);
  return emit(item,`export type @Substitution = Variant<{
    @Case: @Format,
    @Escape: [usize, usize],
}>;`,a);
}

function stringify(item:Item,a:Capture){
  const rows=members(item.body,"impl ToString for @Substitution<'_>",a);
  need(rows.length===1,"one display method");
  const b={...a},escaped=JSON.stringify(a.marker.repeat(2));
  requireShape(rows[0],`fn to_string(&self)->String{
    match self{
      @Substitution::@Case(@fmt)=>@fmt.span.into(),
      @Substitution::@Escape(_)=>${escaped}.into(),
    }
  }`,b);
  return emit(item,`export const @Substitution = impl.ToString({
    to_string_fn(self): String {
        return match.str(self,
            @Substitution.@Case, @fmt => @fmt.span,
            @Substitution.@Escape, _ => ${escaped},
        );
    },
}, impl.@Substitution({`,b);
}

function method(row:Row,a:Capture){
  const b={...a},head=row.slice(0,row.indexOf("{"));
  if(head.includes("Result")){
    requireShape(row,`pub(crate) fn @translate(&self)->Result<String,Option<String>>{
      match self{
        @Substitution::@Case(@fmt)=>@fmt.@fmtTranslate(),
        @Substitution::@Escape(_)=>Err(None),
      }
    }`,b);
    a.translate=b.translate;
    a.fmtTranslate=b.fmtTranslate;
    a.trans_fn=b.trans_fn=b.translate+"_fn";
    return substitute(`    @trans_fn(self): Result<String, Option<String>> {
        return match.result(self,
            @Substitution.@Case, @fmt => @fmt.@fmtTranslate(),
            @Substitution.@Escape, _ => Err(None),
        );
    },`,b);
  }
  if(head.includes("mut")){
    requireShape(row,`pub(crate) fn @set_position(&mut self,@left:usize,@right:usize){
      match self{
        @Substitution::@Case(@fmt)=>@fmt.position=InnerSpan::new(@left,@right),
        @Substitution::@Escape(@pos)=>*@pos=(@left,@right),
      }
    }`,b);
    distinct([b.left,b.right,b.fmt,b.pos,"self","InnerSpan"]);
    a.set_position=b.set_position;
    a.set_fn=b.set_fn=b.set_position+"_fn";
    return substitute(`    @set_fn(self, @left: usize, @right: usize) {
        match.pos_mut(self,
            @Substitution.@Case, @fmt => { @fmt.position = InnerSpan.new(@left, @right); },
            @Substitution.@Escape, @pos => { @pos.splice(0, 2, @left, @right); },
        );
    },`,b);
  }
  requireShape(row,`pub(crate) fn @position(&self)->InnerSpan{
    match self{
      @Substitution::@Case(@fmt)=>@fmt.position,
      &@Substitution::@Escape((@left,@right))=>InnerSpan::new(@left,@right),
    }
  }`,b);
  distinct([b.left,b.right,"InnerSpan"]);
  a.position=b.position;
  a.pos_fn=b.pos_fn=b.position+"_fn";
  return substitute(`    @pos_fn(self): InnerSpan {
        return match.pos(self,
            @Substitution.@Case, @fmt => @fmt.position,
            @Substitution.@Escape, ([@left, @right]) => InnerSpan.new(@left, @right),
        );
    },`,b);
}

function operations(item:Item,a:Capture){
  const rows=members(item.body,"impl @Substitution<'_>",a);
  need(rows.length===3,"substitution operations");
  const lines=rows.map(r=>method(r,a));
  distinct([a.translate,a.position,a.set_position,"show","ops","parts","variants","to_string"]);
  return [...item.docs,...item.comments,...lines,"}));"].join("\n");
}

function payload(item:Item,a:Capture){
  requireShape(item.body,`#[derive(Clone,PartialEq,Debug)]pub(crate) struct @Format<'@payload>{
    span:&'@payload str,parameter:Option<u16>,flags:&'@payload str,width:Option<@Num>,
    precision:Option<@Num>,length:Option<&'@payload str>,type_:&'@payload str,position:InnerSpan,
  }`,a);
  return emit(item,`export interface @Format extends Translate {
    span: string,
    parameter: Option<u16>,
    flags: string,
    width: Option<@Num>,
    precision: Option<@Num>,
    length: Option<string>,
    type_: string,
    position: InnerSpan,
}`,a);
}

function counts(item:Item,a:Capture){
  requireShape(item.body,`#[derive(Copy,Clone,PartialEq,Debug)]enum @Num{
    @Literal(u16),@Arg(u16),@Next,
  }`,a);
  distinct([a.Literal,a.Arg,a.Next]);
  return emit(item,`export type @Num = Variant<{
    @Literal: u16,
    @Arg: u16,
    @Next: null,
}>;`,a);
}

function numberMethods(item:Item,a:Capture){
  const rows=members(item.body,"impl @Num",a);
  need(rows.length===2,"count methods");
  const b={...a};
  requireShape(rows[0],`fn @from_str(@s:&str,@arg:Option<&str>)->Option<Self>{
    if let Some(@arg)=@arg{@arg.parse().ok().map(@Num::@Arg)}
    else if @s=="*"{Some(@Num::@Next)}else{@s.parse().ok().map(@Num::@Literal)}
  }`,b);
  const literal=rows[1].filter(t=>t.startsWith('"'));
  need(literal.length===3,"numeric format literals");
  requireShape(rows[1],`fn @numTranslate(&self,@out:&mut String)->std::fmt::Result{
    use std::fmt::Write;
    match *self{
      @Num::@Literal(@n)=>write!(@out,${literal[0]}),
      @Num::@Arg(@k)=>{
        let @k=@k.checked_sub(1).ok_or(std::fmt::Error)?;
        write!(@out,${literal[1]})
      }
      @Num::@Next=>write!(@out,"*"),
    }
  }`,b);
  need(literal[0]===JSON.stringify("{"+b.n+"}")&&literal[1]===JSON.stringify("{"+b.k+"}$"),"captured numbers");
  a.from_str=b.from_str;
  a.numTranslate=b.numTranslate;
  distinct([b.s,b.arg,"parse","Some","None",b.Num]);
  distinct([a.Literal,a.Arg,a.Next,a.from_str]);
  need(b.n!==b.out&&b.k!==b.out,"ambiguous number");
  return emit(item,`export const @Num = impl.@Num({
    @from_str(@s: string, @arg: Option<str>): Option<@Num> {
        if (@arg !== None) {
            return parse(@arg.to_string()).ok().map_arg(@Num.@Arg);
        } else if (@s === "*") {
            return Some(@Num.@Next);
        } else {
            return parse(@s).ok().map_num(@Num.@Literal);
        }
    },
    @numTranslate(self, @out: String.Buffer): std.fmt.Result {
        return match.num(self,
            @Num.@Literal, @n => write(@out, ${literal[0]}, @n),
            @Num.@Arg, @k => {
                if (@k === 0) return Err(std.fmt.Error);
                @k -= 1;
                return write(@out, ${literal[1]}, @k);
            },
            @Num.@Next, () => write(@out, "*"),
        );
    },
});`,b);
}

export function directiveMethods(items:Item[],a:Capture){
  const [sub,show,ops,fmt,translate,num,numMethods]=items;
  const declarations=[constructors(sub,a),stringify(show,a),operations(ops,a),payload(fmt,a)];
  const count=counts(num,a),methods=numberMethods(numMethods,a);
  const strings=members(translate.body,"impl @Format<'_>",a);
  need(strings.length===1,"conversion method");
  declarations.push([...translate.docs,...translate.comments,formatTranslation(strings[0],a)].join("\n"),count,methods);
  return declarations;
}

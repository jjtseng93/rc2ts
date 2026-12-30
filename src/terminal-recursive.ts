import {bind,inside,print,read,type Captures} from "./choice-head";
import {matchArms,parts,top} from "./fragment";
import type {Row} from "./item-syntax";
import {indent} from "./record-code";
import {ensure} from "./sequence-expr";
import type {ParserItems} from "./terminal-parser-items";

// Translate the ordered first-match table, including the top-level and
// preceding-character guards. A matching parser can itself return None.
// Falling through to the next parser in that case would consume extra text.
function firstMatch(p:ParserItems,a:Captures){
  function check(id:string){ensure(p.bytes.has(id));}
  function action(row:Row){
    const body=row[0]==="{"?inside(row):row;
    for(const key of ["block","unordered","ordered"]){
      if(bind(body,"Some(@"+key+"(@loop))",a))return print(a,"Some(@"+key+"(@loop))");
    }
    for(const key of ["inline","heading"]){
      if(bind(body,"@"+key+"(@loop)",a))return print(a,"@"+key+"(@loop)");
    }
    if(bind(body,"Some((@tree::HorizontalRule,@newline(@loop).1))",a))
      return print(a,"new @parsed(@tree.HorizontalRule(), @newline(@loop)[1])");
    if(bind(body,"@link(@loop,@top&&@prev==@prevType::Newline)",a))
      return print(a,"@link(@loop, @top && @prev === @prevType.Newline)");
    const simple=bind(body,"@simple(@loop,@start,@end,@po::@flag,@tree::@kind)",a);
    if(simple){
      check(simple.start[0]);check(simple.end[0]);
      const tag=p.vars.get(simple.kind[0]);
      ensure(["None","TrimNoEsc"].includes(simple.flag[0])&&tag?.tuple&&tag.types.join()==="string");
      return print(simple,"@simple(@loop, @start, @end, @po.@flag, @treeFn.@kind())");
    }
    const b=read(body,`let @tt_fn=|@arg|@tree::Link{disp:@arg,@arg};
      let @ret=@simple(@loop,@start,@end,@po::None,@tt_fn);
      match @ret{Some((@tree::Link{disp,..},_))if disp.chars().all(|@ch|@chars.contains(@ch))=>{@ret}_=>None,}`,a);
    check(b.start[0]);check(b.end[0]);
    ensure(b.arg[0]==="link"&&p.texts.has(b.chars[0]));
    return print(b,`(() => {
    const @tt_fn = @treeFn.Link();
    const @ret = @simple(@loop, @start, @end, @po.None, @tt_fn);
    if (@ret && @ret.tree.kind === "Link") {
        const { disp } = @ret.tree;
        for (const @ch of disp) if (!@chars.includes(@ch)) return None;
        return @ret;
    }
    return None;
})()`);
  }
  let fallback=false;
  const lines:Row=[];
  for(const {pattern,value} of matchArms(inside(a.rules))){
    ensure(!fallback);
    if(bind(pattern,"(_, Escape | _)")){
      ensure(bind(value,"None"));lines.push("None;");fallback=true;continue;
    }
    const i=top(pattern,"if"),head=pattern.slice(0,i),test=pattern.slice(i+1),conditions:Row=[];
    if(!bind(head,"_")){
      const elements=parts(inside(head,"("));
      ensure(elements.length===2&&["true","_"].includes(elements[0].join(" ")));
      if(elements[0][0]==="true")conditions.push("@top");
      const prev=parts(elements[1],"|").map(part=>{
        ensure(part.length===1&&["Newline","Whitespace","Escape"].includes(part[0]));
        return "@prev === "+part[0];
      });
      ensure(prev.length>0);conditions.push(prev.length===1?prev[0]:"("+prev.join(" || ")+")");
    }
    const starts=bind(test,"@loop.starts_with(@pat)",a);
    if(starts){check(starts.pat[0]);conditions.push("@loop.starts_with("+starts.pat[0]+")");}
    else if(bind(test,"@unordered_start(@loop)",a))conditions.push("@unordered_start(@loop)");
    else {read(test,"@ordered_start(@loop).is_some()",a);conditions.push("@ordered_start(@loop) !== None");}
    lines.push(print(a,conditions.join(" && "))+" ?\n"+indent(action(value))+" :");
  }
  ensure(fallback);
  return indent(indent(lines.join("\n")));
}

export function recursive(p:ParserItems){
  p.fn("entry","(@txt:&str)->@stream<'_>","(@txt: str): @stream",
    "let @ctx=@context{top_block:true,prev:@prevType::Newline};@normalize(@recursive(@txt.trim().as_bytes(),@ctx),&mut Vec::new())",
    `const @ctx = { top_block: true, prev: @prevType.Newline };
return @normalize(@recursive(b(str.trim(@txt)), @ctx), []);`);
  p.fn("recursive","<'@a>(@buf:&'@a [u8],@ctx:@context)->@stream<'@a>","(@buf: Bytes, @ctx: @context): @stream",
    String.raw`use @opt as @po;use @prevType::{Escape,Newline,Whitespace};
    let mut @out:Vec<@tree<'@a>>=Vec::new();let @context{top_block:@top,mut @prev}=@ctx;
    let mut @wip=@buf;let mut @loop=@wip;
    while !@loop.is_empty(){
      let @next=match @loop[0]{b'\n'=>Newline,b'\\'=>Escape,@x if @x.is_ascii_whitespace()=>Whitespace,_=>@prevType::Any,};
      let @res:@result<'_>=match(@top,@prev)@@rules;
      if let Some((@item,@rest))=@res{
        let @before=&@wip[..(@wip.len()-@loop.len())];
        if !@before.is_empty(){let @text=str::from_utf8(@before).unwrap();@out.push(@tree::PlainText(@text));}
        @out.push(@item);@wip=@rest;@loop=@rest;
      }else{
        @loop=&@loop[1..];
        if @loop.is_empty()&&!@wip.is_empty(){
          let @last=str::from_utf8(@wip).unwrap();@out.push(@tree::PlainText(@last));
        }
      };@prev=@next;
    }@stream(@out)`,a=>print(a,`const @po = @opt;
const { Escape, Newline, Whitespace } = @prevType;
const @out: @tree[] = [];
let { top_block: @top, prev: @prev } = @ctx;
let @wip = @buf;
let @loop = @wip;
while (!@loop.is_empty()) {
    const @x = @loop.at(0);
    const @next = @x === 10 ? Newline : @x === 92 ? Escape :
        is_ascii_whitespace(@x) ? Whitespace : @prevType.Any;
    const @res: @result =
`)+firstMatch(p,a)+print(a,`
    if (@res) {
        const { tree: @item, rest: @rest } = @res;
        const @before = @wip.slice(0, @wip.len() - @loop.len());
        if (!@before.is_empty()) {
            const @text = str.from_utf8(@before).unwrap();
            @out.push(@tree.PlainText(@text));
        }
        @out.push(@item);
        @wip = @rest;
        @loop = @rest;
    } else {
        @loop = @loop.slice(1);
        if (@loop.is_empty() && !@wip.is_empty()) {
            const @last = str.from_utf8(@wip).unwrap();
            @out.push(@tree.PlainText(@last));
        }
    }
    @prev = @next;
}
return @stream.from(@out);`));
}

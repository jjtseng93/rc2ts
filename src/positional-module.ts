// Tuple variants carrying a shared (start, end) and a lazy iterator over
// the remaining borrowed input. Variant constructors are checked at their
// defining scope, independently of the spelling used by an importer.
import {conversionApi} from "./conversion-api";
import {directiveMethods} from "./conversion-directives";
import {scanStates,flagPattern} from "./conversion-states";
import {sections,distinct} from "./expansion-bridge";
import {parts,type Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {MethodSyntax} from "./method-syntax";
import {positionalApi} from "./positional-api";
import {typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {requireShape,type Capture} from "./record-repetitions";
import {cursorProjection,localModule,members,scalarTypes} from "./scalar-cursor";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";
import {substitute} from "./visitor-walker";

type Item=ReturnType<typeof sections>["items"][number];

function render(item:Item,text:string,a:Capture){
  return [...item.docs,...item.comments,substitute(text,a)].join("\n");
}

// Recover the local type, all constructor names and the arity of the final
// capture. Do not accept a fourth case or an unmodelled payload.
function tupleEnum(item:Item,a:Capture){
  const row=item.body,open=row.indexOf("{");
  requireShape(row.slice(0,open),
    "#[derive(Clone,PartialEq,Debug)] pub(crate) enum @Substitution<'@variant_life>",a);
  const slots=parts(row.slice(open+1,-1));
  need(slots.length===3,"expected indexed, named, and escape variants");
  requireShape(slots[0],"@Ordinal(u8,(usize,usize))",a);
  requireShape(slots[1],"@Name(&'@variant_life str,(usize,usize))",a);
  requireShape(slots[2],"@Escape((usize,usize))",a);
  distinct([a.Ordinal,a.Name,a.Escape]);
  return render(item,`export type @Substitution = Variant<{
    @Ordinal: [u8, [usize, usize]],
    @Name: [str, [usize, usize]],
    @Escape: [usize, usize],
}>;`,a);
}

function matchArms(row:Row,a:Capture,result:boolean){
  const c=new MethodSyntax(row);
  c.need("match","self");
  const arms=parts(c.group("{"));
  c.done();
  need(arms.length===3,"positional match arms");
  const callbacks=arms.map((arm,i)=>{
    const id=[a.Ordinal,a.Name,a.Escape][i];
    const p=new MethodSyntax(arm);
    p.need(a.Substitution,"::",id);
    const args=p.group("(");
    p.need("=>");
    if(i===2){
      requireShape(args,"_",{});
      if(result)requireShape(p.rest(),"Err(None)",{});
      else{
        const lit=p.take();
        need(lit===JSON.stringify(a.marker.repeat(2)),"escape text");
        p.need(".","into","(",")");p.done();
      }
      return a.Substitution+"."+id+", (_) => "+(result?"Err(None)":JSON.stringify(a.marker.repeat(2)));
    }
    const b:Capture={};
    requireShape(args,"@n,_",b);
    const n=typeName(b.n),pattern=result?"{{{}}}":a.marker+"{"+n+"}";
    const literal=JSON.stringify(pattern);
    requireShape(p.rest(),result?"Ok(format!("+literal+",@n))":"format!("+literal+")",b);
    const format="format("+literal+", "+n+")";
    return a.Substitution+"."+id+", ("+n+", _) => "+(result?"Ok("+format+")":format);
  });
  return "        return match."+(result?"result":"str")+"(self,\n"+
    callbacks.map(callback=>"            "+callback+",").join("\n")+"\n        );";
}

function displayMethod(item:Item,a:Capture){
  const methods=members(item.body,"impl ToString for @Substitution<'_>",a);
  need(methods.length===1,"ToString item");
  const c=new MethodSyntax(methods[0]);
  c.need("fn","to_string","(","&","self",")","->","String");
  const arms=matchArms(c.group("{"),a,false);
  c.done();
  return render(item,`export const @Substitution = impl.ToString({
    to_string(self): String {
${arms}
    },
}, impl.@Substitution({`,a);
}

// An or-pattern binds the same location in every arm. Return the location
// itself so a write through *pos reaches the underlying variant.
function location(c:MethodSyntax,a:Capture,mut:boolean){
  const b={...a};
  c.need("let");
  requireShape(c.group("("),"Self::@Ordinal(_,@index)|Self::@Name(_,@index)|Self::@Escape(@index)",b);
  c.need("=","self",";");
  const id=typeName(b.index),slot=mut?"pos_mut":"pos";
  return {b,ts:substitute(`        let ${id} = match.${slot}(self,
            Self.@Ordinal, (_, ${id}) => ${id}, Self.@Name, (_, ${id}) => ${id}, Self.@Escape, ${id} => ${id},
        );`,b)};
}

function operations(item:Item,a:Capture){
  const ops=members(item.body,"impl @Substitution<'_>",a);
  need(ops.length===3,"substitution operations");
  const code=ops.map(row=>{
    const open=row.indexOf("{"),body=new MethodSyntax(row.slice(open+1,-1)),head=row.slice(0,open);
    if(head.includes("Result")){
      requireShape(head,"pub(crate) fn @translate(&self)->Result<String,Option<String>>",a);
      return `    @translate(self): Result<String, Option<String>> {
${matchArms(body.rest(),a,true)}
    },`;
    }
    if(head.includes("mut")){
      const b={...a};
      requireShape(head,"fn @set_position(&mut self,@start:usize,@end:usize)",b);
      a.set_position=b.set_position;
      const slot=location(body,b,true);
      requireShape(body.rest(),"*@index=(@start,@end);",slot.b);
      distinct([b.start,b.end,slot.b.index,"self"]);
      return substitute(`    @set_position(self, @start: usize, @end: usize) {
${slot.ts}
        @index.splice(0, 2, @start, @end);
    },`,slot.b);
    }
    requireShape(head,"pub(crate) fn @position(&self)->InnerSpan",a);
    const slot=location(body,a,false);
    requireShape(body.rest(),"InnerSpan::new(@index.0,@index.1)",slot.b);
    return substitute(`    @position(self): InnerSpan {
${slot.ts}
        return InnerSpan.new(@index[0], @index[1]);
    },`,slot.b);
  });
  distinct([a.position,a.set_position,a.translate,"to_string","data","methods","display","factories"]);
  return render(item,code.join("\n")+"\n}));",a);
}

function iterator(items:Item[],a:Capture){
  const [entry,record,block]=items,formatted=!!a.Format;
  requireShape(entry.body,
    "pub(crate) fn @iter(@src:&str,@origin:usize)->@Substitutions<'_>{@Substitutions{@src,@offset:@origin}}",a);
  requireShape(record.body,
    "pub(crate) struct @Substitutions<'@iter_life>{@src:&'@iter_life str,@offset:usize,}",a);
  distinct([a.src,a.offset,"next","size_hint"]);
  const ops=members(block.body,"impl<'@iter_life>Iterator for @Substitutions<'@iter_life>",a);
  need(ops.length===3,"iterator methods");
  requireShape(ops[0],"type Item=@Substitution<'@iter_life>;",a);
  requireShape(ops[1],`fn next(&mut self)->Option<Self::Item>{
    let (mut @sub,@tail)=@parse(self.@src)?;
    self.@src=@tail;
    let InnerSpan{start,end}=@sub.@position();
    @sub.@set_position(start+self.@offset,end+self.@offset);
    self.@offset+=end;
    Some(@sub)
  }`,a);
  const bound=formatted?"Math.floor(self.@src.len() / 2)":"self.@src.len()";
  requireShape(ops[2],"fn size_hint(&self)->(usize,Option<usize>){(0,Some(self.@src.len()"+(formatted?" / 2":"")+"))}",a);
  const unpack=formatted?"part:@sub, rest:@tail=self.@src":
    (a.sub==="sub"?"sub":"sub: @sub")+", "+(a.tail==="tail"?"tail":"tail: @tail")+" = self.@src";
  distinct([a.sub,a.tail,"start","end","self"]);
  return [
    render(entry,`export function @iter(@src: str, @origin: usize): @Substitutions {
    return @Substitutions({ @src, @offset: @origin });
}`,a),
    render(record,`export interface @Substitutions extends Iterator {
    @src: str,
    @offset: usize,
}`,a),
    render(block,`type Item = @Substitution;
export const @Substitutions = impl.Iterator({
    next${formatted?"_fn":""}(self): Option<Item> {
        let {${unpack}} = @parse(self.@src) ?? {};
        if (!@sub) return None;
        self.@src = @tail;
        let { start, end } = @sub.@position();
        @sub.@set_position(start + self.@offset, end + self.@offset);
        self.@offset += end;
        return Some(@sub);
    },
    size_hint${formatted?"_fn":""}(self): [usize, Option<usize>] {
        return [0, Some(${bound})];
    }
});`,a)
  ];
}

// Parse the early-return arms separately from the named substitution.
// The byte displacements are only valid for single-byte delimiters.
function scanHead(c:MethodSyntax,b:Capture){
  c.need("let");b.start=c.take();c.need("=",b.input,".","find","(");
  const ch=c.take();
  need(ch==="'"+b.marker+"'"&&b.marker.length===1,"mismatched delimiter");
  c.need(")","?",";","match",b.input,"[",b.start,"+","1","..","]",".","chars","(",")",".","next","(",")","?");
  const arms=new MethodSyntax(c.group("{"));
  arms.need(ch,"=>","return","Some");
  requireShape(arms.group("("),"(@Substitution::@Escape((@start,@start+2)),&@input[@start+2..])",b);
  arms.need(",");b.digit=arms.take();arms.need("@","'0'","..","=","'9'","=>");
  requireShape(arms.group("{"),`let @n=(@digit as u8)-b'0';
     return Some((@Substitution::@Ordinal(@n,(@start,@start+2)),&@input[@start+2..]));`,b);
  arms.need("_","=>","{","}");arms.done();
  c.need(b.cur,"::",b.new_at,"(",b.input,",",b.start,")");c.done();
  distinct([b.digit,b.n,b.start,b.input]);
  return substitute(`        let @start = @input.find(${ch});
        if (@start === None) return None;
        let @digit = @input.slice(@start + 1).chars().next();
        if (!@digit) return None;
        if (@digit.value === ${ch}) return Some(pair(@Substitution.@Escape([@start, @start + 2]), @input.slice(@start + 2)));
        if (@digit.is_ascii_digit()) {
            let @n = @digit.as_u8() - ${"0".charCodeAt(0)};
            return Some(pair(@Substitution.@Ordinal(@n, [@start, @start + 2]), @input.slice(@start + 2)));
        }
        @loc = @cur.@new_at(@input, @start);`,b);
}

function scan(item:Item,a:Capture){
  const c=new MethodSyntax(item.body),b={...a};
  c.need("fn",a.parse,"(");b.input=c.take();
  c.need(":","&","str",")","->","Option","<","(",a.Substitution,"<","'","_",">",",","&","str",")",">","{","let");
  b.loc=c.take();c.need("=");
  const head=scanHead(new MethodSyntax(c.group("{")),b);
  c.need(";","let",b.loc,"=",b.loc,".",b.advance,"(",")","?",";","let");
  requireShape(c.group("("),"@first,@inner",b);
  c.need("=",b.loc,".",b.next,"(",")","?",";","if","!");
  a.isHead=c.take();
  c.need("(",b.first,")","{","None","}","else");
  const rest=c.group("{");
  c.need("}");c.done();
  const {start: _, ...suffix} = b;
  const tail:Capture = {...suffix,isHead:a.isHead};
  requireShape(rest,`let @end=@skip(@inner,@isTail);
    let @slice=@loc.@between(@end).unwrap();
    let @start=@loc.@at-1;
    let @end_pos=@loc.@at+@slice.len();
    Some((@Substitution::@Name(@slice,(@start,@end_pos)),@end.@after()))
  `,tail);
  a.skip=tail.skip;a.isTail=tail.isTail;
  distinct([b.loc,b.first,b.inner,b.input]);
  distinct([b.loc,tail.start,tail.end,tail.end_pos,tail.slice]);
  return render(item,`export function @parse(@input: str): Option<pair<@Substitution, str>> {
    let @loc;
    {
${head}
    }
    @loc = @loc.@advance();
    if (!@loc) return None;
    let {cp: @first, self: @inner = @loc} = @loc.@next() ?? {};
    if (!@first) return None;
    if (!@isHead(@first)) {
        return None;
    } else {
        let @end = @skip(@inner, @isTail);
        let @slice = @loc.@between(@end)!;
        let @start = @loc.@at - 1;
        let @end_pos = @loc.@at + @slice.len();
        return Some(pair(@Substitution.@Name(@slice, [@start, @end_pos]), @end.@after()));
    }
}`,tail);
}

function skip(item:Item,a:Capture){
  const b={...a};
  requireShape(item.body,`fn @skip<@F>(mut @walk:@cur<'_>,mut @pred:@F)->@cur<'_>
    where @F:FnMut(${a.Format?"&":""}char)->bool, {
      loop { match @walk.@next(){
        Some((@c,@following)) if @pred(${a.Format?"&":""}@c)=>{@walk=@following;}
        _=>return @walk,
      }}
    }`,b);
  distinct([b.walk,b.pred,b.c,b.following,"pair"]);
  return render(item,`function @skip<@F extends (c: char) => bool>(@walk: @cur, @pred: @F): @cur {
    for (;;) {
        let pair = @walk.@next();
        if (pair) {
            let {cp: @c, self: @following} = pair;
            if (@pred(@c)) {
                @walk = @following;
                continue;
            }
        }
        return @walk;
    }
}`,b);
}

function ascii(item:Item,name:string){
  const b:Capture={name};
  requireShape(item.body,"fn @name(@c:char)->bool{@c.@method()||@c=='_'}",b);
  need(["is_ascii_alphabetic","is_ascii_alphanumeric","is_ascii_digit"].includes(b.method),"ASCII predicate");
  return render(item,`function @name(@c: char): bool {
    return @c.@method() || @c.value === '_';
}`,b);
}

export function positionalModule(tokens:Row,ctx:RecordIndex){
  const {items,imports,header,footer}=sections(tokens),s=ctx.scope;
  const formatted=items.some(i=>i.body.includes("u16")&&i.body.includes("struct"));
  need(items.length===(formatted?14:10),"positional scanner declarations");
  const a:Capture={};
  requireShape(imports,"use rustc_span::InnerSpan; use super::@cursor as @cur;",a);
  const cur=s.find([a.cur]);
  need(cur?.name===a.cursor&&cur.kind==="struct"&&cur.owner.local&&cur.owner.id===s.parent?.()?.id,"parent cursor");
  scalarTypes(s,["str","usize","char","bool","u8"],["Option","Some","None","String","ToString",
    "Iterator","Result","Ok","Err","Clone","Debug","PartialEq","format","FnMut"]);
  const cursor={...a};
  const path=cursorProjection(ctx,cur.owner,cursor);
  for(const key of ["at","new_at","next","advance","between","after"])a[key]=cursor[key];
  const parse=items[formatted?11:6];
  const find=parse.body.indexOf("find"),delimiter=parse.body[find+2];
  need(find>0&&/^'[!#$%&*:~]'$/.test(delimiter),"one-byte substitution delimiter");
  a.marker=delimiter[1];
  let body:Row;
  if(formatted){
    scalarTypes(s,["u16"],["Copy","matches","write"]);
    const write=s.find(["std","fmt","Write"]);
    need(write&&write.kind==="trait"&&!write.owner.local&&write.owner.id==="core::fmt","format writer");
    const [state,_,loop,flags]=items.slice(10);
    body=[...directiveMethods(items.slice(0,7),a),...iterator(items.slice(7,10),a),
      ...scanStates(state,parse,a),skip(loop,a),flagPattern(flags,a)];
    distinct([a.cur,a.Substitution,a.Substitutions,a.iter,a.parse,a.skip,a.isFlag,a.Format,a.Num,a.State,
      "Translate","Iterator","Item","match","pair","impl","and_then","format","parse","write","Stop","str"]);
  }else{
    const [record,display,block,entry,state,iter,_,loop,head,tail]=items;
    body=[tupleEnum(record,a),displayMethod(display,a),operations(block,a),
      ...iterator([entry,state,iter],a),scan(parse,a),skip(loop,a),ascii(head,a.isHead),ascii(tail,a.isTail)];
    distinct([a.cur,a.Substitution,a.Substitutions,a.iter,a.parse,a.skip,a.isHead,a.isTail,"Iterator","Item","match","pair","impl"]);
  }
  const range=innerSpan(ctx);
  ctx.provide(s,"api",(formatted?conversionApi:positionalApi)(a,localModule(s),range));
  return [...header,
    'import { InnerSpan, str, char, bool, '+(formatted?"u16":"u8")+', usize, Option, Result, String, Some, None, Ok, Err, Variant, '+
      (formatted?'Translate, impl, Iterator, match, pair, std, format, write, then_some, parse, is_some, byte_len, and_then, Stop':
        'Self, impl, Iterator, format, pair, match')+' } from '+JSON.stringify(ctx.relative(s,"api"))+';',
    'import { '+a.cursor+' as '+a.cur+' } from '+JSON.stringify(path)+';',
    ...body,...footer,""].join("\n");
}

export function innerSpan(ctx:RecordIndex,linked=false){
  const span=ctx.scope.find(["InnerSpan"]);
  need(span?.name==="InnerSpan"&&span.kind==="struct"&&span.owner.local&&span.owner.id==="rustc_span","byte range");
  signature(span.owner,"pub struct InnerSpan {pub start:usize,pub end:usize,}");
  signature(span.owner,"impl InnerSpan {pub fn new(start:usize,end:usize)->InnerSpan{InnerSpan{start,end}}}");
  const spanType=`type usize = number;

export type InnerSpan = {
    start: usize,
    end: usize,
}
export const InnerSpan = {
    new(start: usize, end: usize): InnerSpan {
        return {start, end}
    }
}
`;
  checkSimilarity(span.owner.id+"::"+span.name,
    `pub struct InnerSpan {pub start:usize,pub end:usize,}
impl InnerSpan {pub fn new(start:usize,end:usize)->InnerSpan{InnerSpan{start,end}}}`,spanType);
  const spec=ctx.provide(span.owner,"inner",spanType);
  return linked?spec:ctx.relative(span.owner,"inner");
}

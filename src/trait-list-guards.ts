// Let-else moves its binding into the enclosing scope. Each failure
// branch still sees the old variable, even when the pattern shadows it.
import {bind,braces,inside,print,read,type Captures} from "./choice-head";
import type {Row} from "./item-syntax";
import {indent} from "./record-code";
import {typeName} from "./record-fields";
import {matchRows} from "./record-repetitions";
import {itemEnd} from "./rust";
import {need} from "./traversal-model";

export class Guards{
  pos=0;
  readonly lines:Row=[];
  constructor(readonly tokens:Row,readonly notes:Map<number,Row>,readonly base=0){}
  take(){
    const end=itemEnd(this.tokens,this.pos);
    need(end>this.pos,"expected statement");
    const part=this.tokens.slice(this.pos,end);
    for(let j=this.pos;j<end;j++)this.lines.push(...this.notes.get(j+this.base)??[]);
    this.pos=end;
    return part;
  }
  // Retain all three non-overlapping variants, in their original order.
  list(a:Captures){
    const row=this.take();
    a=read(row,"let @list=match @args @@branches;",a);
    const cases=matchRows(row.slice(3,-1),2);
    need(cases?.length===3,"expected argument match");
    const remaining=new Set(["NoArgs","List","NameValue"]),lines:Row=[];
    for(const {pattern,expr} of cases){
      const tag=pattern[2];
      need(remaining.delete(tag),"argument variant");
      if(tag==="NoArgs"){
        read(pattern,"ArgParser::NoArgs");
        a=read(expr,"return Some(AttributeKind::@variant(None))",a);
        lines.push(print(a,'case "NoArgs": return Some(AttributeKind.@variant(None));'));
      }else if(tag==="List"){
        const p=read(pattern,"ArgParser::List(@arg)");
        read(expr,"@arg",p);
        lines.push('case "List": break;');
      }else{
        read(pattern,"ArgParser::NameValue(_)");
        a=read(expr,"let @attr=@cx.attr_span;@cx.adcx().expected_list_or_no_args(@attr);return None;",a);
        lines.push(print(a,'case "NameValue": '+braces("const @attr = @cx.attr_span;\n@cx.adcx().expected_list_or_no_args(@attr);\nreturn None;")));
      }
    }
    this.lines.push(print(a,"switch (@args.tag) ")+braces(lines.join("\n")),print(a,"const @list = @args.v0;"));
    return a;
  }
  guard(name:string,value:string,fail:string,check=name+" === None"){
    this.lines.push("const "+name+" = "+value+";","if ("+check+") "+braces(fail+";\nreturn None;"));
  }
  // The same checked word pipeline works both after next() and inside
  // the tail loop. Parse the supplied diagnostic at each failing step;
  // never guess a span or a replacement set from the type name.
  word(a:Captures,receiver:Row,operand:string,loop:boolean){
    const report=(row:Row,source:Row,access:string,field:boolean)=>{
      const env={cx:a.cx,source};
      const e=read(inside(row),"@cx.adcx().@method(@source.span"+(field?"":"()")+"@@@tail;return None;",env);
      const fn=e.method[0];
      const prefix=a.cx[0]+".adcx()."+fn+"("+access+".span"+(field?"":"()");
      if(fn==="expected_identifier"){
        read(e.tail,")");
        return prefix+")";
      }
      need(fn==="expected_specific_argument","word error method");
      const lookup=read(e.tail,",@family::@set())");
      if(a.family)need(a.family[0]===lookup.family[0]&&a.set[0]===lookup.set[0],"inconsistent expected values");
      a={...a,...lookup};
      return prefix+print(lookup,", @family.@set())");
    };
    const meta=this.take();
    const p=bind(meta,"let Some(@meta)=@source.meta_item() else @@failure;",{source:receiver})??
      read(meta,"let MetaItemOrLitParser::MetaItemParser(@meta)=@source else @@failure;",{source:receiver});
    const name=loop?typeName(p.meta[0]):"meta";
    this.guard(name,operand+".meta_item()",report(p.failure,receiver,operand,false));
    read(this.take(),"@cx.expect_no_args(@meta.args())?;",{cx:a.cx,meta:p.meta});
    this.lines.push("if ("+a.cx[0]+".expect_no_args("+name+".args()) === None) return None;");
    const w=read(this.take(),"let Some(@word)=@meta.path().word() else @@failure;",{meta:p.meta});
    const id=loop?"ident":"word";
    this.guard(id,name+".path().word()",report(w.failure,p.meta,name,false));
    const val=read(this.take(),"let Ok(@value)=@ty::from_str(@word.as_str()) else @@failure;",{word:w.word});
    const variable=loop?"converted":typeName(val.value[0]);
    this.guard(variable,print(val,"@ty.from_str("+id+".as_str())"),report(val.failure,w.word,id,true),"!"+variable+".ok");
    need(a.family?.[0]===val.ty[0],"word parse type must supply expected symbols");
    return {type:a.family,set:a.set,value:val.value,name};
  }
  lookahead(a:Captures){
    const data=read(this.take(),`let @width=if let Some(@candidate)=@items.peek()
      &&let MetaItemOrLitParser::Lit(@literal)=@candidate
      &&let LitKind::Int(@integer,_)=@literal.kind
      &&let Ok(@number)=@integer.0.try_into(){_=@items.next();@number}else{@@defaultValue};`,{items:a.items});
    const init=data.defaultValue[0];
    need(/^(0|[1-9][0-9]*)$/.test(init)&&Number(init)<=0xffffffff,"u32 fallback");
    this.lines.push(print(data,`let @width = ${init};
const next = @items.peek();
if (next !== None && next.tag === MetaItemOrLitParser.Lit && next.lit.kind.tag === LitKind.Int) {
    const parsed = u32.try_from(next.lit.kind.int.get());
    if (parsed.ok) {
        @items.next();
        @width = Number(parsed.value);
    }
}`));
    return data.width;
  }
  collect(a:Captures){
    a=read(this.take(),"let mut @values=ThinVec::new();",a);
    const row=this.take();
    const loop=read(row,"for @iterator in @items @@body",a);
    const child=new Guards(inside(loop.body),new Map());
    child.lines.push(print(a,"const item = @items.next();"),"if (item === None) break;");
    const result=child.word({cx:a.cx},loop.iterator,"item",true);
    read(child.take(),"@values.push(@value);",{values:a.values,value:result.value});
    need(child.pos===child.tokens.length,"unconsumed loop");
    child.lines.push(print(a,"@values.push(converted.value);"));
    a={...a,Element:result.type,itemsSet:result.set,current:[result.name]};
    this.lines.push(print(a,"const @values = ThinVec.new<@Element>();"),"for (;;) "+braces(child.lines.join("\n")));
    a=read(this.take(),`let Some(@last)=@values.pop() else {
      @cx.adcx().expected_specific_argument(@list.span.with_lo(@list.span.hi()),@Element::@itemsSet(),);return None;
    };`,a);
    this.guard(typeName(a.last[0]),print(a,"@values.pop()"),print(a,"@cx.adcx().expected_specific_argument(\n"+
      indent("@list.span.with_lo(@list.span.hi()),\n@Element.@itemsSet(),")+"\n)"),a.last[0]+" === undefined");
    return a;
  }
}

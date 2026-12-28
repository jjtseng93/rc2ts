// Predicate parsing short-circuits on Err. In particular, a malformed
// nested filter must leave the rest of the input iterator untouched.
import {bind,braces,fn,inside,print,read,type Captures} from "./choice-head";
import {symbolTest,type Keys} from "./directive-format";
import {matchArms,parts} from "./fragment";
import type {Row} from "./item-syntax";
import {indent,stringToken} from "./record-code";
import type {Declaration} from "./record-index";
import {need} from "./traversal-model";

type Items=Map<string,Declaration>;
function filter(items:Items){
  const h=fn(items,"parse_filter","(@input:&MetaItemOrLitParser)->Result<Filter,InvalidOnClause>",
    "(@input:MetaItemOrLitParser):Outcome<Filter, InvalidOnClause>");
  read(h.body,"let span=@input.span();let pred=parse_predicate(@input)?;Ok(Filter{span,pred})",h.a);
  return h.emit(print(h.a,`let span = @input.span();
let pred = parse_predicate(@input);
if (!pred.ok) return new Failure(pred.error);
return new Success({ span, pred: pred.value });`));
}
function list(t:Row,a:Captures,k:Keys){
  const b=read(t,"match @pred.name @@tests",a);
  const lines:Row=[];
  for(const {pattern,value} of matchArms(inside(b.tests))){
    const invalid=bind(pattern,"invalid_pred");
    if(invalid){
      const e=read(inside(value),"Err(InvalidOnClause::@err{span:@pred.span,invalid_pred})",b);
      lines.push(print(e,`let invalid_pred = @pred.name;
return Err(InvalidOnClause.@err({ span: @pred.span, invalid_pred }));`));continue;
    }
    const test=symbolTest(k,pattern,b.pred[0]+".name");
    const c=bind(value,"Ok(Predicate::@choice(parse_predicate_sequence(@mis)?))",b);
    if(c){
      lines.push("if ("+test+") "+braces(print(c,`let seq = parse_predicate_sequence(@mis);
return seq.ok ? Ok({ @choice: seq.value }) : seq;`)));continue;
    }
    const p=read(inside(value),`
      if let Some(@single)=@mis.as_single(){
        Ok(Predicate::@choice(Box::new(parse_predicate(@single)?)))
      }else{Err(InvalidOnClause::@err{span:@mis.span})}`,b);
    lines.push("if ("+test+") "+braces(print(p,`let @single = @mis.as_single();
if (@single !== null) {
    let pred = parse_predicate(@single);
    return pred.ok ? Ok({ @choice: Box.new(pred.value) }) : pred;
} else {
    return Err(InvalidOnClause.@err({ span: @mis.span }));
}`)));
  }
  return lines.join("\n");
}
function predicate(items:Items,k:Keys){
  const h=fn(items,"parse_predicate","(@input:&MetaItemOrLitParser)->Result<Predicate,InvalidOnClause>",
    "(@input:MetaItemOrLitParser):Result<Predicate, InvalidOnClause>");
  const a=read(h.body,`
    let Some(@item)=@input.meta_item() else {
       return Err(InvalidOnClause::@lit{span:@input.span()});
    };
    let Some(@pred)=@item.ident() else {
       return Err(InvalidOnClause::@missing{span:@item.path().span(),path:@item.path().get_attribute_path(),});
    };
    match @item.args() @@arms`,h.a);
  const [l,n,f,...tail]=matchArms(inside(a.arms));
  need(l&&n&&f&&!tail.length,"filter arguments");
  const ls=read(l.pattern,"ArgParser::List(@mis)",a);
  const nv=read(n.pattern,"ArgParser::NameValue(@p)",a);
  const r=read(inside(n.value),`
    let Some(value)=@p.value_as_ident() else{
      return Err(InvalidOnClause::@unsupported{span:@p.args_span()});
    };
    let name=parse_name(@pred.name);
    let value=parse_filter_format(value.name);
    let @kv=NameValue{name,value};
    Ok(Predicate::@choice(@kv))`,nv);
  read(f.pattern,"ArgParser::NoArgs");
  const b=read(inside(f.value),"let @flag=parse_flag(@pred)?;Ok(Predicate::@tag(@flag))",a);
  return h.emit(print({...ls,...r,...b},`let @item = @input.meta_item();
if (@item === null) return Err(InvalidOnClause.@lit({ span: @input.span() }));
let @pred = @item.ident();
if (@pred === null) {
    return Err(InvalidOnClause.@missing({ span: @item.path().span(), path: @item.path().get_attribute_path() }));
}
let args = @item.args();
if (args.tag === ArgParser.List) {
    let @mis = args.v0;
    if (!(@mis instanceof MetaItemListParser)) throw Error("invalid list");
${indent(list(l.value,ls,k))}
} else if (args.tag === ArgParser.NameValue) {
    let @p = args.v0;
    if (!(@p instanceof NameValueParser)) throw Error("invalid name-value");
    let ident = @p.value_as_ident();
    if (ident === null) return Err(InvalidOnClause.@unsupported({ span: @p.args_span() }));
    let name = parse_name(@pred.name);
    let value = parse_filter_format(ident.name);
    let @kv: NameValue = { name, value };
    return Ok({ @choice: @kv });
} else {
    let @flag = parse_flag(@pred);
    return @flag.ok ? Ok({ @tag: @flag.value }) : @flag;
}`));
}
function sequence(items:Items){
  const h=fn(items,"parse_predicate_sequence","(@seq:&MetaItemListParser,)->Result<ThinVec<Predicate>,InvalidOnClause>",
    "(@seq:MetaItemListParser):Result<ThinVec<Predicate>, InvalidOnClause>");
  read(h.body,"@seq.mixed().map(parse_predicate).collect()",h.a);
  return h.emit(print(h.a,`let predicates = ThinVec.new<Predicate>();
let cursor = @seq.mixed();
for (;;) {
    let item = cursor.next();
    if (item === None) break;
    let pred = parse_predicate(item);
    if (!pred.ok) return pred;
    predicates.push(pred.value);
}
return { ok: true, value: predicates };`));
}
function lookup(items:Items,k:Keys,flag:boolean){
  const h=flag?fn(items,"parse_flag","(Ident{name,span}:Ident)->Result<Flag,InvalidOnClause>","({ name, span }:Ident):Result<Flag, InvalidOnClause>"):
    fn(items,"parse_name","(name:Symbol)->Name","(name:Symbol):Name");
  const a=read(h.body,"match name @@arms"),lines:Row=[];
  const arms=matchArms(inside(a.arms));
  for(const {pattern,value} of arms){
    if(pattern.length===1){
      if(flag){
        read(pattern,"invalid_flag");
        const v=read(value,"Err(InvalidOnClause::@err{invalid_flag,span})");
        lines.push(print(v,"return Err(InvalidOnClause.@err({ invalid_flag: name, span }));"));
      }else{
        const v=read(value,"Name::@tag(@binding)",read(pattern,"@binding"));
        lines.push(print(v,"return { @tag: name };"));
      }
    }else{
      const test=symbolTest(k,pattern,"name");
      const v=read(value,flag?"Ok(Flag::@v)":"Name::@v");
      lines.push("if ("+test+") return "+print(v,flag?"Ok(Flag.@v);":'"@v";'));
    }
  }
  return h.emit(lines.join("\n"));
}
function format(items:Items,k:Keys){
  const h=fn(items,"parse_filter_format","(@input:Symbol)->FilterFormatString","(@input:Symbol):FilterFormatString");
  const a=read(h.body,`
    let pieces=Parser::new(@input.as_str(),None,None,false,ParseMode::@mode)
    .map(|@piece| match @piece {
      RpfPiece::Lit(@s)=>LitOrArg::Lit(Symbol::intern(@s)),
      RpfPiece::NextArgument(@a)=>match @a.position @@args,
    }).collect();
    FilterFormatString{pieces}`,h.a);
  const [special,named,implicit,idx,...rest]=matchArms(inside(a.args));
  need(special&&named&&implicit&&idx&&!rest.length,"filter argument arms");
  const vs=inside(special.pattern.slice(3),"(");
  need(special.pattern.slice(0,3).join("")==="Position::ArgumentNamed"&&vs.length>=6&&
    vs[0]==="arg"&&vs[1]==="@"&&vs[2]==="("&&vs.at(-2)===")"&&vs.at(-1)===",","bound literal choices");
  const disjunction=parts(vs.slice(3,-2),"|").map(l=>{
    const s=stringToken(l[0]);need(s!==undefined&&l.length===1,"literal choice");
    return "arg === "+JSON.stringify(s);
  });
  read(special.value,'LitOrArg::Lit(Symbol::intern(&format!("{{{arg}}}")))');
  read(named.pattern,"Position::ArgumentNamed(arg)");
  read(named.value,"LitOrArg::Arg(Symbol::intern(arg))");
  read(implicit.pattern,"Position::ArgumentImplicitlyIs(_)");
  const b=read(implicit.value,"LitOrArg::Lit(sym::@empty)",a);
  k.symbols.add("sym."+b.empty[0]);
  read(idx.pattern,"Position::ArgumentIs(idx)");
  read(idx.value,'LitOrArg::Lit(Symbol::intern(&format!("{{{idx}}}")))');
  return h.emit(print(b,`let pieces = ThinVec.new<LitOrArg>();
let parser = Parser.new(@input, None, None, false, ParseMode.@mode);
for (;;) {
    let @piece = parser.next();
    if (@piece === null) break;
    if (typeof @piece.data === "string") {
        let @s = @piece.data;
        pieces.push({ Lit: Symbol.intern(@s) });
    } else {
        let @a = @piece.data;
        const [tag, position] = @a.position.data;
        if (tag === "ArgumentNamed") {
            let arg = String(position);
            if (${disjunction.join(" || ")}) pieces.push({ Lit: Symbol.intern("{" + arg + "}") });
            else pieces.push({ Arg: Symbol.intern(arg) });
        } else if (tag === "ArgumentImplicitlyIs") {
            pieces.push({ Lit: sym.@empty });
        } else {
            let idx = Number(position);
            pieces.push({ Lit: Symbol.intern("{" + idx + "}") });
        }
    }
}
return { pieces };`));
}
export function directiveFilter(items:Items,k:Keys){
  return [filter(items),predicate(items,k),sequence(items),lookup(items,k,true),lookup(items,k,false),format(items,k)].join("\n\n");
}

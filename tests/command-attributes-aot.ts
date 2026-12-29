import {inject} from "../output/rustc_builtin_macros/src/cmdline_attrs";
import {ast,Slice,InnerAttrPolicy,type FileName,type Parser} from "../output/rustc_builtin_macros/src/cmdline_attrs.api";
import {TokenStream} from "../output/rustc_ast/src/tokenstream.partial";
import {Delimiter,TokenKind} from "../output/rustc_ast/src/token.partial";
import {AttrKind,AttrStyle,NormalAttr,type Attribute,type Crate} from "../output/rustc_ast/src/ast.partial";
import {ParseSess,Ident,TokenPair} from "../src/parse-compat";
import {Pair,Quad} from "../src/stream";

function ensure(ok:boolean){if(!ok)throw Error("invalid injected attribute");}
class Root {
  constructor(readonly name:string){}
  clone(){return new Root(this.name);}
}
const empty={lo:0,hi:0};
class Entry implements Attribute{
  id;
  kind;
  span;
  style=AttrStyle.Inner;
  constructor(s:ParseSess,id:Ident){
    this.id=s.attr_id_generator.mk_attr_id();
    this.kind=AttrKind.Normal(NormalAttr.from_ident(id));
    this.span=id.span;
  }
}

// This borrowed parser accepts an inner, single-segment word. The tokens
// and positions are produced by the translated lexer for the entire input.
class Word implements Parser {
  token=TokenKind.Pound;
  constructor(private s:ParseSess,private stream:TokenStream){}
  unexpected(){return ast.err(new ast.Diagnostic(this.s,SyntaxError("trailing"))); }
  parse_attribute(policy:InnerAttrPolicy.Permitted){
    ensure(policy===InnerAttrPolicy.Permitted);
    const it=this.stream.iter(),p=it.next(),b=it.next(),g=it.next();
    if(!(p instanceof Pair&&p.first.kind===TokenKind.Pound&&b instanceof Pair&&b.first.kind===TokenKind.Bang&&
       g instanceof Quad&&g.third===Delimiter.Bracket))throw Error("bad attribute tokens");
    const t=g.fourth.iter().next();
    this.token=it.next()===null?TokenKind.Eof:TokenKind.Pound;
    if(!(t instanceof Pair&&t.first.kind instanceof TokenPair&&t.first.kind.tag===TokenKind.Ident&&g.fourth.len()===1))
      return ast.err(new ast.Diagnostic(this.s,SyntaxError("expected word")));
    const id=Ident.new(String(t.first.kind.first),t.first.span);
    return ast.ok(new Entry(this.s,id));
  }
}
export class Input extends ParseSess {
  readonly Parser={
    new(s:ParseSess,tokens:TokenStream,name:string|null){
      ensure(name==="<crate attribute>");
      return new Word(s,tokens);
    }
  };
}
export function run(){
  const s=new Input(),root=new Root("🦀.rs"),names:string[]=[];
  const filename:FileName={cli_crate_attr_source_code(owner,raw){
    ensure(owner===null||owner!==root&&owner instanceof Root&&owner.name===root.name);
    names.push((owner===null?"none":"copy")+":"+raw);
    return names.length+".rs";
  }};
  const original=new Entry(s,Ident.new("prior",empty));
  const krate:Crate={id:0,attrs:[original],items:[],spans:{inner_span:empty,inject_use_span:empty},is_placeholder:false};
  const list=krate.attrs;
  inject(krate,s,root,new Slice(["第一","123","(","尾] #[別","second"]),filename);
  ensure(list===krate.attrs&&list.length===3&&list[2]===original);
  inject(krate,s,null,new Slice(["/*🦀*/開頭"]),filename);
  inject(krate,s,null,new Slice([]),filename);
  const keys:string[]=[];
  for(const a of list){
    if(!(a instanceof Entry))throw Error("missing entry");
    const attr=a.kind.first;
    if(typeof attr!=="object")throw Error("wrong attribute");
    keys.push(attr.item.path.segments[0].ident.name);
  }
  ensure(keys.join(",")==="開頭,第一,second,prior"&&s.diagnostics.length===3);
  ensure(names.join("|")==="copy:第一|copy:123|copy:(|copy:尾] #[別|copy:second|none:/*🦀*/開頭");
  return keys.join(",")+" "+s.diagnostics.length;
}
if(import.meta.main)console.log(run());

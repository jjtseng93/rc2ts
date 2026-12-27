// Lower character/token lookup tables and borrowed substring helpers against
// the same lexer, token and span definitions used by the parser fragments.
import {implementationItems} from "./associated-impl-syntax";
import {binding} from "./flow-bindings";
import type {Row} from "./item-syntax";
import {peek,substitutions} from "./lexer-match";
import {lexerRuntime,rows,suggestion} from "./lexer-rows";
import {signature} from "./lint-handler";
import {method,type Method} from "./receiver-types";
import {indent} from "./record-code";
import {typeName} from "./record-fields";
import type {RecordIndex,RecordScope} from "./record-index";
import {shape} from "./record-repetitions";
import {need} from "./traversal-model";

function inputs(s:RecordScope){
  const lexer=binding(s,"Lexer","struct"),span=binding(s,"Span","struct"),pos=binding(s,"BytePos","struct");
  need(lexer.owner===s.parent?.()&&lexer.owner.find(["BytePos"])?.owner===pos.owner&&
    pos.owner.find(["Span"])?.owner===span.owner&&binding(s,"Pos","trait").owner===pos.owner,"lexer input types");
  signature(lexer.owner,"src:&'src str,");
  signature(lexer.owner,"fn src_index(&self,pos:BytePos)->usize{(pos-self.start_pos).to_usize()}");
  signature(lexer.owner,"fn dcx(&self)->DiagCtxtHandle<'psess>{self.psess.dcx()}");
  signature(lexer.owner.find(["DiagCtxtHandle"])?.owner,"pub fn span_bug(self,span:impl Into<MultiSpan>,msg:impl Into<Cow<'static,str>>)->!");
  signature(span.owner,"pub struct Span(u64);");
  signature(pos.owner,"pub struct BytePos(pub u32);");
  signature(pos.owner,"pub fn with_root_ctxt(lo:BytePos,hi:BytePos)->Span{Span::new(lo,hi,SyntaxContext::root(),None)}");
  need(["char","usize","str"].every(id=>s.primitive(id))&&["Some","None","Option","format"].every(id=>s.prelude(id)),"primitive or prelude mismatch");
  const token=s.find(["token","TokenKind"]);
  need(token?.kind==="enum"&&token.owner===lexer.owner.find(["TokenKind"])?.owner,"token kind input");
}
function header(fn:Method,types:Row,result:string){
  const params=fn.params.map((p,i)=>typeName(p.name)+": "+types[i]);
  return (fn.decl.vis?"export ":"")+"function "+typeName(fn.name)+"("+params.join(", ")+"): "+result+" {";
}

export function lexerTables(tokens:Row,ctx:RecordIndex){
  const parsed=implementationItems(tokens,["fn","const","static"],false);
  need(parsed,"expected table module");
  const {scope}=ctx,{notes}=parsed;
  const helpers=new Set<string>(),tables=new Map<string,boolean>(),names=new Set<string>(),output:Row=[];
  let diagnostic:string|undefined;
  const fns=new Map<number,Method>();
  for(const {d,kind,at} of parsed.items){
    const id=typeName(d.row[d.start+1]);
    need(!names.has(id),"duplicate table member");
    names.add(id);
    if(kind!=="fn")continue;
    const fn=method(d);
    need(fn?.body&&!fn.generics.length&&!fn.receiver&&!fn.predicates.length&&!d.attrs.length,"expected ordinary helper function");
    fns.set(at,fn);
    const types=fn.params.map(p=>p.type.join("")).join(",");
    if(types==="&str,char,char"&&shape(fn.result,"Option<&str>")){helpers.add(id);continue;}
    const result=shape(fn.result,"(Option<token::TokenKind>,Option<@data>)");
    need(types==="&Lexer<'_,'_>,BytePos,char,usize"&&result&&(!diagnostic||diagnostic===result.data),"unsupported lookup signature");
    diagnostic=typeName(result.data);
  }
  need(diagnostic&&helpers.size,"missing table clients");
  const uses=new Set(["BytePos","Pos","Span","kw","Lexer","token",diagnostic]);
  for(const u of parsed.groups.flat()){
    const b=scope.find(u.path);
    need(!u.glob&&uses.delete(u.local)&&u.local===u.path.at(-1)&&b&&scope.find([u.local])?.owner===b.owner,"unexpected lookup import");
  }
  need(!uses.size,"missing lexer imports");
  inputs(scope);
  const data=suggestion(scope,diagnostic);
  for(const entry of parsed.items){
    const {at,d}=entry,fn=fns.get(at);
    output.push(...notes(at+1));
    if(!fn){
      for(const attr of d.attrs)output.push("// #["+attr.join("")+"]");
      const table=rows(scope,entry,notes);
      tables.set(table.name,table.characters);output.push(table.code);
      continue;
    }
    const params=fn.params.map(p=>p.name),body=fn.body!;
    const scan=helpers.has(fn.name);
    const code=scan?peek(params,body):substitutions(params,body,tables,diagnostic,data.schema,helpers,n=>notes(at+d.row.length-n));
    const types=scan?["str","char","char"]:["Lexer","BytePos","char","usize"];
    const result=scan?"Option<str>":"[Option<TokenKindValue>, Option<"+diagnostic+">]";
    output.push(header(fn,types,result),indent(code),"}");
  }
  output.push(...notes(Infinity));
  return [
    'import { type Lexer, token, IdentKind, type TokenKindValue, kw, TokenPair, Span, type BytePos, Pos, utf8, Chars, type Option, type str, type static_str, type char, type usize } from "'+lexerRuntime+'";',
    'import type { '+diagnostic+' } from "'+data.provide(ctx)+'";',...output,""
  ].join("\n");
}

import {posix} from "node:path";
import {bind,read} from "./choice-head";
import {definition} from "./expansion-bridge";
import {item,matchArms,parts} from "./fragment";
import {signature} from "./lint-handler";
import {stringToken} from "./record-code";
import {variants} from "./record-fields";
import type {RecordIndex,RecordScope} from "./record-index";
import {checkSimilarity} from "./similarity";
import {renderToken} from "./token-fragment";
import {need} from "./traversal-model";

// The pprust entry allocates an empty State and delegates twice. Inlining
// those tail calls is valid only for literal arms with no State reads.
function fixedPrinter(state:RecordScope,token:RecordScope,ctx:RecordIndex){
  const printer=definition(state,"pp::Printer","struct","rustc_ast_pretty::pp");
  const ring=definition(printer,"RingBuffer","struct","rustc_ast_pretty::pp::ring");
  signature(ring,"fn new()->Self{RingBuffer{data:VecDeque::new(),offset:0}}");
  signature(printer,`pub fn new()->Self{Printer{out:String::new(),space:MARGIN,buf:RingBuffer::new(),
    left_total:0,right_total:0,scan_stack:VecDeque::new(),print_stack:Vec::new(),indent:0,pending_indentation:0,last_printed:None,}}`);
  signature(state,`pub fn new()->State<'a>{State{s:pp::Printer::new(),comments:None,ann:&NoAnn,is_sdylib_interface:false}}`);
  signature(state,"fn token_kind_to_string(&self,tok:&tk::TokenKind)->Cow<'static,str>{self.token_kind_to_string_ext(tok,None)}");
  definition(state,"tk::TokenKind","enum",token.id);
  definition(state,"Span","struct","rustc_span::span_encoding");
  signature(state,"use std::borrow::Cow;");
  signature(state,"attr,token as tk,};");
  const imports="use std::borrow::Cow;use rustc_ast::{token as tk};use rustc_span::{Span};";
  const source=state.source().tokens;
  const implementation=state.source().implementations.find(({row})=>row.includes("PrintState")&&
    bind(row,"impl<'a> PrintState<'a> for State<'a> @@body"));
  need(implementation&&!implementation.row.includes("token_kind_to_string")&&!implementation.row.includes("token_kind_to_string_ext"),
    "default printer methods");
  for(const [name,scope] of [["State",state],["Printer",printer],["RingBuffer",ring]] as const)
    need(!scope.source().implementations.some(({row})=>row.includes("Drop")&&row.includes("for")&&row.includes(name)),"owned temporary has a destructor");
  const method=item(item(source,"trait","PrintState").body,"fn","token_kind_to_string_ext");
  read(method.head,`fn token_kind_to_string_ext(&self,tok:&tk::TokenKind,convert_dollar_crate:Option<Span>,)->Cow<'static,str>`);
  const arms=read(method.body,"match *tok{@@@arms}").arms;
  const all=variants(item(token.source().tokens,"enum","TokenKind").body);
  // Include every unit spelling (even Eof) and the invisible delimiters.
  // Reject a new catch-all, guard or a payload-dependent delimiter.
  const entries=new Map<string,string>(),rows=[];
  for(const arm of matchArms(arms)){
    const labels=parts(arm.pattern,"|");
    const literal=bind(arm.value,"@@s.into()");
    for(const label of labels){
      const tag=label[2],v=all.get(tag);
      need(v&&label[0]==="tk"&&label[1]==="::"&&!entries.has(tag),"unresolved token arm "+tag);
      if(v.tuple&&!["OpenInvisible","CloseInvisible"].includes(tag))continue;
      read(label,"tk::@kind"+(v.tuple?"(_)":""));
      need(literal&&stringToken(literal.s[0])!==undefined,"fixed token spelling "+tag);
      entries.set(tag,literal.s[0]);
    }
    if(literal)rows.push([...arm.pattern,"=>",...arm.value,","].join(" "));
  }
  for(const v of all.values())need(!v.fields&&(v.tuple||entries.has(v.name)),"token class "+v.name);
  for(const k of ["OpenInvisible","CloseInvisible","CloseParen","CloseBrace","CloseBracket"])need(entries.has(k),"delimiter "+k);
  const from=posix.relative(posix.dirname(state.file),token.file.replace(/\.rs$/,".partial"));
  const name=posix.basename(ctx.relative(state,"cow"));
  ctx.provide(state,"cow",`import type {TokenKind as tk, TokenKindValue} from "${from}";
export type Fixed=Extract<TokenKindValue,number|{tag:tk.OpenInvisible|tk.CloseInvisible}>;
export class Cow {
    constructor(readonly borrowed:string){}
    toString(){return this.borrowed}
}
class Static {
    constructor(readonly text:string){}
    into(){return new Cow(this.text)}
}
export function s(text:string){return new Static(text)}
export function table(data:readonly (number|Cow)[]){
    const entries=new Map<number,Cow>();
    for(let i=0;i<data.length;i+=2){
        const key=data[i],value=data[i+1];
        if(typeof key!=="number"||!(value instanceof Cow)||entries.has(key))throw Error("invalid token pair");
        entries.set(key,value);
    }
    return entries;
}
export function match(tok:Fixed,entries:Map<number,Cow>){
    const value=entries.get(typeof tok==="number"?tok:tok.tag);
    if(!value)throw Error("not a fixed token");
    return value;
}
`);
  const ts=[
    'import {TokenKind as tk} from "'+from+'"',
    'import {s,table,match,type Fixed,type Cow} from "./'+name+'"',
    'const punctuation=table([',
    ...[...entries].map(([key,value])=>'    tk.'+key+', s('+value+').into(),'),
    '])',
    'export function token_kind_to_string(tok:Fixed):Cow {',
    '    return match(tok,punctuation)',
    '}','',
  ].join("\n");
  checkSimilarity(state.id+"::fixed token spellings",imports+method.head.join(" ")+"{match *tok{"+rows.join("\n")+"}}",ts);
  ctx.provide(state,"punctuation",ts);
  return ctx.relative(state,"punctuation");
}

// Both pprust entry points use the same spelling table and the same
// discriminants. Resolve the imported token type in the caller.
export function punctuation(ctx:RecordIndex,name:"Delimiter"|"Token"="Delimiter"){
  const token=definition(ctx.scope,name,name==="Delimiter"?"enum":"struct","rustc_ast::token");
  const printer=definition(ctx.scope,"pprust::token_kind_to_string","fn","rustc_ast_pretty::pprust");
  const state=definition(printer,"State","struct",printer.id+"::state");
  signature(printer,"pub fn token_kind_to_string(tok:&TokenKind)->Cow<'static,str>{State::new().token_kind_to_string(tok)}");
  definition(printer,"TokenKind","enum",token.id);
  const runtime=ctx.runtimePath?.(token,"token-compat")??"@rc2ts/token-compat";
  const data=renderToken(token.source().tokens,token.file,path=>{
    const found=token.find(path);
    return found&&{name:found.name,file:found.owner.file,inline:[found.owner.id]};
  },runtime);
  ctx.provide(token,"partial",data.ts);
  return {token:ctx.relative(token,"partial"),pretty:fixedPrinter(state,token,ctx)};
}

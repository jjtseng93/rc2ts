import {bind} from "./attribute-rewrite";
import {groupEnd} from "./rust";

type Parser={params:string[][];body:string[]};

// All reads must consume the original stream in order. Searching for a
// matching keyword or a successful arm anywhere in the parser is unsafe.
function keyword(parser:Parser|undefined,key:string) {
  const stream=parser?.params[0]?.[0];
  if(!parser || !stream) return;
  const t=parser.body;
  const start=bind(t,0,"let _ = __src.parse::<kw::__key>()",{__src:stream,__key:key});
  if(!start) return;
  const end=start.end+Number(t[start.end]==="?");
  if(t[end]===";") return {t,at:end+1,env:start.values};
}

export function stringVariant(parser:Parser|undefined,key:string,type:string,literal:string) {
  const start=keyword(parser,key);
  if(!start || !/^"[a-zA-Z]+"$/.test(literal)) return;
  const {t,env}=start;
  const eq=bind(t,start.at,"let _ = __src.parse::<Token![=]>()?;",env);
  if(!eq) return;
  const guarded=bind(t,eq.end,`let __look = __src.lookahead1();
    if __look.peek(LitStr) {
      let __lit: LitStr = __src.parse()?;
      match __lit.value() {`,env);
  const arms=guarded ?? bind(t,eq.end,"match __src.parse::<LitStr>()?.value() {",env);
  if(!arms) return;
  const end=groupEnd(t,arms.end-1);
  if(guarded) {
    // An expression after the if-chain could replace its result.
    if(t[end]!=="}") return;
    let at=end+1;
    while(t[at]==="else" && t[at+1]==="if") {
      const next=bind(t,at,"else if __look.peek(__kind) {",guarded.values);
      if(!next) return;
      at=groupEnd(t,next.end-1);
    }
    if(t[at]!=="else" || t[at+1]!=="{" || groupEnd(t,at+1)!==t.length) return;
  } else if(end!==t.length) return;
  for(let i=arms.end;i<end-1;) {
    const test=bind(t,i,"__s if __s.eq_ignore_ascii_case(");
    if(!test || !/^"[a-zA-Z]+"$/.test(t[test.end])) return;
    const result=bind(t,test.end+1,") => Ok(__enum::__variant)",{__enum:type});
    if(!result) return;
    i=result.end;
    if(t[i]===",") i++;
    else if(i!==end-1) return;
    if(t[test.end].toLowerCase()===literal.toLowerCase()) return result.values.__variant;
  }
}

// Verify that the parenthesized input is the buffer passed to
// parse_terminated, and that its result is the value returned by Parse.
export function parsedList(parser:Parser|undefined,key:string,entry?:string) {
  const start=keyword(parser,key);
  if(!start) return false;
  const {t,env}=start;
  const decl=bind(t,start.at,"let __buf;",env);
  if(!decl || decl.values.__buf===env.__src) return false;
  const at=bind(t,decl.end,"let _ =")?.end ?? decl.end;
  const group=bind(t,at,"syn::parenthesized!(__buf in __src);",decl.values);
  if(!group) return false;
  const list=entry ?
    bind(t,group.end,"let __items = __buf.parse_terminated(__entry::parse, Token![,])?;",{...group.values,__entry:entry}) :
    bind(t,group.end,"let __items = __buf.parse_terminated(Ident::parse_any, Token![,])?;",group.values);
  if(!list) return false;
  if(entry) return bind(t,list.end,"Ok(Self(__items))",list.values)?.end===t.length;
  if(bind(t,list.end,"Ok(Self(__items.into_iter().collect()))",list.values)?.end===t.length) return true;
  // The caller has already verified distinct identifiers. The duplicate
  // branch cannot run when the only writes are these insertions.
  const guard=bind(t,list.end,`let mut __set = HashSet::new();
    for __id in __items { if __set.contains(&__id) {`,list.values);
  if(!guard || new Set([guard.values.__set,guard.values.__id,guard.values.__items]).size!==3) return false;
  return bind(t,groupEnd(t,guard.end-1),`else { __set.insert(__id); } }
    Ok(Self(__set))`,guard.values)?.end===t.length;
}

type Member={member:string;type:string};

// For an identifier key followed by '=' and a formatter, the prefix
// formatter and braced-name branches cannot consume any input.
export function parsedField(t:string[],stream:string,key:Member,mode:Member,slot:string,sigil:string) {
  if(sigil!=="%" && sigil!=="?") return;
  const env={__src:stream,__name:key.member,__key:key.type,__mode:mode.member,__kind:mode.type,__slot:slot};
  const init=bind(t,0,"let mut __mode = __kind::__default;",env);
  if(!init) return;
  function formatter(at:number,select:boolean) {
    let variant:string|undefined;
    while(t[at]==="if") {
      const token=t[at+8];
      if(token!=="%" && token!=="?") return;
      const test=bind(t,at,`if __src.peek(Token![${token}]) {`,env);
      if(!test) return;
      const end=groupEnd(t,test.end-1);
      if(select && token===sigil && !variant) {
        const arm=bind(t,test.end,`__src.parse::<Token![${token}]>()?; __mode = __kind::__variant; }`,env);
        if(arm?.end!==end) return;
        variant=arm.values.__variant;
      }
      at=end;
      if(t[at]!=="else") break;
      at++;
      if(t[at]!=="if") return;
    }
    return {variant,end:at+Number(t[at]===";")};
  }
  const prefix=formatter(init.end,false);
  if(!prefix) return;
  const braced=bind(t,prefix.end,"let __name = if __src.peek(syn::token::Brace) {",env);
  if(!braced) return;
  const ident=bind(t,groupEnd(t,braced.end-1),`else {
    __key::__variant(Punctuated::parse_separated_nonempty_with(__src, Ident::parse_any`,env);
  if(!ident) return;
  const value=bind(t,ident.end+Number(t[ident.end]===","),`)?) };
    let __slot = if __src.peek(Token![=]) { __src.parse::<Token![=]>()?;`,env);
  if(!value) return;
  const selected=formatter(value.end,true);
  if(!selected?.variant) return;
  const result=bind(t,selected.end,`Some(__src.parse()?) } else { None };
    Ok(Self { __name, __slot, __mode })`,env);
  if(result?.end===t.length) return {key:ident.values.__variant,mode:selected.variant};
}

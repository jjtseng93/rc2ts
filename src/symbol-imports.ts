import { groupEnd, identifierToken } from "./rust";
import { interpolate } from "./quote-imports";
import type { procSections } from "./proc-imports";

export type SymbolRange={first:number;last:number;base:string};

// Recover the range lookup invoked by a single-character symbol constructor.
// Check the UTF-8 fallback as well. The index validates the named function
// and its generated alphabet before a caller can fold a literal.
export function characterConstructor(tokens:string[],at:number){
  const arg=tokens[at+3],lookup=tokens[at+10],buf=tokens[at+21];
  if(!identifierToken(arg)||!identifierToken(lookup)||!identifierToken(buf)||
     arg===lookup||arg===buf||tokens[at]!=="fn")return;
  const expected="( "+arg+" : char ) -> Symbol { "+lookup+" ( "+arg+" ) . unwrap_or_else ( || { "+
    "let mut "+buf+" : [ u8 ; char :: MAX_LEN_UTF8 ] = Default :: default ( ) ; "+
    "Symbol :: intern ( "+arg+" . encode_utf8 ( & mut "+buf+" ) ) } ) }";
  if(tokens.slice(at+2,at+53).join(" ")===expected)return lookup;
}

// Recognize a complete char -> Option<Symbol> conversion. Keep the base
// identifiers until the defining module has expanded its symbols! table.
export function symbolRanges(tokens:string[],start:number) {
  const param=tokens[start+3],index=tokens[start+14];
  if (tokens.slice(start+2,start+19).join(" ")!==
      "( "+param+" : char ) -> Option < Symbol > { let "+index+" = "+param+" as u32") return;
  let i=start+19;
  if (tokens.slice(i,i+12).join(" ")!=="; Option :: Some ( Symbol :: new ( match "+param+" {") return;
  i+=12;
  const ranges:SymbolRange[]=[];
  while (tokens[i]!=="_") {
    const a=tokens[i],b=tokens[i+3],base=tokens[i+7];
    if (!/^'[a-zA-Z0-9]'$/.test(a) || !/^'[a-zA-Z0-9]'$/.test(b) || a>b ||
        tokens.slice(i,i+17).join(" ")!==a+" .. = "+b+" => super :: "+base+" + ( "+index+" - "+a+" as u32 ) ,") return;
    ranges.push({first:a.charCodeAt(1),last:b.charCodeAt(1),base});
    i+=17;
  }
  if (ranges.length && tokens.slice(i,i+10).join(" ")==="_ => return Option :: None , } ) )" && tokens[i+10]==="}") return ranges;
}

// Literal symbol declarations are assigned indices in insertion order.
// Environment-dependent values come last and can reuse an existing spelling.
// Only use explicitly provided values, never the translator's process.env.
export function symbolTokens(source:string[],sections:ReturnType<typeof procSections>,args:string[],env:ReadonlyMap<string,string>,
                             literals?:Map<string,Map<string,string>>,bases?:Map<string,string>) {
  if (sections.length!==2) return;
  const code=source.join(" ");
  if (!code.includes("let idx = self . len ( ) ; self . map . insert") ||
      !code.includes("Value :: SameAsName => name . to_string ( )") ||
      !code.includes("Value :: Env ( .. ) => continue")) return;
  const digits=/let (\w+) = (\d+) \.\. = (\d+) ;/.exec(code);
  const letters=/let (\w+) = \( '(.)' \.\. = '(.)' \) \. chain \( '(.)' \.\. = '(.)' \) ;/.exec(code);
  const prefill=/(\w+) \. extend \( quote ! \{ # value , \} \)/.exec(code);
  const count=/let (\w+) = entries \. len \( \) ;/.exec(code);
  if (!digits || !letters || !prefill || !count) return;
  const values=new Map<string,number>();
  const strings:string[]=[];
  const bindings=new Map<string,string[]>([[prefill[1],strings]]);
  let missing=false;
  const known=new Map<string,Map<string,string>>();
  const deferred:{name:string;value:string}[]=[];
  function insert(value:string,reuse=false) {
    const prev=values.get(value);
    if (prev!==undefined) {
      if (reuse) return prev;
      throw new SyntaxError("重複符號值 "+value);
    }
    const idx=values.size;
    values.set(value,idx);
    strings.push(JSON.stringify(value),",");
    return idx;
  }
  function emit(section:typeof sections[number],name:string,value:string,reuse=false) {
    const idx=insert(value,reuse);
    const tokens=interpolate(section.constant,new Map([["name",[name]],["idx",[String(idx)]]]));
    bindings.get(section.stream)!.push(...tokens);
    if (tokens.join(" ")==="pub const "+name+" : Symbol = Symbol :: new ( "+idx+" ) ;") {
      const members=known.get(section.module) ?? new Map<string,string>();
      members.set(name,value);
      known.set(section.module,members);
    }
  }
  let cursor=0;
  for (const section of sections) {
    if (args[cursor++]!==section.label || args[cursor]!=="{") return;
    const end=groupEnd(args,cursor)-1;
    const names=new Set<string>();
    bindings.set(section.stream,[]);
    for (cursor++;cursor<end;) {
      const name=args[cursor++];
      if (!/^[\p{ID_Start}_][\p{ID_Continue}_]*$/u.test(name)) return;
      if (names.has(name)) throw new SyntaxError("重複符號名稱 "+name);
      names.add(name);
      if (args[cursor]===":") {
        cursor++;
        if (args[cursor]?.startsWith('"')) {
          const text=args[cursor++].replace(/\\\r?\n\s*/g,"");
          let literal:string;
          try { literal=JSON.parse(text); } catch { return; }
          emit(section,name,literal);
        } else if (section===sections[1] && args.slice(cursor,cursor+3).join("")==="env!(" &&
                   args[cursor+3]?.startsWith('"') && args[cursor+4]===")") {
          const value=env.get(JSON.parse(args[cursor+3]));
          if (value===undefined) missing=true;
          else deferred.push({name,value});
          cursor+=5;
        } else return;
      } else if (section===sections[1]) emit(section,name,name);
      else return;
      if (cursor<end && args[cursor++]!==",") return;
    }
    cursor=end+1;
  }
  if (cursor!==args.length || Number(digits[3])>1000) return;
  for (let n=Number(digits[2]);n<=Number(digits[3]);n++) insert(String(n));
  for (const i of [2,4]) {
    for (let n=letters[i].charCodeAt(0);n<=letters[i+1].charCodeAt(0);n++) insert(String.fromCharCode(n));
  }
  for (const {name,value} of deferred) emit(sections[1],name,value,true);
  const indices=[...code.matchAll(/let (\w+) = entries \. map \[ "(.)" \] \. idx ;/g)];
  for (const [,variable,key] of indices) {
    if (!values.has(key)) return;
    bindings.set(variable,[String(values.get(key))]);
  }
  bindings.set(count[1],[String(values.size)]);
  const output=interpolate(sections[0].output,bindings);
  // The macro appends decimal digits and then both letter ranges before
  // environment values. Verify the generated base indices against that order.
  if (output && bases && code.includes("for s in "+digits[1]+" . map ( | n | n . to_string ( ) ) . chain ( "+
      letters[1]+" . map ( | c | c . to_string ( ) ) ) { entries . insert ( Span :: call_site ( ) , & s , & mut errors ) ; "+
      prefill[1]+" . extend ( quote ! { # s , } ) ; }")) {
    const declarations=output.join(" ");
    for (const [,name,key] of indices) {
      const id=values.get(key)!;
      const declaration=new RegExp("const (\\w+) : u32 = # "+name+" ;").exec(code);
      if (!declaration || !declarations.includes("const "+declaration[1]+" : u32 = "+id+" ;")) continue;
      let range="";
      for (let n=key.charCodeAt(0);n<128 && values.get(String.fromCharCode(n))===id+range.length;n++)
        range+=String.fromCharCode(n);
      bases.set(declaration[1],range);
    }
  }
  // Literal spellings are independent of the deferred environment entries.
  // Never publish incomplete indices or an incomplete expansion.
  if (output && literals) for (const [module,members] of known) literals.set(module,members);
  return missing ? undefined : output;
}

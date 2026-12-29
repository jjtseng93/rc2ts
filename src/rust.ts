import { openSync, readSync, closeSync } from "node:fs";
import {attributeComment,attributeError,metadataAttribute} from "./item-attributes";
// Shared lexer for import discovery and the item translator. A raw string or
// nested comment must never create a module or change a delimiter's depth.
export function rustTokens(source: string, keepComments: boolean | "docs" | "all" = false, offsets?: number[]): string[] {
  const token = /\s+|\/\/[^\n]*|\/\*|(?:br|cr|r)(#{0,255})"[\s\S]*?"\1|(?:b|c)?"(?:\\[\s\S]|[^"\\])*"|b?'(?:\\(?:u\{[a-fA-F\d_]+\}|x[0-9a-fA-F]{2}|.)|[^'\\\n])'|(?:r#)?[\p{ID_Start}_][\p{ID_Continue}_]*|::|->|=>|\.\.|&&|\|\||==|!=|(?:0x[\da-fA-F_]+|0o[0-7_]+|0b[01_]+|\d[\d_]*)(?:[ui](?:8|16|32|64|128|size))?|\S/gu;
  // Decimal fractions, exponents and type suffixes must touch the digits.
  // Leave the dots in 2..4 and 2.pow(3) for the expression parser.
  const floatTail=/(?:\.\d[\d_]*(?:[eE][+-]?_*\d[\d_]*)?|[eE][+-]?_*\d[\d_]*)(?:f32|f64)?|f32|f64|\.(?![.\p{ID_Start}_\d])/uy;
  const result: string[] = [];
  if (/^#!(?!\s*\[)/.test(source)) token.lastIndex=source.indexOf("\n")<0 ? source.length : source.indexOf("\n");
  let match;
  while ((match = token.exec(source))) {
    let text = match[0];
    // Rust's parser splits a decimal token in chained tuple accesses
    // (pair.0.1). Keep the indices separate, even after intervening trivia.
    if (/^[.eEf]$/.test(source[token.lastIndex]) && /^\d[\d_]*$/.test(text)) {
      let prev=result.length-1;
      while (result[prev]?.startsWith("//")) prev--;
      if (result[prev]!==".") {
        floatTail.lastIndex=token.lastIndex;
        const tail=floatTail.exec(source);
        if (tail) { text+=tail[0]; token.lastIndex=floatTail.lastIndex; }
      }
    }
    if (text === "/*") {
      let depth = 1, i = token.lastIndex;
      while (depth && i < source.length) {
        if (source.startsWith("/*", i)) { depth++; i += 2; }
        else if (source.startsWith("*/", i)) { depth--; i += 2; }
        else i++;
      }
      if (depth) throw new SyntaxError("未結束的 Rust 區塊註解");
      if (keepComments==="all" || keepComments==="docs" && (source[match.index+2]==="!" ||
          (source[match.index+2]==="*" && !["*","/"].includes(source[match.index+3])))) {
        // JS block comments cannot nest. Keep even a Rust doctest containing
        // another block comment inert by quoting each line separately.
        offsets?.push(match.index);
        const lines=source.slice(match.index,i).split(/\r?\n/);
        result.push(lines.map(line=>line?"// "+line:"//").join("\n"));
      }
      token.lastIndex = i;
      continue;
    }
    if (/^\s/.test(text) || (!keepComments && text.startsWith("//"))) continue;
    offsets?.push(match.index);
    result.push(text);
  }
  return result;
}

export function identifierToken(token:string|undefined) {
  return token!==undefined && /^(?:r#)?[\p{ID_Start}_]\p{ID_Continue}*$/u.test(token);
}

// Keep raw tokens through parsing so r#use cannot start a directive.
// Strip the prefix only when comparing or storing identifier names.
export function identifierName(token:string) {
  if (!token?.startsWith("r#") || !identifierToken(token)) return token;
  const name=token.slice(2);
  if (["_","crate","self","Self","super"].includes(name)) throw new SyntaxError("不可使用原始識別字 "+token);
  return name;
}

const closers = new Map([["{","}"], ["[","]"], ["(",")"]]);
export function groupEnd(tokens: string[], start: number): number {
  const expected = closers.get(tokens[start]);
  if (!expected) throw new SyntaxError("預期開括號");
  let depth = 1;
  for (let i = start+1; i < tokens.length; i++) {
    if (tokens[i] === tokens[start]) depth++;
    if (tokens[i] === expected && --depth === 0) return i+1;
  }
  throw new SyntaxError("未結束的 " + tokens[start]);
}

function environment() {
  if (process.platform==="win32") return "msvc";
  if (process.platform!=="linux") return "";
  const report=process.report?.getReport() as {header?:{glibcVersionRuntime?:string}}|undefined;
  if (report?.header?.glibcVersionRuntime) return "gnu";
  // Check the ELF interpreter, without assuming every non-glibc host uses musl.
  const fd=openSync(process.execPath,"r");
  try {
    const header=Buffer.alloc(4096);
    const size=readSync(fd,header,0,header.length,0);
    if (header.subarray(0,size).includes("/ld-musl-")) return "musl";
  } finally { closeSync(fd); }
  return "";
}
const hostEnv=environment();
export function targetTriple(cfg:ReadonlySet<string>) {
  const value=(name:string)=>[...cfg].find(f=>f.startsWith(name+"="))?.slice(name.length+1);
  const arch=value("target_arch"), os=value("target_os"), env=value("target_env");
  if (os==="linux" && env) return arch+"-unknown-linux-"+env;
  if (os==="macos") return arch+"-apple-darwin";
  if (os==="windows" && env) return arch+"-pc-windows-"+env;
}
export function targetArchitecture(value:string=process.arch) {
  if (value==="x64" || value==="x86_64") return "x86_64";
  if (value==="arm64" || value==="aarch64") return "aarch64";
  if (value===process.arch) return value;
  throw new SyntaxError("未知架構 "+value);
}

export function hostCfg(targetArch?:string,targetOS?:string): Set<string> {
  if (targetOS!==undefined && !["windows","linux","macos"].includes(targetOS)) throw new SyntaxError("不支援的目標作業系統 "+targetOS);
  const os = targetOS ?? (process.platform === "win32" ? "windows" : process.platform === "darwin" ? "macos" : process.platform);
  const env=os==="windows" ? "msvc" : os==="macos" ? "" : os==="linux" && process.platform!=="linux" ? "gnu" : hostEnv;
  const family = os === "windows" ? "windows" : "unix";
  const arch = targetArchitecture(targetArch);
  const atomics = ["8","16","32","ptr"];
  if (["x86_64","aarch64"].includes(arch)) atomics.push("64");
  if (arch==="aarch64" || (["windows","macos"].includes(os) && arch==="x86_64")) atomics.push("128");
  const features=arch==="x86_64" ? ["fxsr","sse","sse2"] : arch==="aarch64" ? ["neon"] : [];
  if (["windows","macos"].includes(os) && arch==="x86_64") features.push("cmpxchg16b","sse3","lahfsahf");
  if (os==="macos" && arch==="x86_64") features.push("ssse3","sse4.1");
  if (os==="windows" && arch==="aarch64") features.push("outline-atomics");
  // rustc_session::config::cfg and Target::infer_c_{char,long} for the supported hosts.
  const width=["ia32","arm"].includes(arch) ? 32 : 64;
  const unsignedChar=["aarch64","arm"].includes(arch) && os!=="windows" && os!=="macos";
  const cTypes=["target_c_char="+(unsignedChar ? "u8" : "i8"),"target_c_short=i16","target_c_int=i32",
    "target_c_long="+(width===64 && os!=="windows" ? "i64" : "i32"),"target_c_longlong=i64","target_c_float=f32","target_c_double=f64"];
  return new Set([...cTypes,...features.map(f=>"target_feature="+f),"target_has_atomic","target_has_atomic_load_store",...atomics.flatMap(width=>["target_has_atomic="+width,"target_has_atomic_load_store="+width]),family, "target_env=" + env, "debug_assertions", "panic=unwind", "target_endian=little",
    ...(os==="windows" ? ["target_vendor=pc"] : os==="macos" ? ["target_vendor=apple"] : []), "target_family=" + family, "target_arch=" + arch, "target_os=" + os,
    "target_pointer_width=" + width]);
}

export function cfgMatches(predicate: string[], flags: ReadonlySet<string>): boolean {
  let i = 0;
  function parse(): boolean {
    const key = predicate[i++];
    if (!key) throw new SyntaxError("預期 cfg 條件");
    if (predicate[i] === "=") {
      i++;
      const value = predicate[i++];
      if (!value?.startsWith('"')) throw new SyntaxError("預期 cfg 字串");
      return flags.has(key + "=" + value.slice(1,-1));
    }
    if (predicate[i] !== "(") return key === "true" || (key !== "false" && flags.has(key));
    i++;
    const args: boolean[] = [];
    while (predicate[i] !== ")") {
      args.push(parse());
      if (predicate[i] !== ",") break;
      i++;
    }
    if (predicate[i++] !== ")") throw new SyntaxError("未結束的 cfg");
    if (key === "all") return args.every(Boolean);
    if (key === "any") return args.some(Boolean);
    if (key === "not" && args.length === 1) return !args[0];
    throw new SyntaxError("未知 cfg 運算子 " + key);
  }
  const result = parse();
  if (i !== predicate.length) throw new SyntaxError("無效的 cfg 條件");
  return result;
}

// Return the end of an item without looking through its body.
export function itemEnd(tokens: string[], start: number): number {
  if (tokens[start]==="{") return groupEnd(tokens,start);
  if (tokens[start]==="enum") {
    const body=enumBody(tokens,start);
    if (body>=0) return groupEnd(tokens,body);
  }
  // Struct patterns, block initializers and let-else can each contain
  // braces before the semicolon that terminates the whole statement.
  const item=tokens[start]==="pub"?(tokens[start+1]==="("?groupEnd(tokens,start+1):start+1):start;
  const semicolon = tokens[start] === "let" || tokens[item] === "use" || tokens[item] === "static" ||
    tokens[item]==="const"&&tokens[item+2]===":";
  for (let i=start; i<tokens.length; i++) {
    if (tokens[i] === ";") return i+1;
    if (tokens[i] === "}") return i;
    if (tokens[i] === "{" && !semicolon) return groupEnd(tokens,i);
    if (closers.has(tokens[i])) i = groupEnd(tokens,i)-1;
  }
  return tokens.length;
}

function attribute(body: string[], flags: ReadonlySet<string>): string[] | null {
  const kind = body[0];
  if (kind !== "cfg" && kind !== "cfg_attr") return ["#", "[", ...body, "]"];
  const args = body.slice(2,-1);
  if (kind === "cfg") return cfgMatches(args, flags) ? [] : null;
  let comma = 0;
  while (comma < args.length && args[comma] !== ",") {
    comma = closers.has(args[comma]) ? groupEnd(args,comma) : comma+1;
  }
  if (!cfgMatches(args.slice(0,comma),flags)) return [];
  const result = [];
  for (let i=comma+1; i<args.length;) {
    const start = i;
    while (i<args.length && args[i] !== ",") i = closers.has(args[i]) ? groupEnd(args,i) : i+1;
    const nested = attribute(args.slice(start,i),flags);
    if (!nested) return null;
    result.push(...nested);
    i++;
  }
  return result;
}

// Ignore non-binding crate metadata only for an import-led module.
// Evaluate cfg_attr before inspecting the list and reject unknown active
// inner attributes rather than losing prelude or macro semantics.
export function importHeader(tokens:string[],flags:ReadonlySet<string>):string[] {
  let i=0;
  const skipComments=()=>{ while (tokens[i]?.startsWith("//")) i++; };
  skipComments();
  if (tokens[i]!=="#" || tokens[i+1]!=="!") return tokens;
  const prefix=tokens.slice(0,i);
  let needsHeader=false;
  while (tokens[i]==="#" && tokens[i+1]==="!" && tokens[i+2]==="[") {
    const end=groupEnd(tokens,i+2);
    const body=tokens.slice(i+3,end-1).filter(t=>!t.startsWith("//"));
    if (["feature","register_tool","recursion_limit","rustc_diagnostic_item","cfg_attr"].includes(body[0])) needsHeader=true;
    const attrs=attribute(body,flags);
    if (attrs===null) return tokens;
    for (let j=0;j<attrs.length;) {
      const after=groupEnd(attrs,j+1);
      if (!metadataAttribute(attrs.slice(j+2,after-1),"crate")) return tokens;
      j=after;
    }
    prefix.push(...tokens.slice(i,end).filter(t=>t.startsWith("//")));
    i=end;
    while (tokens[i]?.startsWith("//")) prefix.push(tokens[i++]);
  }
  // Ordinary lint and doc attributes already go through configureAt.
  if (!needsHeader) return tokens;
  const start=i;
  while (tokens[i]==="#" && tokens[i+1]==="[") {
    i=groupEnd(tokens,i+1);
    skipComments();
  }
  if (tokens[i]==="pub") {
    i++;
    if (tokens[i]==="(") i=groupEnd(tokens,i);
  }
  if (tokens[i]!=="use" && tokens[i]!=="mod" && !(tokens[i]==="extern" && tokens[i+1]==="crate")) return tokens;
  return prefix.concat(tokens.slice(start));
}

// Generic enum headers can include const defaults with their own braces.
export function enumBody(tokens:string[],start:number) {
  let depth=0;
  for (let i=start+2;i<tokens.length;i++) {
    const token=tokens[i];
    if (token==="{" && !depth) return i;
    if (token===";" || token==="}") break;
    if (closers.has(token)) i=groupEnd(tokens,i)-1;
    else if (token==="<") depth++;
    else if (token===">" && depth) depth--;
  }
  return -1;
}

// Select fields and variants before lookup. Only field types may contain
// top-level generic argument lists with commas between arguments.
export function configuredMembers(tokens:string[],start:number,end:number,flags:ReadonlySet<string>,fields:boolean) {
  const result:string[]=[];
  for (let i=start;i<end;) {
    const attrs:string[]=[];
    let enabled=true;
    while (i<end && (tokens[i].startsWith("//") || (tokens[i]==="#" && tokens[i+1]==="["))) {
      if (tokens[i].startsWith("//")) { attrs.push(tokens[i++]); continue; }
      const after=groupEnd(tokens,i+1);
      const parsed=attribute(tokens.slice(i+2,after-1).filter(t=>!t.startsWith("//")),flags);
      if (!parsed) enabled=false;
      else attrs.push(...parsed);
      i=after;
    }
    const first=i;
    let depth=0;
    while (i<end && (depth || tokens[i]!==",")) {
      if (fields && tokens[i]==="<") depth++;
      if (fields && tokens[i]===">" && depth) depth--;
      i=closers.has(tokens[i]) ? groupEnd(tokens,i) : i+1;
    }
    if (i<end) i++;
    if (enabled) result.push(...attrs,...tokens.slice(first,i));
  }
  return result;
}

// A cfg on an if statement controls the entire chain. Braces inside a
// condition (macro arguments, struct patterns) do not start its body.
export function conditionalEnd(tokens:string[],start:number):number {
  const next=(i:number)=>{ while (tokens[i]?.startsWith("//")) i++; return i; };
  let i=start;
  while (tokens[i]==="if") {
    const condition=next(i+1);
    i=condition;
    for (;;) {
      if (!tokens[i] || tokens[i]===";" || tokens[i]==="}") throw new SyntaxError("缺少 if 區塊");
      if (!closers.has(tokens[i])) { i++; continue; }
      const end=groupEnd(tokens,i);
      if (tokens[i]==="{" && i!==condition && tokens[i-1]!=="!" && tokens[next(end)]!=="=") {
        const after=next(end);
        if (tokens[after]!=="else") return end;
        i=next(after+1);
        break;
      }
      i=end;
    }
  }
  if (tokens[i]!=="{") throw new SyntaxError("缺少 else 區塊");
  return groupEnd(tokens,i);
}

// Scan an expression fragment up to a macro separator. In a turbofish,
// commas belong to the generic arguments. A comparison does not open one.
export function expressionEnd(tokens:string[],pos:number,stop:string,adjacent=false):number {
  const start=pos;
  let angles=0;
  while (pos<tokens.length && (angles || tokens[pos]!==stop) && tokens[pos]!==";" && tokens[pos]!=="=>") {
    // In $( $name:ident $value:expr )* there is no separator. A new
    // identifier or literal after a finished operand starts the next row.
    // Keep operators, calls, casts and nested generic arguments together.
    if (adjacent && !angles) {
      const word=/^[\p{ID_Start}_0-9"']/u;
      const prev=tokens[pos-1],next=tokens[pos];
      if (next===",") break;
      if (pos>start && word.test(next) && !["as","else","in"].includes(next) &&
          (word.test(prev) || [")","]","}","?"].includes(prev)) &&
          !["as","if","else","let","match","return","break","yield","move","async","for","in","mut","const","ref","while"].includes(prev)) break;
    }
    if (tokens[pos]==="<" && (angles || tokens[pos-1]==="::")) angles++;
    else if (tokens[pos]===">" && angles) angles--;
    pos=closers.has(tokens[pos]) ? groupEnd(tokens,pos) : pos+1;
  }
  return angles ? -1 : pos;
}

// Only the standard library core crate owns the built-in crate::cfg_select.
// Keep this context separate from flags visible to Rust cfg predicates.
export class CoreCfg extends Set<string> {}

function cfgSelectIndex(tokens:string[],i:number,flags:ReadonlySet<string>,shadowed:boolean) {
  if (tokens[i-1]==="::") return -1;
  if (flags instanceof CoreCfg && tokens[i]==="crate" && tokens[i+1]==="::" && tokens[i+2]==="cfg_select") return i+2;
  return !shadowed && tokens[i]==="cfg_select" ? i : -1;
}

// Positioned queries must retain the one attribute containing their
// marker after cfg filtering, even when discovery drops other attributes.
export const pathMarker="\0path";

// Apply cfg before discovering imports and rendering enabled items.
export function configure(tokens: string[], flags: ReadonlySet<string>, discovery = false, blockMacros=false): string[] {
  return configureAt(tokens,flags,discovery,0,blockMacros);
}

// Keep removal positions separate from the tokens. Discovery and name
// resolution must see exactly the same stream as a normal cfg evaluation.
export function configuredItems(input:string[],flags:ReadonlySet<string>){
  const removed=new Set<number>();
  const tokens=configureAt(input,flags,false,0,false,removed);
  return {tokens,inactive:removed.size>0 && onlyDisabledBodies(tokens,removed)};
}

function onlyDisabledBodies(tokens:string[],removed:ReadonlySet<number>){
  let i=0;
  while(i<tokens.length){
    if(tokens[i].startsWith("//")){i++;continue;}
    if(tokens[i]==="#" && tokens[i+1]==="["){i=groupEnd(tokens,i+1);continue;}
    if(tokens[i]==="pub"){
      i++;
      if(tokens[i]==="(")i=groupEnd(tokens,i);
    }
    if(tokens[i++]!=="fn")return false;
    while(i<tokens.length && tokens[i]!=="{"){
      if(tokens[i]===";")return false;
      i=["(","["].includes(tokens[i])?groupEnd(tokens,i):i+1;
    }
    if(tokens[i++]!=="{")return false;
    let disabled=false;
    while(i<tokens.length){
      if(removed.has(i))disabled=true;
      if(tokens[i]==="}")break;
      if(!tokens[i].startsWith("//") && tokens[i]!==";")return false;
      i++;
    }
    if(!disabled || tokens[i++]!=="}")return false;
  }
  return true;
}

// cfg_select! splices the selected tokens into the surrounding context.
// The braces delimiting an arm do not introduce a new scope.
function configureAt(tokens:string[],flags:ReadonlySet<string>,discovery:boolean,braces:number,blockMacros:boolean,
                     removed?:Set<number>):string[] {
  const out: string[] = [];
  let shadow:number|undefined;
  for (let i=0; i<tokens.length;) {
    if (shadow!==undefined && braces<shadow) shadow=undefined;
    if (shadow===undefined && tokens[i]==="macro_rules" && tokens[i+1]==="!" && tokens[i+2]==="cfg_select")
      shadow=braces;
    const record=tokens[i]==="struct" || tokens[i]==="union";
    const brace=tokens[i]==="enum" || (record && tokens[i+2]==="<") ? enumBody(tokens,i) :
      record && tokens[i+2]==="{" ? i+2 : -1;
    if (brace>=0) {
      const after=groupEnd(tokens,brace);
      out.push(...tokens.slice(i,brace+1),...configuredMembers(tokens,brace+1,after-1,flags,tokens[i]!=="enum"),"}");
      i=after;
      continue;
    }
    const select=cfgSelectIndex(tokens,i,flags,shadow!==undefined);
    if (select>=0 && tokens[select+1]==="!" && closers.has(tokens[select+2])) {
      i=select;
      const end = groupEnd(tokens,i+2);
      const arms = tokens.slice(i+3,end-1).filter(t=>!t.startsWith("//"));
      let matched=false;
      for (let j=0;j<arms.length;) {
        const arrow = arms.indexOf("=>",j);
        if (arrow === -1 || arrow+1>=arms.length) throw new SyntaxError("預期 cfg_select 分支");
        const block=arms[arrow+1]==="{";
        const after=block ? groupEnd(arms,arrow+1) : expressionEnd(arms,arrow+1,",");
        if (after<=arrow+1 || (!block && after<arms.length && arms[after]!==","))
          throw new SyntaxError("無效的 cfg_select 分支");
        if (arms[j] === "_" || cfgMatches(arms.slice(j,arrow),flags)) {
          const selected=block ? arms.slice(arrow+2,after-1) : arms.slice(arrow+1,after);
          matched=true;
          for (const token of configureAt(selected,flags,discovery,braces,blockMacros)) out.push(token);
          break;
        }
        j=after+Number(arms[after] === ",");
      }
      if (!matched) throw new SyntaxError("cfg_select 沒有符合的分支");
      i=end;
      continue;
    }
    // cfg predicates in macro templates can contain unexpanded metavariables.
    if (closers.has(tokens[i]) && (tokens[i-1] === "!" || tokens[i-3] === "macro_rules" || tokens[i-2] === "macro")) {
      let end = groupEnd(tokens,i);
      // A macro declaration with a separate parameter list also has an
      // unexpanded body. Its cfg predicates may reference those parameters.
      if (tokens[i-2]==="macro" && tokens[i]==="(" && tokens[end]==="{") end=groupEnd(tokens,end);
      while (i < end) out.push(tokens[i++]);
      continue;
    }
    if (!discovery && tokens[i]==="#" && tokens[i+1]==="!" && tokens[i+2]==="[" && tokens[i+3]!=="cfg") {
      const end=groupEnd(tokens,i+2);
      const body=tokens.slice(i+3,end-1).filter(t=>!t.startsWith("//"));
      const ordinary=["allow","warn","deny","forbid","expect","doc"].includes(body[0]);
      if(ordinary&&metadataAttribute(body,"crate")){i=end;continue;}
      if(removed&&!braces&&out.every(t=>t.startsWith("//"))){
        const attrs=attribute(body,flags);
        if(attrs===null){removed.add(0);return [];}
        let j=0;
        while(j<attrs.length){
          const after=groupEnd(attrs,j+1);
          if(!metadataAttribute(attrs.slice(j+2,after-1),"crate"))break;
          out.push(attributeComment(["#","!",...attrs.slice(j+1,after)]));
          j=after;
        }
        if(j===attrs.length){i=end;continue;}
      }
    }
    if (tokens[i] === "#" && tokens[i+1] === "!" && tokens[i+2] === "[" && tokens[i+3] === "cfg" && !braces) {
      const end = groupEnd(tokens,i+2);
      if (!attribute(tokens.slice(i+3,end-1),flags)) {
        removed?.add(0);
        return [];
      }
      i=end;
      continue;
    }
    if (tokens[i] === "{") braces++;
    if (tokens[i] === "}") braces--;
    if (tokens[i] !== "#" || tokens[i+1] !== "[") { out.push(tokens[i++]); continue; }
    const start = i;
    let enabled = true;
    const attrs: string[] = [];
    while (tokens[i] === "#" && tokens[i+1] === "[") {
      const end = groupEnd(tokens,i+1);
      const body = tokens.slice(i+2,end-1).filter(t=>!t.startsWith("//"));
      const parsed = attribute(body,flags);
      if (!parsed) enabled = false;
      else attrs.push(...parsed);
      i=end;
      while (tokens[i]?.startsWith("//")) attrs.push(tokens[i++]);
    }
    let j=i;
    if (tokens[j] === "pub") {
      j++;
      if (tokens[j] === "(") j=groupEnd(tokens,j);
    }
    let last=j+Number(tokens[j]==="::");
    while (tokens[last+1]==="::") last+=2;
    const invocation=((discovery && (!braces || blockMacros)) || (!discovery && braces && identifierToken(tokens[last])) ||
      cfgSelectIndex(tokens,j,flags,shadow!==undefined)===last) && tokens[last+1]==="!" && closers.has(tokens[last+2]);
    if (braces && (tokens[j]==="if" || tokens[j]==="{" || tokens[j]==="let")) {
      if (!enabled) {
        removed?.add(out.length);
        i=tokens[j]==="if" ? conditionalEnd(tokens,j) : itemEnd(tokens,j);
      }
      else if (!discovery) out.push(...attrs);
    } else if (!invocation && !["mod","use","fn","struct","union","enum","const","type","trait","impl","static","extern","unsafe","macro","macro_rules","include"].includes(tokens[j])) {
      out.push(...tokens.slice(start,i));
    } else if (!enabled) {
      removed?.add(out.length);
      i = invocation ? groupEnd(tokens,last+2) : itemEnd(tokens,j);
    }
    else if (discovery || tokens[j] === "mod" || tokens[j] === "use" || tokens[j] === "include" || (tokens[j] === "extern" && tokens[j+1] === "crate")) {
      // A declarative derive matches the configured item including its
      // remaining outer attributes, even those before the derive.
      const derived=discovery && blockMacros && (tokens[j]==="struct" || tokens[j]==="enum") &&
        attrs.some((t,k)=>t==="#" && ["derive","derive_const"].includes(attrs[k+2]));
      for (let k=0;k<attrs.length;) {
        if (attrs[k]?.startsWith("//")) { k++; continue; }
        const end=groupEnd(attrs,k+1);
        const macro = ["prelude_import","macro_use","macro_export","rustc_builtin_macro","proc_macro_derive","proc_macro","proc_macro_attribute"].includes(attrs[k+2]);
        if (removed && !discovery && !["path","macro_use","prelude_import"].includes(attrs[k+2]) &&
            !metadataAttribute(attrs.slice(k+2,end-1))) throw attributeError(attrs.slice(k+2,end-1));
        const declaration = tokens[j] === "impl" && attrs.slice(k,end).includes("trait");
        // Resolution needs the actual library and symbol, including a
        // target-specific rename selected by cfg_attr.
        const linkage=["link","link_name","link_ordinal","linkage","rustc_intrinsic"].includes(
          attrs[k+2]==="unsafe" && attrs[k+3]==="(" ? attrs[k+4] : attrs[k+2]);
        const recordDerive=["derive","derive_const"].includes(attrs[k+2]) && attrs[k+3]==="(" &&
          (tokens[j]==="struct" || tokens[j]==="enum");
        if (derived || attrs[k+2] === "path" || (discovery && (macro || declaration || linkage || recordDerive ||
            attrs.slice(k,end).includes(pathMarker)))) out.push(...attrs.slice(k,end));
        k=end;
      }
    } else out.push(...attrs);
  }
  return out;
}

// Rust permits names such as rustc_ast::util::case that cannot be JS bindings.
// '$' is not a Rust identifier character, so this escape is unambiguous.
const reserved = new Set("arguments case catch class debugger default delete do eval extends finally function instanceof interface new null package switch throw typeof var void with".split(" "));
export function tsName(name: string) {
  return reserved.has(name) ? "$" + name : name;
}

// Match a complete immutable string item. Keep the literal token intact so
// projected imports use exactly the same escape checks as full translation.
export function stringItemEnd(tokens:string[],start:number):number|undefined {
  if (!["const","static"].includes(tokens[start]) || tokens[start+2]!==":" || tokens[start+3]!=="&") return;
  let i=start+4;
  if (tokens[i]==="'" && tokens[i+1]==="static") i+=2;
  if (tokens[i]==="str" && tokens[i+1]==="=" && /^(?:r#*)?"/.test(tokens[i+2]) && tokens[i+3]===";") return i+4;
}

// Match the complete primitive slice type of a constant, including the
// assignment boundary so an array or a user-defined type cannot match.
export function constSliceElement(tokens:string[],start:number):"char"|"str"|undefined {
  let i=start;
  if (tokens[i++]!=="&") return;
  if (tokens[i]==="'" && tokens[i+1]==="static") i+=2;
  if (tokens[i++]!=="[") return;
  const borrowed=tokens[i]==="&";
  if (borrowed) {
    i++;
    if (tokens[i]==="'" && tokens[i+1]==="static") i+=2;
  }
  const element=borrowed ? "str" : "char";
  if (tokens[i]===element && tokens[i+1]==="]" && tokens[i+2]==="=") return element;
}

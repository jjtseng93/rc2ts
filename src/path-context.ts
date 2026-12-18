import {mappedValues} from "./callback-shape";
import {attributeField} from "./attribute-fields";
import {namedTraitImpl,indexInherentFunctions,turbofish,type InherentFunctions} from "./associated-functions";
import {identifierName,identifierToken,conditionalEnd,configure,enumBody,expressionEnd,groupEnd,itemEnd,pathMarker,rustTokens} from "./rust";
import {readDirective,visibility,type Directives,type Use} from "./use";

// A leading underscore is valid in a Rust name. A lone _ is a placeholder.
export function pathIdentifier(token:string|undefined) {
  return token!=="_" && identifierToken(token);
}

// Collect only groups enclosing the requested token. Completed items in
// sibling blocks must not contribute a receiver or an inline module.
function enclosingHeaders(t:string[],at:number) {
  const headers:{tokens:string[];open:number;end:number}[]=[];
  let start=0,signatureStart=0,inSignatureGroup=false;
  for (let i=0;i<at;i++) {
    if (t[i]===";") {
      start=i+1;
      if (!inSignatureGroup) signatureStart=start;
    }
    if (!["(","[","{"].includes(t[i])) continue;
    const end=groupEnd(t,i);
    if (end<=at) {
      // A destructuring pattern in an earlier parameter does not end
      // the signature. Nor does the separator in an array length.
      if (t[i]==="{") {
        start=end;
        if (!inSignatureGroup) signatureStart=end;
      }
      i=end-1;
      continue;
    }
    if (t[i-1]==="#" || t[i-3]==="macro_rules" || t[i-2]==="quote" && t[i-1]==="!") return;
    // Ordinary names inside macro arguments can be looked up at the
    // invocation. Self needs an actual impl, not a generated template.
    if (t[i-1]==="!" && ["Self","use","extern"].includes(t[at])) return;
    if (t[i]==="{") {
      headers.push({tokens:t.slice(start,i),open:i,end});
      signatureStart=i+1;
      inSignatureGroup=false;
    } else inSignatureGroup=true;
    start=i+1;
  }
  if (t.slice(start,at).includes("use")) return;
  // Generic parameters are in scope in the declaration itself, including
  // supertrait arguments and where clauses. Exclude body-local imports.
  const prefix=t.slice(signatureStart,at);
  const first=headerStart(prefix);
  const impl=prefix[first]==="impl";
  if (impl || ["fn","trait","struct","enum","union"].includes(prefix[first]) && pathIdentifier(prefix[first+1])) {
    let end=signatureStart+first+(impl ? 1 : 2);
    while (end<t.length && ![";","{","}"].includes(t[end]))
      end=["(","["].includes(t[end]) ? groupEnd(t,end) : end+1;
    if (at<end) headers.push({tokens:t.slice(signatureStart,end),open:-1,end});
  }
  return headers;
}

// A nested item cannot capture the function's generic parameters.
// Check each forwarding site as well as the final emitted expression.
export function retainsFunctionScope(t:string[],at:number,name:string) {
  function shadows(start:number,end:number) {
    for(let i=start;i<end;i++) {
      if(["(","{","["].includes(t[i])) i=groupEnd(t,i)-1;
      else if(["struct","union","enum","mod","type","trait"].includes(t[i]) &&
        identifierName(t[i+1])===name) return true;
    }
    return false;
  }
  const headers=enclosingHeaders(t,at);
  return !!headers && !shadows(0,t.length) && headers.every(({tokens,open,end})=>{
    const kind=tokens[headerStart(tokens)];
    return !shadows(open+1,end-1) && !["fn","mod","trait","impl","struct","enum","union","static","type"].includes(kind) &&
      !(tokens[0]==="const" && tokens.length>1);
  });
}

function headerStart(t:string[]) {
  let i=0;
  while (t[i]==="#" && (t[i+1]==="[" || t[i+1]==="!")) {
    const open=i+(t[i+1]==="!" ? 2 : 1);
    if (t[open]!=="[") return i;
    i=groupEnd(t,open);
  }
  i=visibility(t,i).end;
  while (["unsafe","async","const","default"].includes(t[i])) i++;
  if (t[i]==="extern") {
    i++;
    if (t[i]?.startsWith('"')) i++;
  }
  return i;
}

// The module audit and positioned queries must see the same variant set.
export function localEnumAt(t:string[],i:number,end:number) {
  if (t[i]!=="enum" || !pathIdentifier(t[i+1])) return;
  const brace=enumBody(t,i);
  if (brace<0 || brace>=end) return;
  const variants:string[]=[],last=groupEnd(t,brace)-1;
  for (let k=brace+1;k<last;) {
    if (t[k]==="#") { k=groupEnd(t,k+1); continue; }
    variants.push(identifierName(t[k++]));
    while (k<last && t[k]!==",") k=["{","[","("].includes(t[k]) ? groupEnd(t,k) : k+1;
    k++;
  }
  return {name:identifierName(t[i+1]),variants,last};
}

type LocalCall={frame:Use[];path:string[];args:string[]};
type LocalType={impls:NonNullable<ReturnType<typeof namedTraitImpl>>[];frame:Use[];name:string;kind:"struct"|"union"|"enum";variants?:string[];methods:InherentFunctions};

export function expandedBlockTypes(tokens:string[]) {
  const types:LocalType[]=[];
  blockUses(["{",...tokens,"}"],0,tokens.length+2,types);
  return types;
}

// A block-level use is in scope before its textual declaration too.
// Skip sibling blocks and macro argument groups, including captures use<T>.
function blockUses(t:string[],open:number,end:number,types:LocalType[],calls?:LocalCall[],constants?:Set<string>) {
  const d:Directives={uses:[],modules:[]};
  // The same frame owns declarations and impls regardless of item order.
  const methods:InherentFunctions=new Map(),impls:LocalType["impls"]=[];
  const shadowed=new Set<string>();
  for (let i=open+1;i<end-1;) {
    const local=localEnumAt(t,i,end);
    if (local) {
      types.push({impls,frame:d.uses,name:local.name,kind:"enum",variants:local.variants,methods});
      i=local.last+1;
    } else if ((t[i]==="struct" || t[i]==="union") && pathIdentifier(t[i+1])) {
      types.push({impls,frame:d.uses,name:identifierName(t[i+1]),kind:t[i]==="struct" ? "struct" : "union",methods});
      i=itemEnd(t,i);
    } else if (constants && t[i]==="const" && pathIdentifier(t[i+1]) && t[i+2]===":" &&
        ["{",";","}","]"].includes(t[i-1])) {
      constants.add(identifierName(t[i+1]));
      i+=3;
    } else if (t[i]==="impl" && ["{",";","}","]","unsafe"].includes(t[i-1])) {
      const next=itemEnd(t,i);
      const impl=namedTraitImpl(t,i);
      if (impl) impls.push(impl);
      else indexInherentFunctions(t,i,next,methods);
      i=next;
    } else if (calls && t[i]==="macro_rules" && t[i+1]==="!" && ["(","[","{"].includes(t[i+3])) {
      shadowed.add(t[i+2]);
      i=groupEnd(t,i+3);
    } else if (calls && t[i]==="!" && ["(","[","{"].includes(t[i+1]) && /^\w+$/.test(t[i-1])) {
      let start=i-1;
      while (start>open+2 && t[start-1]==="::" && /^\w+$/.test(t[start-2])) start-=2;
      const end=groupEnd(t,i+1);
      if (["{",";","}"].includes(t[start-1]) && (start<i-1 || !shadowed.has(t[start])))
        calls.push({frame:d.uses,path:t.slice(start,i).filter(x=>x!=="::"),args:t.slice(i+2,end-1)});
      i=end;
    } else if (["(","[","{"].includes(t[i])) i=groupEnd(t,i);
    else if (t[i]==="use" && t[i+1]!=="<" && ["{",";","}"].includes(t[i-1]))
      i=readDirective(t,i,d);
    else i++;
  }
  return d.uses;
}

// A pattern capture may be forwarded to another macro, discarded by cfg,
// or expanded in several blocks. Inspect only the imports enclosing this
// substitution. Skip sibling scopes and opaque macro arguments.
export function expandedPatternPaths(output:string[],start:number,length:number,flags:ReadonlySet<string>,inherited=false) {
  const tokens=output.map(s=>s==="$crate" ? "crate" : s);
  const pattern=tokens.slice(start,start+length);
  tokens.splice(start,length,pathMarker);
  const t=configure(tokens,flags,true,true),at=t.indexOf(pathMarker);
  if(at<0) return;
  const frames:Use[][]=[];
  for(let i=0;i<at;i++) {
    if(!["(","[","{"].includes(t[i])) continue;
    const end=groupEnd(t,i);
    if(end<=at) { i=end-1; continue; }
    if(t[i-1]==="!" || t[i-3]==="macro_rules") return;
    if(t[i]==="{") {
      const uses=blockUses(t,i,end,[]);
      if(uses.length) frames.unshift(uses);
    }
  }
  if(!frames.length && !inherited) return;
  const paths:string[][]=[],leaves:number[]=[];
  let i=Number(pattern[0]==="|");
  while(i<pattern.length) {
    if(!pathIdentifier(pattern[i]) || ["ref","mut"].includes(pattern[i])) return;
    const path=[identifierName(pattern[i++])];
    while(pattern[i]==="::" && pathIdentifier(pattern[i+1])) {
      path.push(identifierName(pattern[i+1]));
      i+=2;
    }
    leaves.push(start+i-1);
    if(["(","{"].includes(pattern[i])) i=groupEnd(pattern,i);
    paths.push(path);
    if(i<pattern.length && pattern[i++]!=="|") return;
  }
  return {paths,leaves,frames};
}

// In <Receiver as Trait<Args>>::member the explicit trait determines the
// declaration. Skip nested projections, const blocks and function types.
export function qualifiedMember(t:string[],open:number) {
  if (t[open]!=="<") return;
  let i=open+1;
  while (i<t.length && t[i]!=="as") {
    if ([";",",",">","=",")","}","]"].includes(t[i])) return;
    if (["(","[","{"].includes(t[i])) i=groupEnd(t,i);
    else if (t[i]==="<") {
      const args=turbofish(t,i);
      if (!args) return;
      i=args.next;
    } else i++;
  }
  if (i===open+1 || t[i++]!=="as") return;
  const trait:string[]=[];
  if (t[i]==="::") { trait.push(""); i++; }
  // Keep a literal $crate distinct from a caller's crate until expansion.
  if (t[i]==="$" && t[i+1]==="crate" && t[i+2]==="::") {
    trait.push("$crate");
    i+=3;
  }
  do {
    const name=t[i++];
    if (!name?.startsWith("$crate:") && !pathIdentifier(name)) return;
    trait.push(identifierName(name));
    if (t[i]!=="::") break;
    i++;
  } while (i<t.length);
  if (t[i]==="<") {
    const args=turbofish(t,i);
    if (!args) return;
    i=args.next;
  }
  if (t[i]!==">" || t[i+1]!=="::" || !pathIdentifier(t[i+2])) return;
  return {trait,name:identifierName(t[i+2]),end:i+2};
}

// A capture such as Table<$T:ty> in a matcher declares a fragment.
// Only a transcriber (the body after =>) can emit a name at this position.
export function macroTemplateAt(t:string[],at:number) {
  for (let i=0;i<at;i++) {
    const named=t[i]==="macro";
    if (!named && (t[i]!=="macro_rules" || t[i+1]!=="!")) continue;
    const open=i+(named ? 2 : 3);
    if (!["(","[","{"].includes(t[open])) continue;
    const end=groupEnd(t,open);
    if (named && t[open]==="(") {
      if (t[end]==="{" && end<at && at<groupEnd(t,end)) return i;
      continue;
    }
    if (end<=at) { i=end-1; continue; }
    for (let j=open+1;j<at;) {
      if (t[j]==="derive" && t[j+1]==="(" && t[j+2]===")") j+=3;
      if (!["(","[","{"].includes(t[j])) break;
      const arrow=groupEnd(t,j);
      if (t[arrow]!=="=>" || arrow>=at || !["(","[","{"].includes(t[arrow+1])) break;
      j=groupEnd(t,arrow+1);
      if (at<j) return i;
      if (t[j]===";" || t[j]===",") j++;
    }
  }
}

// A name to the left of '=' or ':' in a trait argument list belongs to that
// trait. Work back to the nearest enclosing '<', skipping earlier arguments.
export function associatedBinding(t:string[],at:number) {
  // A macro can supply both the identifier and the surrounding repetition.
  // Locate its trait here, but defer the actual name lookup until expansion.
  const variable=t[at]==="$";
  const name=at+Number(variable);
  const operator=t[name+1];
  if (operator!=="=" && operator!==":") return;
  let open=at-1,depth=0;
  while (variable && t[open]==="(" && t[open-1]==="$") open-=2;
  if (!["<",","].includes(t[open]) || !pathIdentifier(t[name])) return;
  const groups:string[]=[];
  for (;open>=0;open--) {
    const token=t[open];
    if ([")","]","}"].includes(token)) { groups.push(token); continue; }
    if (["(","[","{"].includes(token)) {
      if (!groups.length) return;
      groups.pop();
      continue;
    }
    if (groups.length) continue;
    if (token===">") depth++;
    else if (token==="<") {
      if (!depth) break;
      depth--;
    } else if (!depth && [";","=>"].includes(token)) return;
  }
  if (open<1) return;
  let start=open-1;
  if (t[start]==="::") start--;
  const id=(s:string)=>s?.startsWith("$crate:") || pathIdentifier(s);
  if (!id(t[start])) return;
  const trait=[t[start]];
  while (t[start-1]==="::") {
    if (!id(t[start-2]) || ["impl","dyn","as","for"].includes(t[start-2])) {
      trait.unshift("");
      start--;
      break;
    }
    start-=2;
    trait.unshift(t[start]);
  }
  // Generic defaults and parameter bounds use the same punctuation.
  if (["impl","for","fn"].includes(t[start])) return;
  const before=t[start-1]==="$" ? start-2 : start-1;
  if (["fn","struct","enum","union","type","trait"].includes(t[before])) return;
  const args=turbofish(t,open);
  if (!args || args.next<=name+3 || variable && macroTemplateAt(t,at)===undefined) return;
  return {trait:trait.map(identifierName),name:variable ? "$"+t[name] : identifierName(t[name]),start,operator};
}

// Select the leaf rather than resolving a local spelling a second time.
// Grouped self, aliases, globs and anonymous imports need their own tree path.
export function importPosition(source:string,offset:number,flags:ReadonlySet<string>) {
  const offsets:number[]=[],raw=rustTokens(source,false,offsets);
  const index=offsets.indexOf(offset);
  if (index<0) return;
  const first=raw[index],marker="\0import";
  if (first!=="*" && !identifierToken(first)) return;
  raw[index]=marker;
  const t=configure(raw,flags,true,true),at=t.indexOf(marker);
  if (at<0) return;
  t[at]=first;
  const context=tokenImportContext(t,at);
  if (context) return {context};
  const keyword=importKeyword(t,at);
  if (keyword===undefined) return;
  const argument=enclosingInvocation(t,keyword,true);
  if (argument) return {argument:{call:argument.call,index:argument.index+at-keyword}};
}

export function importContext(source:string,offset:number,flags:ReadonlySet<string>) {
  return importPosition(source,offset,flags)?.context;
}

export function importKeyword(t:string[],at:number) {
  let keyword=at-1;
  while (keyword>=0 && ![";","use","extern"].includes(t[keyword])) {
    if (["=","!","=>"].includes(t[keyword])) return;
    keyword--;
  }
  if (keyword<0 || t[keyword]===";" || t[keyword]==="use" && t[keyword+1]==="<" ||
      t[keyword]==="extern" && t[keyword+1]!=="crate") return;
  return keyword;
}

export function tokenImportContext(t:string[],at:number,prefix=false) {
  const keyword=importKeyword(t,at);
  if (keyword===undefined) return;
  const context=tokenPathContext(t,keyword);
  if (!context) return;
  const start=importStart(t,keyword);
  let selected:Use|undefined;
  readDirective(t,start,{uses:[],modules:[]},(use,leaf,alias)=>{
    if (!prefix && (at===leaf || at===alias)) selected=use;
  },prefix ? (path,segment)=>{
    // A prefix is a type-namespace lookup, not a reexport of that module.
    if (at===segment) selected={path,local:"",vis:"",glob:false,selfImport:true};
  } : undefined);
  if (selected) return {...context,directive:selected,importPrefix:prefix};
}

function importStart(t:string[],keyword:number) {
  let start=keyword;
  if (t[keyword-1]==="pub") start--;
  else if (t[keyword-1]===")") {
    const visibilityStart=t.lastIndexOf("pub",keyword-1);
    if (visibilityStart>=0 && visibility(t,visibilityStart).end===keyword) start=visibilityStart;
  }
  return start;
}

// Configure once for the entire file. A marker just after each keyword
// survives the same cfg selection as the directive, even in cfg_select!.
// Remove markers before parsing and map the unchanged use tree back to source.
export function fileImportContexts(raw:string[],offsets:number[],flags:ReadonlySet<string>) {
  const marked:string[]=[];
  const marker="\0directive";
  for (let i=0;i<raw.length;i++) {
    marked.push(raw[i]);
    if (raw[i]==="use" && raw[i+1]!=="<" && raw[i-1]!=="$" && raw[i-1]!=="::")
      marked.push(marker+i);
    if (raw[i]==="crate" && raw[i-1]==="extern") marked.push(marker+(i-1));
  }
  const t:string[]=[],sites=new Map<number,number>();
  for (const token of configure(marked,flags,true,true)) {
    if (!token.startsWith(marker)) { t.push(token); continue; }
    const original=Number(token.slice(marker.length));
    sites.set(t.length-(raw[original]==="extern" ? 2 : 1),original);
  }
  type Selection=NonNullable<ReturnType<typeof importPosition>>;
  const rows:{keywordOffset:number;offset:number;aliasOffset?:number;directive:Use;selection:Selection}[]=[];
  const skipped=new Set<number>();
  for (const [keyword,original] of sites) {
    const context=tokenPathContext(t,keyword);
    const argument=context ? undefined : enclosingInvocation(t,keyword,true);
    const keywordOffset=offsets[original];
    if (!context && !argument) { skipped.add(keywordOffset); continue; }
    const start=importStart(t,keyword);
    try {
      readDirective(t,start,{uses:[],modules:[]},(directive,leaf,alias)=>{
        const selection:Selection=context ? {context:{...context,directive,importPrefix:false}} :
          {argument:{call:argument!.call,index:argument!.index+leaf-keyword}};
        rows.push({keywordOffset,offset:offsets[original+leaf-keyword],
          aliasOffset:alias===undefined ? undefined : offsets[original+alias-keyword],directive,selection});
      });
    } catch (error) {
      if(context || !(error instanceof SyntaxError)) throw error;
      skipped.add(keywordOffset);
    }
  }
  return {rows,skipped};
}

// Find the innermost invocation containing the selected identifier. Raw
// macro input is opaque until the matching transcriber re-emits it.
export function enclosingInvocation(t:string[],at:number,outermost=false) {
  if(!pathIdentifier(t[at])) return;
  let open=-1;
  for(let i=0;i<at;i++) {
    if(!["(","[","{"].includes(t[i])) continue;
    const end=groupEnd(t,i);
    if(end<=at) { i=end-1; continue; }
    if(t[i-3]==="macro_rules" || t[i-2]==="macro") return;
    if(t[i-1]==="!" && pathIdentifier(t[i-2]) && (!outermost || open<0)) open=i;
  }
  if(open<0) return;
  let head=open-2;
  while(t[head-1]==="::" && !leadingSeparator(t,head-1) && pathIdentifier(t[head-2])) head-=2;
  const call=tokenPathContext(t,head,true);
  if(call?.invocation) return {call,index:at-open-1};
}

export function positionedPath(source:string,offset:number,flags:ReadonlySet<string>) {
  const position=pathPosition(source,offset,flags,true);
  if(!position) return;
  const {t,at}=position;
  const context=lookupPosition(position,false);
  const prefix=!context && t[at+1]==="::" && importKeyword(t,at)!==undefined;
  return {context,prefix,argument:()=>enclosingInvocation(t,at,prefix)};
}

export function pathContext(source:string,offset:number,flags:ReadonlySet<string>,includeInvocation=false):ReturnType<typeof lookupPosition> {
  const position=pathPosition(source,offset,flags,includeInvocation);
  if(position) return lookupPosition(position,includeInvocation);
}

function pathPosition(source:string,offset:number,flags:ReadonlySet<string>,includeInvocation:boolean) {
  const offsets:number[]=[],raw=rustTokens(source,false,offsets);
  let index=offsets.indexOf(offset);
  const separator=raw[index]==="::";
  if (separator) index++;
  if (index<0 || raw[index]!=="<" && !identifierToken(raw[index])) return;
  // Keep the source position through cfg filtering, even when two arms
  // contain identical expressions. This marker cannot be a Rust token.
  const first=raw[index],marker=pathMarker;
  raw[index]=marker;
  const t=configure(raw,flags,true,includeInvocation);
  const at=t.indexOf(marker);
  if (at<0) return;
  t[at]=first;
  return {t,at,separator};
}

function lookupPosition({t,at,separator}:NonNullable<ReturnType<typeof pathPosition>>,includeInvocation:boolean) {
  if (t[at+1]==="::" && (!separator || leadingSeparator(t,at-1) || t[at-2]==="use")) {
    const prefix=tokenImportContext(t,at,true);
    if (prefix) return {...prefix,path:prefix.directive.path,importPrefix:true as const};
  }
  return tokenPathContext(t,at,includeInvocation);
}

// Attribute arguments are tokens, not necessarily expressions. Expose their
// lexical context separately, without asserting that a proc macro emits them.
export function attributeInputContext(source:string,offset:number,flags:ReadonlySet<string>) {
  const offsets:number[]=[],raw=rustTokens(source,false,offsets);
  const index=offsets.indexOf(offset);
  if (index<0 || !pathIdentifier(raw[index]) || raw[index+1]!=="::" || raw[index-1]==="::") return;
  const first=raw[index];
  raw[index]=pathMarker;
  const t=configure(raw,flags,true);
  const at=t.indexOf(pathMarker);
  if (at<0) return;
  t[at]=first;
  for (let hash=0;hash<at;hash++) {
    if (t[hash]!=="#" || t[hash+1]!=="[") continue;
    const end=groupEnd(t,hash+1);
    if (end<=at) { hash=end-1; continue; }
    const start=hash+2+Number(t[hash+2]==="::");
    let open=start+1;
    while (t[open]==="::") open+=2;
    if (open>=at || t[open]!=="(" || groupEnd(t,open)!==end-1) return;
    const macro=tokenPathContext(t,start);
    if (macro?.attribute!=="attribute") return;
    const fn=end+headerStart(t.slice(end));
    if (t[fn]!=="fn" || !pathIdentifier(t[fn+1])) return;
    let body=fn+2;
    while (body<t.length && !["{",";","}"].includes(t[body]))
      body=["(","["].includes(t[body]) ? groupEnd(t,body) : body+1;
    if (t[body]!=="{") return;
    const path=[identifierName(first)];
    let next=at+1;
    while (t[next]==="::" && pathIdentifier(t[next+1])) {
      path.push(identifierName(t[next+1]));
      next+=2;
    }
    if (path.length<2 || path.length>3 || t[next]!=="(") return;
    // A nested function cannot capture its enclosing function's parameters.
    const owner=macro.fn ? undefined : macro.owner;
    const context={...macro,path,attribute:undefined,owner,fn:t.slice(fn,body),
      ownerFrames:macro.frames,receiverArgs:undefined,mapped:undefined,valueCall:true};
    const ordinary=!t.slice(end,fn).some(x=>x==="async" || x==="const") &&
      !t.slice(body,groupEnd(t,body)).includes("async");
    return {macro,context,ordinary,tail:t.slice(body,groupEnd(t,body)-1),field:attributeField(t,open,at,next)};
  }
}

// Only a direct, concrete associated type in the current impl supplies
// a receiver. Skip nested function bodies, defaults and generic aliases.
function implProjection(t:string[],open:number,end:number,name:string) {
  for (let i=open+1;i<end-1;) {
    if (t[i]==="#" && t[i+1]==="[") { i=groupEnd(t,i+1); continue; }
    const next=itemEnd(t,i);
    if (next<=i || next>=end) return;
    if (t[i]==="type" && t[i+1]===name && t[i+2]==="=" && t[next-1]===";") {
      const target=t.slice(i+3,next-1);
      if (target[0]!=="Self" && /^\w+( :: \w+)*$/.test(target.join(" ")))
        return target.filter(id=>id!=="::");
    }
    i=next;
  }
}

// Only an earlier macro_rules in an enclosing token tree can shadow an
// imported macro. Skip completed sibling groups, including unused arms.
function textualBinding(t:string[],at:number,modules:number[],name=identifierName(t[at])) {
  let depth=0,found:{depth:number;open:number}|undefined;
  const preceding:{depth:number;name:string}[]=[];
  for (let i=0;i<at;i++) {
    if (t[i]==="macro_rules" && t[i+1]==="!" && identifierName(t[i+2])===name) {
      found={depth,open:i+3};
      preceding.length=0;
    }
    if(t[i]==="mod" && identifierToken(t[i+1]) &&
        (t[i+2]===";" || t[i+2]==="{" && groupEnd(t,i+2)<=at))
      preceding.push({depth,name:identifierName(t[i+1])});
    if (!["(","[","{"].includes(t[i])) continue;
    const end=groupEnd(t,i);
    if (end<=at) i=end-1;
    else if (modules[depth]===i) depth++;
  }
  return {found,preceding};
}

// Literal $crate::...::name! paths retain their defining crate even when
// an exported macro is called through an alias in another crate.
export function definingMacroCall(t:string[],at:number) {
  if (t[at]!=="$" || t[at+1]!=="crate" || t[at+2]!=="::") return false;
  let i=at+2;
  while (t[i]==="::" && pathIdentifier(t[i+1])) i+=2;
  return t[i]==="!" && ["(","[","{"].includes(t[i+1]);
}

// A colon in a record literal introduces an expression. Only use the
// type namespace for recognized declarations and signature annotations.
function annotatedType(t:string[],at:number,headers:NonNullable<ReturnType<typeof enclosingHeaders>>) {
  const declaration=(level:number)=>{
    const header=headers.at(level);
    return header && header.tokens[headerStart(header.tokens)];
  };
  // The variant immediately follows the enum's opening brace, another
  // variant, or an attribute. A call in a discriminant is an expression.
  function variant(open:number,level:number) {
    return declaration(level)==="enum" && ["{",",","]"].includes(t[open-2]);
  }
  let i=at-1;
  while (i>=0) {
    if (t[i]==="mut" || t[i]==="const" && t[i-1]==="*") i--;
    if (t[i-1]==="'") i-=2;
    if (["&","&&","*"].includes(t[i])) { i--; continue; }
    // Skip completed sibling types to find the enclosing tuple, function
    // parameter list or generic arguments. Do not cross an array length.
    if (t[i]===",") {
      const closers:Record<string,string>={")":"(","]":"[",">":"<","}":"{"};
      const stack:string[]=[];
      while (--i>=0) {
        const token=t[i];
        if (Object.hasOwn(closers,token)) stack.push(closers[token]);
        else if (["(","[","<","{"].includes(token)) {
          if (!stack.length) break;
          if (stack.pop()!==token) return false;
        } else if (!stack.length && [";",":","="].includes(token)) return false;
      }
      if (t[i]!=="<" && t[i]!=="(") return false;
    }
    if (t[i]==="[") { i--; continue; }
    if (t[i]==="(") {
      if (t[i-1]==="fn" || t[i-2]==="struct" || variant(i,-1)) return true;
      i--;
      continue;
    }
    // In expression paths, ::<...> introduces generic arguments. Braced
    // const expressions and array lengths stop the scan before this point.
    if (t[i]==="<" && t[i-1]==="::")
      return ["<",","].includes(t[at-1]) && [">",","].includes(t[at+1]) ? "argument" : true;
    if (t[i]!=="<" || !pathIdentifier(t[i-1])) break;
    i-=2;
    while (t[i]==="::") i-=2;
  }
  if (t[i]==="->") return true;
  if (t[i]==="as") return importKeyword(t,i)===undefined;
  if (t[i]==="=") return t[i-2]==="type";
  if (t[i]!==":") return false;
  const header=headers.at(-1);
  if (header && (header.open===-1 || ["struct","union"].includes(declaration(-1)!) || variant(header.open,-2))) return true;
  if (t[i-2]==="mut") i--;
  return ["let","const","static"].includes(t[i-2]);
}

// Only identifiers in binding positions can hide imported values. Skip
// constructors, qualified paths and labels in destructuring patterns.
function bindsName(t:string[],start:number,end:number,name:string,at?:number) {
  for (let i=start;i<end;i++) {
    if (identifierName(t[i])!==name || at!==undefined && i!==at) continue;
    if (t[i-1]==="::" || ["::","(","{",":","!"].includes(t[i+1]) && i+1<end) continue;
    return true;
  }
  return false;
}

function patternEnd(t:string[],start:number,end:number,stops:string[]) {
  let i=start;
  while (i<end && !stops.includes(t[i]))
    i=["(","[","{"].includes(t[i]) ? groupEnd(t,i) : i+1;
  return i;
}

// A let chain exposes each pattern to subsequent && operands. For a
// loop, only the body sees the pattern, never the iterator expression.
function controlShadow(t:string[],start:number,end:number,name:string,body:boolean) {
  if (t[start]==="for") {
    const split=patternEnd(t,start+1,t.length,["in",";","="]);
    return t[split]==="in" && (body || end<split) && bindsName(t,start+1,split,name,body ? undefined : end);
  }
  let matched=false,active=false;
  for (let i=start+1;i<end;i++) {
    if (["{",";","=>","}"].includes(t[i])) return false;
    if (["(","["].includes(t[i])) { i=groupEnd(t,i)-1; continue; }
    if (t[i]==="&&" && matched) active=true;
    if (t[i]!=="let" || i!==start+1 && t[i-1]!=="&&") continue;
    const split=patternEnd(t,i+1,t.length,["=",";"]);
    if (t[split]!=="=") return false;
    if (!body && end<split) return bindsName(t,i+1,split,name,end);
    if (bindsName(t,i+1,split,name)) matched=true;
    i=split;
  }
  return body ? matched : active;
}

// Expressions with blocks can omit the comma before the next arm.
function armEnd(t:string[],body:number,end:number) {
  let after:number|undefined;
  if (t[body]==="if") after=conditionalEnd(t,body);
  else if (t[body]==="{") after=groupEnd(t,body);
  else if (["match","loop","unsafe","async","const","while","for"].includes(t[body])) {
    const brace=patternEnd(t,body+1,end,["{"]);
    if (brace<end) after=groupEnd(t,brace);
  }
  if (after && ![".","?","[","as"].includes(t[after])) return after;
  return expressionEnd(t,body,",");
}

// The scrutinee and sibling arms are outside the pattern's scope.
function matchShadow(t:string[],open:number,end:number,at:number,name:string) {
  for (let start=open+1;start<=at;) {
    while (t[start]==="#" && t[start+1]==="[") start=groupEnd(t,start+1);
    const pattern=patternEnd(t,start,end-1,["if","=>"]);
    const arrow=t[pattern]==="if" ? patternEnd(t,pattern+1,end-1,["=>"]) : pattern;
    if (t[arrow]!=="=>") return false;
    const body=arrow+1;
    const next=armEnd(t,body,end-1);
    if (next<=body) return false;
    if (at<next) {
      if (bindsName(t,start,pattern,name,at<pattern ? at : undefined)) return true;
      return at>pattern && pattern<arrow && controlShadow(t,pattern,Math.min(at,arrow),name,at>arrow);
    }
    start=next+Number(t[next]===",");
  }
  return false;
}

function letShadow(t:string[],open:number,at:number,name:string) {
  for (let i=open+1;i<at;i++) {
    if (["(","[","{"].includes(t[i])) { i=groupEnd(t,i)-1; continue; }
    if (["if","while","for"].includes(t[i]) && controlShadow(t,i,at,name,false)) return true;
    if (t[i]!=="let" || !["{","}",";","]"].includes(t[i-1])) continue;
    const end=itemEnd(t,i);
    const split=patternEnd(t,i+1,end,["=",":",";"]);
    // The binding starts after the entire statement, including let-else.
    if (bindsName(t,i+1,split,name,end<=at ? undefined : at)) return true;
    // An initializer may contain its own if-let chain before this let
    // takes effect. Keep scanning the initializer in that case.
    i=end<=at ? end-1 : split;
  }
  return false;
}

function parameterBinds(header:string[],open:number,end:number,name:string,at?:number) {
  let start=open+1,pattern=true;
  for (let i=start;i<=end;i++) {
    if (i===end || header[i]==="," || header[i]===":") {
      if (pattern && bindsName(header,start,i,name,at)) return true;
      pattern=header[i]===",";
      start=i+1;
      continue;
    }
    if (["(","[","{"].includes(header[i])) { i=groupEnd(header,i)-1; continue; }
    if (header[i]==="<") { i=(turbofish(header,i)?.next ?? i+1)-1; continue; }
  }
  return false;
}

function parameterShadow(header:string[],name:string) {
  let open=2;
  if (header[open]==="<") open=turbofish(header,open)?.next ?? open;
  return header[open]==="(" && parameterBinds(header,open,groupEnd(header,open)-1,name);
}

// Descend only into argument lists containing the query. Nested braces
// have their own use frames and are inspected by tokenPathContext.
function closureShadow(t:string[],open:number,at:number,name:string):boolean {
  for (let i=open+1;i<at;i++) {
    if (["(","[","{"].includes(t[i])) {
      const end=groupEnd(t,i);
      if (end>at) return t[i]!=="{" && closureShadow(t,i,at,name);
      i=end-1;
      continue;
    }
    if (t[i]!=="|" || !["(","[","{","=",",",";",":","=>","move","async","return","|","&","mut"].includes(t[i-1])) continue;
    const close=patternEnd(t,i+1,t.length,["|",";","=>",")","]","}"]);
    if (t[close]!=="|") continue;
    if (parameterBinds(t,i,close,name,at<close ? at : undefined)) {
      if (at<close) return true;
      let body=close+1;
      // A nested closure's parameter commas are not argument separators.
      while (t[body]==="|" || t[body]==="move" && t[body+1]==="|") {
        if (t[body]==="move") body++;
        const next=patternEnd(t,body+1,t.length,["|",";","=>",")","]","}"]);
        if (t[next]!=="|") break;
        body=next+1;
      }
      if (t[body]==="->") {
        while (body<t.length && t[body]!=="{") body++;
      }
      if (body<=at && at<(t[body]==="{" ? groupEnd(t,body) : expressionEnd(t,body,","))) return true;
    }
    i=close;
  }
  return false;
}

// A named field to the left of a colon is not a path. Shorthand fields
// still read a value, and an associated bound belongs to its trait.
function fieldLabel(t:string[],at:number,open:number) {
  if (open<0 || t[at+1]!==":") return false;
  let field=open+1;
  for (let i=field;i<at;i++) {
    if (["(","[","{"].includes(t[i])) {
      i=groupEnd(t,i)-1;
      if (i>=at) return false;
    } else if (t[i]==="," || t[i]===";") field=i+1;
    else if (t[i]==="where") return false;
  }
  while (t[field]==="#" && t[field+1]==="[") field=groupEnd(t,field+1);
  return visibility(t,field).end===at;
}

// Distinguish a leading :: from an interior separator. In particular
// impl<T> ::dep::Trait is absolute, but <T as Trait>::item is not.
export function leadingSeparator(t:string[],sep:number) {
  const before=t[sep-1];
  if (sep===0 || ["as","for","impl","dyn","if","while","match","return","in","else","mut","const","let","yield","break"].includes(before)) return true;
  if (before===">") {
    let depth=1;
    for (let i=sep-2;i>=0;i--) {
      if (t[i]===">") depth++;
      if (t[i]==="<" && --depth===0) return t[i-1]==="impl" || t[i-1]==="for";
      if ([";","{"].includes(t[i])) break;
    }
    return false;
  }
  return ![".",")","]","::","$"].includes(before) &&
    !identifierToken(before) && !before.startsWith("$crate:");
}

// Only the head and derive list have macro paths defined by Rust.
// The rest of an attribute's token tree belongs to its implementation.
function attributePosition(t:string[],start:number,end:number) {
  if (t[start-1]==="[" && t[start-2]==="#" && ["(","=","]"].includes(t[end]))
    return {kind:"attribute" as const,hash:start-2};
  if (![",",")"].includes(t[end]) || ![",","("].includes(t[start-1])) return;
  let i=start-1;
  while (t[i]===",") {
    if (!pathIdentifier(t[--i])) return;
    while (t[i-1]==="::" && pathIdentifier(t[i-2])) i-=2;
    if (t[i-1]==="::") i--;
    i--;
  }
  if (t[i]==="(" && ["derive","derive_const"].includes(t[i-1]) && t[i-2]==="[" && t[i-3]==="#")
    return {kind:"derive" as const,hash:i-3};
}

export function tokenPathContext(t:string[],at:number,includeInvocation=false) {
  const first=identifierName(t[at]);
  if (t[at-1]==="." || t[at-1]==="'") return;
  const qualified=qualifiedMember(t,at);
  const absolute=t[at-1]==="::";
  if (absolute && (qualified || !leadingSeparator(t,at-1))) return;
  if (!qualified && !first?.startsWith("$crate:") && !pathIdentifier(first)) return;
  const binding=associatedBinding(t,at);
  const path=qualified?.trait ?? binding?.trait ?? [first];
  let receiverArgs:string[][]|undefined;
  let afterPath=at+1;
  while (t[at]!=="use" && !qualified && t[afterPath]==="::") {
    const args=turbofish(t,afterPath+1);
    if (args) {
      afterPath=args.next;
      if (t[afterPath]!=="::") break;
    }
    receiverArgs=args?.parts;
    const segment=t[afterPath+1];
    if (!pathIdentifier(segment)) return;
    path.push(identifierName(segment));
    afterPath+=2;
  }
  if (absolute) path.unshift("");
  const macroCall=!qualified && !binding && !receiverArgs && t[afterPath]==="!" && ["(","[","{"].includes(t[afterPath+1]);
  const attribute=!qualified && !binding ? attributePosition(t,absolute ? at-1 : at,afterPath) : undefined;
  const headers=enclosingHeaders(t,attribute ? attribute.hash : at);
  if (!headers) return;
  if (!binding && fieldLabel(t,at,headers.at(-1)?.open ?? -1)) return;
  const annotation=annotatedType(t,absolute ? at-1 : at,headers);
  const typePosition=!!annotation;
  const constArgument=annotation==="argument" && path.length===1;
  let constantFrame:Use[]|undefined;
  const valueCall=!qualified && !binding && !typePosition && t[afterPath]==="(";
  const value=path.length===1 && !macroCall && !qualified && !binding && !typePosition;
  let shadowDepth:number|undefined;
  const moduleBraces:number[]=[],modules:string[]=[],frames:Use[][]=[],types:LocalType[]=[],calls:LocalCall[]=[];
  let blockModules:Map<number,string[]>|undefined;
  let projection:string[]|undefined;
  let owner:string[]|undefined,fn:string[]|undefined,ownerFrames:Use[][]=[];
  for (const {tokens:header,open,end} of headers) {
    const i=headerStart(header);
    switch (header[i]) {
      case "macro": case "use": return;
      case "mod":
        shadowDepth=undefined;
        // Local modules have their own bodies, even when the surrounding
        // module already declares a child with the same name.
        if (fn) (blockModules??=new Map()).set(modules.length,t.slice(open+1,end-1));
        moduleBraces.push(open);
        modules.push(identifierName(header[i+1]));
        frames.length=types.length=calls.length=0;
        constantFrame=undefined;
        owner=fn=undefined;
        break;
      case "trait": case "impl": case "struct": case "enum": case "union":
        owner=header.slice(i);
        projection=open>=0 && header[i]==="impl" && first==="Self" && path.length===3 && owner.includes("for")
          ? implProjection(t,open,end,path[1]) : undefined;
        ownerFrames=frames.slice();
        fn=undefined;
        break;
      case "fn":
        if (fn) owner=undefined;
        // Imports in the enclosing block can supply a nested function's
        // trait bounds. Imports in its body cannot change those bounds.
        if (!owner) ownerFrames=frames.slice();
        fn=header.slice(i);
        shadowDepth=value && parameterShadow(fn,first) ? frames.length : undefined;
        break;
    }
    if (fn && open>=0) {
      if (value && header[i]!=="fn") {
        const control=patternEnd(header,i,header.length,["if","while","for"]);
        if (control<header.length && controlShadow(header,control,header.length,first,true))
          shadowDepth=frames.length;
      }
      const count=types.length,previous=calls.length;
      const constants=constArgument ? new Set<string>() : undefined;
      const uses=blockUses(t,open,end,types,calls,constants);
      if (constants?.has(first)) constantFrame=uses;
      if (uses===constantFrame || uses.length || types.length>count || calls.length>previous) frames.unshift(uses);
      if (value && (letShadow(t,open,at,first) || closureShadow(t,open,at,first) ||
          header.includes("match") && patternEnd(header,i,header.length,["match"])<header.length &&
          matchShadow(t,open,end,at,first))) shadowDepth=frames.length;
    }
  }
  const definition=macroCall && path.length===1 ? textualBinding(t,at,moduleBraces) : undefined;
  const textual=definition?.found?.depth;
  // A generated producer accepts a callback name followed by a bare !.
  // Its textual binding can differ from the binding of the producer.
  const callback=includeInvocation && macroCall && pathIdentifier(t[afterPath+2]) &&
    t[afterPath+3]==="!" && groupEnd(t,afterPath+1)===afterPath+5
    ? textualBinding(t,afterPath+2,moduleBraces) : undefined;
  const invocation=includeInvocation && macroCall ? {
    textualAt:(name:string)=>{
      const {found,preceding}=textualBinding(t,at,moduleBraces,name);
      return {depth:found?.depth,preceding,body:found && t.slice(found.open+1,groupEnd(t,found.open)-1)};
    },
    callback:callback && {depth:callback.found?.depth,preceding:callback.preceding,
      body:callback.found && t.slice(callback.found.open+1,groupEnd(t,callback.found.open)-1)},
    args:t.slice(afterPath+2,groupEnd(t,afterPath+1)-1),
    body:definition?.found && t.slice(definition.found.open+1,groupEnd(t,definition.found.open)-1),
  } : undefined;
  const valueFrames=shadowDepth===undefined ? undefined : frames.length-shadowDepth;
  return {path,qualified,binding,macroCall,invocation,preceding:definition?.preceding,attribute:attribute && attribute.kind,typePosition,constArgument,constantFrame,valueCall,valueFrames,textual,modules,blockModules,owner,projection,ownerFrames,fn,frames,types,calls,receiverArgs,
    mapped:!receiverArgs && path.length>=2 ? mappedValues(t,at) : undefined};
}

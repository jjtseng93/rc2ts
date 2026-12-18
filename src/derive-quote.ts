import {visibility} from "./use";
import {turbofish} from "./associated-functions";
import {configuredMembers,enumBody,groupEnd} from "./rust";

// synstructure emits MacroResult::into_stream(handler(structure)).
// Read the actual expanded registration, including renamed macros.
export function deriveHandler(t:string[]) {
  for (let i=0;i<t.length;i++) {
    if (t[i]!=="into_stream" || t[i-1]!=="::" || t[i-2]!=="MacroResult" || t[i+1]!=="(") continue;
    let j=i+2;
    const path=[t[j++]];
    while (t[j]==="::") { j++; path.push(t[j++]); }
    if (t[j]==="(" && t[j+2]===")" && t[j+3]===")" && path.every(id=>/^\w+$/.test(id))) return path;
  }
}

// Visit plain type parameter paths in source order. A path with a prefix
// (I::Assoc, module::T) is not a bare parameter. Its generic arguments
// may still contain bare parameters. Skip opaque macros and const blocks.
type ParameterField={parameters:string[];attrs?:Set<string>};
function fieldParameters(t:string[],start:number,end:number,params:string[]) {
  const names=new Set<string>();
  const groups:string[]=[];
  for (let i=start;i<end;i++) {
    const v=t[i];
    if (v==="{" || (v==="(" || v==="[") && ["!","#"].includes(t[i-1])) {
      i=groupEnd(t,i)-1;
      continue;
    }
    if (v==="[" || v==="(") groups.push(v);
    if (v==="]" || v===")") groups.pop();
    if (v===";" && groups.at(-1)==="[") {
      while (i<end && t[i]!=="]") i=["[","(","{"].includes(t[i]) ? groupEnd(t,i) : i+1;
      groups.pop();
      continue;
    }
    if (params.includes(v) && !["::","'","."].includes(t[i-1]) && !["::","<","=",":","!"].includes(t[i+1]))
      names.add(v);
  }
  return [...names];
}

function countFields(t:string[],open:number,flags:ReadonlySet<string>,shape:{typeParams:string[];fields:number;references:number;attributes:Map<string,number>;parameterFields:ParameterField[]}) {
  const fields=configuredMembers(t,open+1,groupEnd(t,open)-1,flags,true);
  let depth=0,typeStart=0,attrs:Set<string>|undefined;
  const save=(end:number)=>{
    if (!shape.typeParams.length || typeStart>=end) return;
    const parameters=fieldParameters(fields,typeStart,end,shape.typeParams);
    if (parameters.length) shape.parameterFields.push({parameters,attrs});
  };
  for (let i=0;i<fields.length;i++) {
    if (!depth && (!i || fields[i-1]===",")) {
      if (i) save(i-1);
      attrs=undefined;
      shape.fields++;
      let j=i;
      if (fields[j]==="#") {
        const seen=attrs=new Set<string>();
        while (fields[j]==="#" && fields[j+1]==="[") {
          const end=groupEnd(fields,j+1);
          seen.add(fields[j+2]);
          if (fields[j+3]==="(") {
            for (let k=j+4;k<end-2;k++) {
              if (["(","[","{"].includes(fields[k])) { k=groupEnd(fields,k)-1; continue; }
              if ((k===j+4 || fields[k-1]===",") && [",",")"].includes(fields[k+1]))
                seen.add(fields[j+2]+"("+fields[k]+")");
            }
          }
          j=end;
        }
        for (const key of seen) shape.attributes.set(key,(shape.attributes.get(key) ?? 0)+1);
      }
      // In a tuple struct, pub (T, U) is a public tuple-typed field.
      if (fields[j]==="pub") j=fields[j+1]==="(" && ["crate","self","super","in"].includes(fields[j+2])
        ? visibility(fields,j).end : j+1;
      if (t[open]==="{" && fields[j+1]===":") j+=2;
      typeStart=j;
      if (fields[j]==="&") shape.references++;
    }
    if (["[","(","{"].includes(fields[i])) i=groupEnd(fields,i)-1;
    else if (fields[i]==="<") depth++;
    else if (fields[i]===">" && depth) depth--;
  }
  save(fields.length);
}

// A struct is a single variant in synstructure, including a tuple struct.
export function deriveShape(t:string[],start:number,flags:ReadonlySet<string>) {
  // syn::Generics::type_params retains defaulted types, but neither
  // lifetimes nor const parameters. Defaults need not be translatable.
  let i=start+2;
  const typeParams:string[]=[];
  if (t[i]==="<") {
    const args=turbofish(t,i);
    if (!args) return;
    for (const part of args.parts) {
      let j=0;
      while (part[j]==="#" && part[j+1]==="[") j=groupEnd(part,j+1);
      if (part[j]!=="'" && part[j]!=="const" && /^[\p{ID_Start}_]\p{ID_Continue}*$/u.test(part[j] ?? ""))
        typeParams.push(part[j]);
    }
    i=args.next;
  }
  const shape={typeParams,variants:0,fields:0,references:0,attributes:new Map<string,number>(),parameterFields:[] as ParameterField[]};
  if (t[start]==="struct") {
    if (t[i]!=="(") i=enumBody(t,start);
    shape.variants=1;
    if (i>=0) countFields(t,i,flags,shape);
    return shape;
  }
  const open=enumBody(t,start);
  if (open<0) return;
  for (let i=open+1;t[i]!=="}";) {
    if (t[i]==="#") { i=groupEnd(t,i+1); continue; }
    shape.variants++;
    i++;
    if (t[i]==="(" || t[i]==="{") countFields(t,i,flags,shape);
    while (i<t.length && t[i]!=="," && t[i]!=="}") i=["(","[","{"].includes(t[i]) ? groupEnd(t,i) : i+1;
    if (i>=t.length) return;
    if (t[i]===",") i++;
  }
  return shape;
}

// Recognize an absolute trait call whose interpolations affect only
// generic arguments. Do not resolve paths with substituted module names.
export function deriveQuote(t:string[],pos:number) {
  if (t[pos-1]!=="::" || t[pos-2]!=="{" || t[pos-3]!=="!" || t[pos-4]!=="quote") return;
  const path=["",t[pos]];
  let i=pos+1;
  while (t[i]==="::" && /^\w+$/.test(t[i+1])) { path.push(t[i+1]); i+=2; }
  if (path.length<3 || t[i]!=="::") return;
  const next=turbofish(t,i+1)?.next;
  if (!next || t[next]!=="::" || !/^\w+$/.test(t[next+1]) || t[next+2]!=="(" || t[next+3]!=="#") return;
  path.push(t[next+1]);
  const value=t[next+4];
  const functions=deriveFunctions(t);
  const body=functions.find(f=>f.open<pos && f.end>pos);
  if (!body) return;
  const mode=fieldIteration(t,body.open,body.param,pos,value);
  if (!mode) return;
  return {path,handlers:deriveHandlers(t,body.name,functions),mode};
}

export function deriveHandlers(t:string[],handler:string,functions=deriveFunctions(t)) {
  const handlers=new Set([handler]);
  // A derive handler can forward its structure to a shared body.
  for (const {name,param,open,end} of functions) {
    for (let k=open+1;k<end;k++) {
      if (t[k]===handler && t[k+1]==="(" && t[k+2]===param && [",",")"].includes(t[k+3]) && groupEnd(t,k+1)===end)
        handlers.add(name);
    }
  }
  return handlers;
}

// Track the binding of the variant and then the field through nested
// closures. Only consider groups enclosing the selected quote invocation.
function fieldIteration(t:string[],open:number,structure:string,pos:number,value:string) {
  let variants=false,binding="",branch:"single"|"multiple"|undefined;
  for (let i=open+1;i<pos;i++) {
    if (t[i]!=="{") continue;
    const end=groupEnd(t,i);
    if (end<=pos) { i=end-1; continue; }
    const suffix=(...words:string[])=>words.every((w,n)=>t[i-words.length+n]===w);
    if (suffix("match",structure,".","variants","(",")")) variants=true;
    if (variants && suffix("[",t[i-3],"]","=>")) {
      branch="single";
      binding=t[i-3];
    }
    if (variants && suffix("_","=>")) branch="multiple";
    const bar=t[i-2]==="->" ? i-3 : i-1;
    if (t[bar]!=="|" || t[bar-2]!=="|" || t[bar-3]!=="(") continue;
    const name=t[bar-1],method=t[bar-4];
    if (t[bar-5]!=="." || !name) continue;
    if (t[bar-6]===structure) {
      if (method==="each" && value===name) return "all";
      if (method==="each_variant" && branch==="multiple") binding=name;
    }
    if (binding && suffix(binding,".","bindings","(",")",".","iter","(",")",".","map","(","|",name,"|")) {
      const bind=["let",value,"=","&",name,".","binding",";"];
      if (bind.every((w,n)=>t[i+1+n]===w)) return branch;
    }
  }
}

// Ignore interpolated path segments. Generic arguments and their own
// absolute paths are independent queries.
export function literalQuotePath(t:string[],pos:number) {
  if (t[pos-1]!=="::") return;
  const path=[""];
  for (let i=pos;;i+=2) {
    if (!/^\p{ID_Start}\p{ID_Continue}*$/u.test(t[i] ?? "")) return;
    path.push(t[i]);
    if (t[i+1]!=="::") return path;
  }
}

// A method in the final bound_impl/gen_impl quote is emitted once per
// derived type, including unit structs. Do not count helper or field quotes.
export function deriveImplQuote(t:string[],pos:number) {
  for (let i=0;i<pos;i++) {
    if (t[i]!=="fn" || t[i+2]!=="(") continue;
    const arg=t[i+3]==="mut" ? i+4 : i+3;
    if (t.slice(arg+1,arg+5).join(" ")!==": synstructure :: Structure") continue;
    const body=t.indexOf("{",groupEnd(t,i+2));
    if (body<0 || body>=pos) continue;
    const end=groupEnd(t,body)-1;
    if (end<=pos) { i=end; continue; }
    for (let j=body+1;j<pos;j++) {
      if (t[j]===t[arg] && t[j+1]==="." && ["bound_impl","unsafe_bound_impl","gen_impl"].includes(t[j+2]) &&
          t[j+3]==="(" && groupEnd(t,j+3)===end) {
        const start=j+4;
        let q=start;
        if (t[j+2]!=="gen_impl") {
          if (t[start]!=="quote" || t[start+1]!=="!" || !["(","{","["].includes(t[start+2])) return;
          const separator=groupEnd(t,start+2);
          if (t[separator]!==",") return;
          if (start+2<pos && pos<separator) {
            // The trait argument is emitted once, like the impl body.
            if (t.slice(start+3,pos).includes("#")) return;
            return t[i+1];
          }
          q=separator+1;
        }
        if (t[q]!=="quote" || t[q+1]!=="!" || t[q+2]!=="{" || q+2>=pos || groupEnd(t,q+2)<=pos) return;
        for (let k=q+3;k<pos;k++) {
          if (t[k]==="#" && t[k+1]==="(" && groupEnd(t,k+1)>pos) return;
          if (t[k]==="!" && ["(","{","["].includes(t[k+1]) && groupEnd(t,k+1)>pos) return;
        }
        return t[i+1];
      }
      if (["(","{","["].includes(t[j])) j=groupEnd(t,j)-1;
    }
    return;
  }
}

function deriveFunctions(t:string[]) {
  const functions:{name:string;param:string;start:number;open:number;end:number}[]=[];
  for (let j=0;j<t.length;j++) {
    if (t[j]!=="fn" || t[j+2]!=="(") continue;
    const param=t[j+3]==="mut" ? t[j+4] : t[j+3];
    const open=t.indexOf("{",groupEnd(t,j+2));
    if (open<0) continue;
    const end=groupEnd(t,open)-1;
    functions.push({name:t[j+1],param,start:j,open,end});
    j=end;
  }
  return functions;
}

// A generic bound belongs to the handler adding it, even if several
// handlers forward their Structure to the same implementation builder.
export function deriveGenericQuote(t:string[],pos:number) {
  if (t[pos-1]!=="::" || ![":","+"].includes(t[pos-2])) return;
  const functions=deriveFunctions(t);
  const fn=functions.find(f=>f.open<pos && pos<f.end);
  if (!fn) return;
  const arg=fn.start+(t[fn.start+3]==="mut" ? 4 : 3);
  if (t.slice(arg+1,arg+5).join(" ")!==": synstructure :: Structure") return;
  for (let i=fn.open+1;i<pos;i++) {
    if (["(","{","["].includes(t[i])) { i=groupEnd(t,i)-1; continue; }
    if (t[i]!==fn.param || t[i+1]!=="." || !["add_impl_generic","add_where_predicate"].includes(t[i+2]) ||
        t.slice(i+3,i+6).join(" ")!=="( parse_quote !" ||
        !["(","{","["].includes(t[i+6]) || i+6>=pos) continue;
    const end=groupEnd(t,i+6);
    if (pos>=end || t[end]!==")" || t[end+1]!==";") continue;
    // Require an actual return of the augmented structure's implementation.
    for (let j=end+2;j<fn.end;j++) {
      if (["(","{","["].includes(t[j])) { j=groupEnd(t,j)-1; continue; }
      const direct=t[j]===fn.param && t[j+1]==="." && ["bound_impl","unsafe_bound_impl","gen_impl"].includes(t[j+2]);
      const open=direct ? j+3 : j+1;
      if (t[open]!=="(" || groupEnd(t,open)!==fn.end) continue;
      if (direct) return fn.name;
      if (t[open+1]!==fn.param || ![",",")"].includes(t[open+2])) continue;
      const helper=functions.find(f=>f.name===t[j]);
      if (!helper) continue;
      for (let k=helper.open+1;k<helper.end;k++) {
        if (t[k]===helper.param && t[k+1]==="." && ["bound_impl","unsafe_bound_impl","gen_impl"].includes(t[k+2]) &&
            t[k+3]==="(" && groupEnd(t,k+3)===helper.end) return fn.name;
      }
    }
  }
}

// Match token sequences, binding identifier slots consistently across
// statements. A failed match must not leak partial bindings into the next.
function findTokens(t:string[],start:number,end:number,pattern:string,known:Record<string,string>={}) {
  const words=pattern.split(" ");
  next: for (let i=start;i+words.length<=end;i++) {
    if (!words[0].startsWith("@") && words[0]!==t[i]) continue;
    const ids={...known};
    for (let j=0;j<words.length;j++) {
      const word=words[j],value=t[i+j];
      if (!word.startsWith("@")) {
        if (value!==word) continue next;
      } else {
        const key=word.slice(1);
        if (!/^\w+$/.test(value) || (ids[key] && ids[key]!==value)) continue next;
        ids[key]=value;
      }
    }
    return {ids,start:i,next:i+words.length};
  }
}

type LiteralQuote={
  path:string[];
  handlers:Set<string>;
  mode:string;
  literal?:boolean;
  reference?:boolean;
  exclude?:string;
  excludedParameter?:string;
  parameters?:(fields:ParameterField[])=>string[];
  accepts?:(variants:number)=>boolean;
};

export function absoluteDeriveQuote(t:string[],pos:number):LiteralQuote|undefined {
  const path=literalQuotePath(t,pos);
  if (!path) return deriveQuote(t,pos) ?? defaultFieldBound(t,pos);
  if (t[pos-2]==="as" && t[pos-5]==="<") {
    const projected=deriveParameterQuote(t,pos-5);
    if (projected) return {path,mode:"parameters",handlers:projected.handlers,excludedParameter:projected.excluded,literal:true};
  }
  const handler=deriveImplQuote(t,pos);
  if (handler) return {path,handlers:deriveHandlers(t,handler),mode:"impl",literal:true};
  const generic=deriveGenericQuote(t,pos);
  if (generic) return {path,handlers:new Set([generic]),mode:"impl",literal:true};
  return collectedFieldBound(t,pos,path) ?? deriveVariantQuote(t,pos) ?? deriveFieldQuote(t,pos) ?? filteredFieldQuote(t,pos,path) ?? deriveQuote(t,pos);
}

// Identify the two collection scopes from the code generating predicates.
// An IndexSet lives across the whole derive, a push inside construct is
// repeated for each field even if another field used the same parameter.
function collectedFieldBound(t:string[],pos:number,path:string[]):LiteralQuote|undefined {
  if (t[pos-7]!=="parse_quote" || t[pos-4]!=="#" || t[pos-2]!==":") return;
  const functions=deriveFunctions(t);
  const fn=functions.find(f=>f.open<pos && pos<f.end);
  if (!fn) return;
  const params=findTokens(t,fn.open,pos,
    "let @params = @s . ast ( ) . generics . type_params ( ) . map ( | @p | @p . ident . clone ( ) )",{s:fn.param});
  if (!params) return;
  const loop=findTokens(t,params.next,pos,"for @param in @bounds { @s . add_where_predicate ( parse_quote ! { # @param :",
    {...params.ids,param:t[pos-3]});
  const push=loop ? undefined : findTokens(t,params.next,pos,"for @param in @out . @bounds { @list . push ( parse_quote ! { # @param :",
    {...params.ids,param:t[pos-3]});
  if ((loop ?? push)?.next!==pos-1) return;
  let helperName:string,skip:string;
  if (loop) {
    const init=findTokens(t,params.next,loop.start,"let mut @bounds = IndexSet :: new ( ) ;",loop.ids);
    const collect=init && findTokens(t,init.next,loop.start,
      "for @v in @helper ( @bind . ast ( ) . ty . clone ( ) , & @params ) { @bounds . insert ( @v ) ; }",init.ids);
    if (!collect) return;
    const test=ignoredAttribute(t,init.next,collect.start,collect.ids.bind);
    if (!test || t[test.end]!=="{" || t[groupEnd(t,test.end)]!=="else") return;
    skip=test.key;
    helperName=collect.ids.helper;
  } else if (push) {
    const field=findTokens(t,params.next,push.start,"let @ty = @field . ty . clone ( ) ;",push.ids);
    const call=field && findTokens(t,field.next,push.start,"let @out = @helper ( @ty . clone ( ) , & @params ) ;",field.ids);
    const test=call && ignoredAttribute(t,field.next,call.start,field.ids.field);
    if (!test || t[test.end+1]!=="return" ||
        !findTokens(t,pos,fn.end,"for @item in @list { @s . add_where_predicate ( @item ) ; }",push.ids)) return;
    skip=test.key;
    helperName=call.ids.helper;
  } else return;
  const helper=functions.find(f=>f.name===helperName);
  const visitor=helper && functions.find(f=>f.name===t[helper.open+1]);
  if (!visitor || !findTokens(t,helper.open,helper.end,". insert (")) return;
  const dispatch=findTokens(t,visitor.open,visitor.end,"if @first . ident ==");
  if (!dispatch || !findTokens(t,dispatch.next,visitor.end,". contains ( & @first . ident )",dispatch.ids)) return;
  const excluded=/^"(\w+)"$/.exec(t[dispatch.next])?.[1];
  const output=findTokens(t,pos,fn.end,"@s . @method ( quote ! (",{s:fn.param});
  if (!excluded || !output || deriveImplQuote(t,output.next)!==fn.name) return;
  return {path,mode:"parameters",handlers:deriveHandlers(t,fn.name,functions),literal:true,
    parameters(fields) {
      const all=fields.flatMap(f=>f.attrs?.has(skip) ? [] : f.parameters.filter(p=>p!==excluded));
      return loop ? [...new Set(all)] : all;
    }};
}

// A default field bound is added only when the attribute parser returns
// None. An explicit empty list suppresses it just as a nonempty list does.
function defaultFieldBound(t:string[],pos:number):LiteralQuote|undefined {
  if (t[pos-2]!==":" || t[pos-4]!=="#" || t[pos-7]!=="parse_quote") return;
  const path=["",t[pos]];
  let next=pos+1;
  while (t[next]==="::" && /^\w+$/.test(t[next+1])) { path.push(t[next+1]); next+=2; }
  if (t[next]!=="::" || t[next+1]!=="<") return;
  const functions=deriveFunctions(t);
  const fn=functions.find(f=>f.open<pos && pos<f.end);
  if (!fn) return;
  const branch=findTokens(t,fn.open,pos,
    "@s . each ( | @bind | { let @field = @bind . ast ( ) ; let @ty = @field . ty . clone ( ) ; match @helper ( @field ) {",
    {s:fn.param,ty:t[pos-3]});
  if (!branch) return;
  const fallback=findTokens(t,branch.next,pos,"Ok ( None ) => { @list . push ( parse_quote ! {");
  if (!fallback || fallback.next!==pos-4) return;
  const add=findTokens(t,groupEnd(t,branch.next-1),fn.end,
    "for @item in @list { @s . add_where_predicate ( @item ) ; }",{...fallback.ids,s:fn.param});
  const output=add && findTokens(t,add.next,fn.end,"@s . @method ( quote ! (",{s:fn.param});
  if (!output || deriveImplQuote(t,output.next)!==fn.name) return;
  const helper=functions.find(f=>f.name===branch.ids.helper);
  if (!helper) return;
  const attr=findTokens(t,helper.open,helper.end,
    "let mut @attrs = @field . attrs . iter ( ) . filter ( | @a | @a . path ( ) . is_ident (",{field:helper.param});
  if (!attr || !/^"\w+"$/.test(t[attr.next]) || !findTokens(t,attr.next,helper.end,
      "let Some ( @a ) = @attrs . next ( ) else { return Ok ( None ) ; }",{attrs:attr.ids.attrs})) return;
  return {path,mode:"fields",handlers:deriveHandlers(t,fn.name,functions),exclude:t[attr.next].slice(1,-1),literal:true};
}

// Read the two arguments to the attribute predicate from the macro body.
// The predicate's name and the names of the attributes are caller-defined.
function ignoredAttribute(t:string[],start:number,end:number,binding:string) {
  const test=findTokens(t,start,end,"@helper ( & @binding . ast ( ) . attrs ,",{binding}) ??
    findTokens(t,start,end,"@helper ( & @binding . attrs ,",{binding});
  if (!test) return;
  const [attr,comma,meta,close]=t.slice(test.next,test.next+4);
  if (comma!=="," || close!==")" || !/^"\w+"$/.test(attr) || !/^"\w+"$/.test(meta)) return;
  const helper=deriveFunctions(t).find(f=>f.name===test.ids.helper);
  if (!helper) return;
  const args=findTokens(t,helper.start,helper.open,", @name : & ' static str , @flag : & ' static str");
  if (!args || !findTokens(t,helper.open,helper.end,". path ( ) . is_ident ( @name )",args.ids) ||
      !findTokens(t,helper.open,helper.end,". path . is_ident ( @flag )",args.ids)) return;
  return {key:attr.slice(1,-1)+"("+meta.slice(1,-1)+")",start:test.start,end:test.next+4};
}

// Follow the token stream saved by each_variant/each into the final impl.
// Only the quoted branch of the field callback contributes paths.
function filteredFieldQuote(t:string[],pos:number,path:string[]):LiteralQuote|undefined {
  const functions=deriveFunctions(t);
  const fn=functions.find(f=>f.open<pos && pos<f.end);
  if (!fn) return;
  for (let i=fn.open+1;i<pos;i++) {
    if (t[i]!=="let" || t[i+3]!==fn.param || !["each","each_variant"].includes(t[i+5])) continue;
    const iter=findTokens(t,i,i+11,"let @body = @s . @method ( | @arg | {",{s:fn.param});
    if (!iter || iter.start!==i) continue;
    const end=groupEnd(t,iter.next-1);
    if (end<=pos) continue;
    const emitted=findTokens(t,end,fn.end,"# @body",iter.ids);
    if (!emitted || deriveImplQuote(t,emitted.start)!==fn.name) continue;
    let key:string|undefined,open=iter.next-1,binding=iter.ids.arg;
    if (iter.ids.method==="each_variant") {
      const construct=findTokens(t,iter.next,pos,
        "let @list = @arg . bindings ( ) ; @arg . construct ( | _ , @idx | { let @bind = & @list [ @idx ] ; if",iter.ids);
      if (!construct) continue;
      binding=construct.ids.bind;
      const skip=ignoredAttribute(t,construct.next,pos,binding);
      if (!skip || skip.start!==construct.next || t[skip.end]!=="{") continue;
      const otherwise=groupEnd(t,skip.end);
      if (t[otherwise]!=="else" || t[otherwise+1]!=="{") continue;
      key=skip.key;
      open=otherwise+1;
    } else {
      const filter=findTokens(t,fn.open,i,"@s . filter ( | @field |",iter.ids);
      if (!filter) continue;
      const after=groupEnd(t,filter.start+3);
      if (t[filter.next]==="!") {
        const skip=ignoredAttribute(t,filter.next+1,after,filter.ids.field);
        if (skip?.start===filter.next+1 && skip.end===after-1) key=skip.key;
      } else {
        const attr=findTokens(t,filter.next,after,". path ( ) . is_ident (");
        const flag=attr && findTokens(t,attr.next,after,". path . is_ident (");
        const result=flag && findTokens(t,flag.next,after,"@ignored = true ;");
        if (attr && flag && result && findTokens(t,result.next,after,"! @ignored }",result.ids) &&
            /^"\w+"$/.test(t[attr.next]) && /^"\w+"$/.test(t[flag.next]))
          key=t[attr.next].slice(1,-1)+"("+t[flag.next].slice(1,-1)+")";
      }
    }
    if (!key) continue;
    const quote=findTokens(t,open+1,pos,"quote ! {");
    if (!quote || groupEnd(t,quote.next-1)!==groupEnd(t,open)-1 ||
        !findTokens(t,quote.next,groupEnd(t,open),"# @binding",{binding})) continue;
    return {path,mode:"fields",handlers:deriveHandlers(t,fn.name,functions),exclude:key,literal:true};
  }
}

// A construct callback can select a different method for a syntactic
// reference field. Follow the selected method through quote_spanned!.
export function deriveFieldQuote(t:string[],pos:number) {
  const path=literalQuotePath(t,pos);
  if (!path || t[pos-2]!=="{" || t[pos-4]!=="quote") return;
  const functions=deriveFunctions(t);
  const helper=functions.find(f=>f.open<pos && pos<f.end);
  if (!helper) return;
  const select=findTokens(t,helper.open,pos,"let @method = if let syn :: Type :: Reference ( _ ) = @field . ty {",{field:helper.param});
  if (!select) return;
  const otherwise=groupEnd(t,select.next-1);
  if (t[otherwise]!=="else" || t[otherwise+1]!=="{") return;
  const reference=pos<otherwise;
  const branch=reference ? select.next-1 : otherwise+1;
  if (pos!==branch+5 || groupEnd(t,pos-2)!==groupEnd(t,branch)-1) return;
  const call=findTokens(t,groupEnd(t,otherwise+1),helper.end,"quote_spanned ! { @span => # @method (",select.ids);
  if (!call || groupEnd(t,call.start+2)!==helper.end) return;
  const handlers=new Set<string>();
  for (const fn of functions) {
    const match=findTokens(t,fn.open,fn.end,"let @body = match @s . variants ( ) {",{s:fn.param});
    if (!match) continue;
    const end=groupEnd(t,match.next-1);
    const construct=". construct ( | @arg , @index | @helper ( @arg ) )";
    const single=findTokens(t,match.next,end,"[ @variant ] => @variant "+construct,{helper:helper.name});
    const multiple=single && findTokens(t,single.next,end,"@v "+construct,{helper:helper.name});
    if (!multiple) continue;
    const emitted=findTokens(t,end,fn.end,"# @body",match.ids);
    if (!emitted || deriveImplQuote(t,emitted.start)!==fn.name) continue;
    for (const name of deriveHandlers(t,fn.name,functions)) handlers.add(name);
  }
  if (handlers.size) return {mode:"fields",path,handlers,reference};
}

// Trace the discriminator through a variants() match. The wildcard arm
// can count variants by incrementing a local once per each_variant call.
export function deriveVariantQuote(t:string[],pos:number) {
  const path=literalQuotePath(t,pos);
  if (!path || t[pos+2*path.length-3]!=="(") return;
  const functions=deriveFunctions(t);
  const fn=functions.find(f=>f.open<pos && pos<f.end);
  if (!fn) return;
  const match=findTokens(t,fn.open,pos,"let @body = match @s . variants ( ) {",{s:fn.param});
  if (!match || groupEnd(t,match.next-1)<=pos) return;
  const zero=findTokens(t,match.next,pos,"[ ] =>");
  const one=zero && findTokens(t,zero.next,pos,"[ @single ] =>");
  if (!one) return;
  // Only the last, catch-all arm emits a tag. The preceding arm can
  // itself contain closures, so skip nested groups while finding it.
  let arm=one.next;
  while (arm<pos && !(t[arm+1]==="=>" && t[arm+2]==="{"))
    arm=["(","[","{"].includes(t[arm]) ? groupEnd(t,arm) : arm+1;
  if (arm>=pos || groupEnd(t,arm+2)<=pos) return;
  const length=findTokens(t,arm+3,pos,"if @variants . len ( ) < u8 :: MAX as usize {",{variants:t[arm]});
  const counter=!length && findTokens(t,arm+3,pos,"let mut @idx = 0usize ;");
  const loop=counter && findTokens(t,counter.next,pos,"@s . each_variant ( | _ | {",{s:fn.param});
  const step=loop && findTokens(t,loop.next,groupEnd(t,loop.next-1),"@idx + = 1 ;",counter.ids);
  const test=length || (step && findTokens(t,step.next,pos,"if @idx < u8 :: MAX as usize {",counter.ids));
  if (!test) return;
  // Check that the chosen quote is used in the arm's returned tokens.
  const assignment=length ? test.start : counter && counter.start-1;
  if (!assignment || t[assignment-3]!=="let" || t[assignment-1]!=="=") return;
  const otherwise=groupEnd(t,test.next-1);
  if (t[otherwise]!=="else" || t[otherwise+1]!=="{") return;
  const small=pos<otherwise;
  const open=small ? test.next-1 : otherwise+1;
  if (pos<=open+3 || t.slice(open+1,open+4).join(" ")!=="quote ! {" || pos>=groupEnd(t,open+3)) return;
  const end=groupEnd(t,otherwise+1);
  if (!findTokens(t,end,groupEnd(t,arm+2),"# @tag",{tag:t[assignment-2]})) return;
  const emitted=findTokens(t,groupEnd(t,match.next-1),fn.end,"# @body",match.ids);
  if (!emitted || deriveImplQuote(t,emitted.start)!==fn.name) return;
  return {path,mode:"impl",handlers:deriveHandlers(t,fn.name,functions),
    accepts:(variants:number)=>variants>=2 && (variants<0xff)===small};
}

// Trace a parse_quote projection back to the type parameters of the
// derived Self. Field transforms can supply bounds without emitting the
// transformed field type, so only follow the value used in the final impl.
export function deriveParameterQuote(t:string[],pos:number) {
  if (t[pos-3]!=="parse_quote" || t[pos-2]!=="!" || t[pos-1]!=="{" ||
      t[pos+1]!=="#" || t[pos+3]!=="as" || t[pos+4]!=="::") return;
  const functions=deriveFunctions(t);
  const helper=functions.find(f=>f.open<pos && pos<f.end);
  if (!helper) return;
  const visit=helper.open+1;
  const transformer=functions.find(f=>f.name===t[visit]);
  if (!transformer || t[visit+1]!=="(" || t[visit+2]!==helper.param || groupEnd(t,visit+1)!==helper.end) return;
  const args=findTokens(t,helper.start,helper.open,", @params : & [ syn :: Ident ]");
  if (!args || t[visit+3]!=="," || t[visit+4]!==args.ids.params || t[visit+5]!==",") return;
  const closure=findTokens(t,visit+6,pos,"| @path , @ty , @bounds | { match @path {");
  if (!closure || t[pos-6]!=="*" || t[pos-5]!==closure.ids.ty || t[pos-4]!=="=") return;
  const arm=findTokens(t,closure.next,pos,":: @variant ( @param ) => {",{param:t[pos+2]});
  if (!arm || groupEnd(t,arm.next-1)<=pos) return;
  // Infer which identifier has a separate transformation from the
  // visitor's dispatch. Do not assume that it is the first parameter.
  const dispatch=findTokens(t,transformer.open,transformer.end,"if @first . ident ==");
  if (!dispatch) return;
  const excluded=/^"(\w+)"$/.exec(t[dispatch.next])?.[1];
  const selection=findTokens(t,dispatch.next,transformer.end,
    "contains ( & @first . ident ) { Some ( @kind :: @variant ( @first . ident . clone ( ) ) ) }",
    {...dispatch.ids,kind:t[arm.start-1],variant:arm.ids.variant});
  if (!excluded || !selection || !findTokens(t,dispatch.next,selection.start,
      "{ Some ( @kind :: @special ) } else if @len == 1",selection.ids)) return;
  const result=findTokens(t,selection.next,transformer.end,
    ". visit_type_mut ( & mut @input ) ; @record { @input ,",{input:transformer.param});
  if (!result) return;
  const handlers=new Set<string>();
  for (const fn of functions) {
    const params=findTokens(t,fn.open,fn.end,
      "let @params = @s . ast ( ) . generics . type_params ( ) . map ( | @p | @p . ident . clone ( ) )",{s:fn.param});
    if (!params) continue;
    const generics=findTokens(t,params.next,fn.end,
      "let ( _ , @args , _ ) = @s . ast ( ) . generics . split_for_impl ( ) ;",params.ids);
    if (!generics) continue;
    const input=findTokens(t,generics.next,fn.end,
      "let @name = @s . ast ( ) . ident . clone ( ) ; let @input : syn :: Type = parse_quote ! { # @name # @args } ;",
      generics.ids);
    if (!input) continue;
    const call=findTokens(t,input.next,fn.end,
      "let @result = @helper ( @input , & @params ) ; let @output = @result . @ty ;",
      {...input.ids,helper:helper.name,ty:result.ids.input});
    if (!call) continue;
    const emitted=findTokens(t,call.next,fn.end,"type @assoc = # @output ;",call.ids);
    if (emitted && deriveImplQuote(t,emitted.start)===fn.name) handlers.add(fn.name);
  }
  if (handlers.size) return {handlers,excluded};
}

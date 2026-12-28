// Check operations supplied by the caller in their original Rust scope.
// The corresponding TypeScript signatures describe inputs only.
import {type Row} from "./item-syntax";
import {type RecordBinding,type RecordScope} from "./record-index";
import {type Method,type Type,decl,formals,members,method} from "./receiver-types";
import {implementations} from "./receiver-inputs";
import {memberName,recordFields,typeName} from "./record-fields";
import {metadata} from "./record-repetitions";
import {MethodSyntax} from "./method-syntax";
import {stringToken} from "./record-code";
import {flowSpecifier} from "./byte-scans";
import {type ProjectionImports} from "./projection-imports";

export function binding(scope:RecordScope,name:string,kind?:string){
  const b=scope.find([name]);
  if(!b||b.name!==name||!b.owner.local||kind&&b.kind!==kind)
    throw SyntaxError("unresolved "+name);
  return b;
}

export function shared(fn:Method,arity:number,body=true){
  if(fn.receiver!=="shared"||fn.params.length!==arity||fn.generics.length||fn.predicates.length||
      !!fn.body!==body||!metadata(fn.decl.attrs)||fn.decl.row[fn.decl.start]!=="fn")
    throw SyntaxError("unsupported receiver signature "+fn.name);
  typeName(fn.name);
  return fn;
}

export function inherent(b:RecordBinding){
  const candidates=[...implementations(b)].filter(i=>!i.trait.length);
  if(candidates.length!==1)throw SyntaxError("missing or ambiguous implementation for "+b.name);
  const {row,open,params}=candidates[0];
  const methods=new Map<string,Method>();
  for(const d of members(row,open)){
    const fn=method(d);
    if(!fn?.body||fn.generics.length||fn.predicates.length||!metadata(d.attrs)||methods.has(fn.name)||
        d.row[d.start]!=="fn")throw SyntaxError("unhandled item on "+b.name);
    typeName(fn.name);
    methods.set(fn.name,fn);
  }
  return {methods,params,source:row.join(" ")};
}

export function scalarGetter(receiver:Type,name:string,from:RecordScope,result:string){
  const b=receiver.binding;
  memberName(name);
  if(!b||!b.owner.local||receiver.borrow==="mut")throw SyntaxError("invalid receiver for "+name);
  const found:Method[]=[];
  for(const {row,open,trait} of implementations(b,true)){
    if(trait.length||!row.includes(name))continue;
    for(const d of members(row,open)){
      if(d.row[d.start+Number(d.row[d.start]==="const")+1]!==name)continue;
      const fn=method(d);
      if(!fn?.body||!fn.receiver||fn.receiver==="mut"||receiver.borrow&&fn.receiver==="value"||
          fn.params.length||fn.generics.length||fn.predicates.length||!from.accessible(b.owner,d.vis)||
          fn.result.join(" ")!==result||!b.owner.primitive(result))
        throw SyntaxError("invalid scalar method "+name);
      found.push(fn);
    }
  }
  if(found.length!==1)throw SyntaxError("unverified scalar method "+name);
}

export function typedFields(b:RecordBinding){
  const {end}=formals(b),{row}=b.expandedRecord??decl(b);
  if(b.kind!=="struct"||row[end]!=="{")throw SyntaxError("expected named fields on "+b.name);
  return recordFields(row.slice(end+1,-1));
}

// Accept only a plain event at TRACE level with a target derived from
// module_path!(). A custom macro with the same name can change evaluation.
export function traceOperation(scope:RecordScope,key:string,args:Row,imports?:ProjectionImports){
  const m=scope.macro([key]);
  if(!m||m.name!=="trace"||m.owner.id!=="tracing::macros")throw SyntaxError("unverified trace macro");
  const expanded=scope.expand([key],args);
  if(!expanded||!/^\$crate:tracing-/.test(expanded[0]))throw SyntaxError("missing trace expansion");
  const crate=expanded[0],c=new MethodSyntax(expanded);
  c.need(crate,"::","event","!","(","target",":","module_path","!","(",")",",",crate,"::","Level","::","TRACE",",");
  if(args[1]==="="||args[0]==="?"&&c.peek()==="{")c.need("{",...args,"}");
  else c.need(...args);
  c.need(")");
  c.done();
  return imports?imports.macro(key,flowSpecifier):key;
}

export function message(t:string){
  const value=stringToken(t);
  if(value===undefined)throw SyntaxError("expected a message literal");
  return JSON.stringify(value);
}

export function boolean(t:string){
  if(t!=="true"&&t!=="false")throw SyntaxError("expected a boolean");
  return t;
}

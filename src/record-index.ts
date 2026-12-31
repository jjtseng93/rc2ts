// A view of the ordinary Rust module index for record expressions. Both
// callers and providers resolve paths in their own original scope.
import {groupEnd,identifierName,itemEnd} from "./rust";
import {metadataAttribute} from "./item-attributes";
import {visibility,type Visibility} from "./use";
import type {Row} from "./item-syntax";

export type RecordBinding={
  name:string;kind:string;owner:RecordScope;via:RecordScope;external?:string;
  fixedAlias?:boolean;
  indexBuilder?:RecordBinding;
  foreignItem?:{header:Row;item:Row};
  intrinsic?:Row;
  symbolType?:boolean;symbolValue?:string;symbolCharacter?:(value:string)=>string|undefined;hashSet?:boolean;hashMap?:boolean;
  expandedRecord?:Declaration;expandedDeclaration?:Declaration;
  indexType?:boolean;indexMax?:string;indexConstantType?:string;expanded?:Row;partialEq?:boolean;flags?:{source:string;ts:string;members:Set<string>;values:ReadonlyMap<string,string>;bitOr:boolean;orAssign:boolean;contains:boolean;iterable:boolean};
};
export type RecordScope={
  id:string;file:string;local:boolean;registry?:string;packageTokens?:()=>Row;libraryTokens?:()=>Row;
  buildInput?:(dependency:string)=>{script:Row;provider:RecordScope}|undefined;
  directory:()=>boolean;
  parent?:()=>RecordScope|undefined;
  child:(name:string)=>RecordScope|undefined;
  children:()=>Iterable<RecordScope>;
  inlineSource?:(parent:RecordScope)=>ReturnType<typeof recordDeclarations>|undefined;
  inlineAlias?:(name:string)=>Declaration|undefined;
  inlineParent:()=>{owner:RecordScope;group:RecordScope;name:string}|undefined;
  source:()=>ReturnType<typeof recordDeclarations>;
  registryStruct?:(name:string)=>ReturnType<typeof recordDeclarations>|undefined;
  find:(path:Row,asPrefix?:boolean)=>RecordBinding|undefined;
  globs?:()=>Row[];
  variant:(path:Row)=>{owner:RecordScope;name:string;variant:string}|undefined;
  implementations:(name:string)=>Iterable<RecordScope>;
  implScopes?:(receiver:RecordBinding)=>Iterable<RecordScope>;
  expansion?:(name:string)=>Row|undefined;
  expandedImpls:()=>readonly Declaration[];
  methodTraits?:(method:string)=>readonly RecordBinding[];
  derivedBounds:(name:string)=>Row[];
  generatedMethod:(receiver:string,name:string)=>{scope:RecordScope;signature:Row;implementation?:()=>Declaration}|undefined;
  prelude:(id:string)=>boolean;
  libraryItem?:(id:string)=>string|undefined;
  primitive:(id:string)=>boolean;
  accessible:(owner:RecordScope,vis:Visibility)=>boolean;
  orderedIndex?:(path:Row)=>{name:string;max:string}|undefined;
  privateIndex?:(path:Row,input:Row)=>{name:string;max:string;restricted?:boolean}|undefined;
  quoted?:(path:Row,input:Row)=>Row|undefined;
  expand:(path:Row,input:Row)=>Row|undefined;
  derive?:(name:string,helper:string)=>RecordScope|undefined;
  wideFlags?:(path:Row,args:Row)=>ReadonlyMap<string,string>|undefined;
  macro:(path:Row)=>{name:string;owner:RecordScope;rules:readonly import("./macro-imports").Rule[];attribute?:boolean}|undefined;
};
export type RecordIndex={
  scope:RecordScope;
  sourcePath?:string;
  env:ReadonlyMap<string,string>;
  load:(scope:RecordScope)=>string|undefined;
  stringField?:(binding:RecordBinding,key:string)=>boolean;
  verifyTypeParameters?:(binding:RecordBinding,parameters:Row)=>void;
  verifyTypeExport?:(scope:RecordScope,name:string)=>boolean;
  verifyValueExport?:(path:Row,binding:RecordBinding)=>void;
  recordExport?:(scope:RecordScope,name:string,header:string)=>boolean;
  testExport:(scope:RecordScope,name:string,header:string,templates?:"quote")=>boolean;
  provide:(scope:RecordScope,key:string,ts:string,spec?:string,directory?:boolean,shared?:import("./declaration-imports").Shared)=>string;
  link:(scope:RecordScope,spec?:string)=>string;
  inputs:(dep:RecordScope,content:string)=>string;
  contractType:(b:RecordBinding,content:string,opaque?:{base:string;head:string})=>string;
  contractExport:(path:Row,b:RecordBinding,namespace?:boolean|"module")=>string;
  indexImport?:(b:RecordBinding)=>string;
  typeImport:(from:RecordScope,path:Row,group?:boolean,macroValue?:boolean)=>string;
  includeText:(path:string)=>string;
  includedModule?:(path:string)=>{scope:RecordScope;source:string;spec:string}|undefined;
  relative:(scope:RecordScope,key?:string,directory?:boolean)=>string;
  runtimePath?:(scope:RecordScope,name:string)=>string;
};

export function attributes(row:Row,i=0){
  const attrs:Row[]=[];
  while(row[i]==="#"&&row[i+1]==="["){
    const next=groupEnd(row,i+1);
    attrs.push(row.slice(i+2,next-1));
    i=next;
  }
  return {attrs,end:i};
}

export type Declaration={row:Row;vis:Visibility;start:number;attrs:Row[];
  localMacros?:ReadonlyMap<string,Row>};
export function declaration(row:Row):Declaration{
  const {attrs,end}=attributes(row);
  const access=visibility(row,end);
  return {row,vis:access.scope,start:access.end,attrs};
}

// A unit test can see a different configuration of its parent from the
// one emitted by the library build. Ignore out-of-line module declarations
// only. Check the helpers the exported function calls as well as its body.
export function testProviderTokens(scope:RecordScope){
  const {tokens}=scope.source(),output:Row=[];
  for(let i=0;i<tokens.length;){
    const start=visibility(tokens,attributes(tokens,i).end).end;
    if(tokens[start]==="mod"&&tokens[start+2]===";"){i=start+3;continue;}
    const end=itemEnd(tokens,start);
    if(end<=i)throw SyntaxError("invalid test provider");
    for(let j=i;j<end;j++)output.push(tokens[j]);
    i=end;
  }
  return output;
}

// The discovery scan can discard unrecognised attributes. Re-read a
// direct inline body from the fully configured source before trusting
// an alias. Large generated tables share the same expansion.
const groups=new WeakMap<Row,Map<string,Row>>();
export function inlineBody(tokens:Row,name:string){
  let map=groups.get(tokens);
  if(!map){
    map=new Map();
    for(let i=0;i<tokens.length;){
      if(tokens[i]==="#"&&tokens[i+1]==="!"){i=groupEnd(tokens,i+2);continue;}
      const attrs=attributes(tokens,i),k=visibility(tokens,attrs.end).end;
      const end=itemEnd(tokens,k);
      if(end<=i)throw SyntaxError("invalid inline module boundary");
      if(tokens[k]==="mod"&&tokens[k+2]==="{"&&tokens[end-1]==="}"&&
          attrs.attrs.every(a=>metadataAttribute(a))){
        const key=identifierName(tokens[k+1]);
        if(map.has(key))throw SyntaxError("ambiguous inline module "+key);
        map.set(key,tokens.slice(k+3,end-1));
      }
      i=end;
    }
    groups.set(tokens,map);
  }
  return map.get(name);
}

// Parse the configured source lazily, reusing the very same item boundaries
// as the name index. An impl is only a candidate until its path is resolved.
export function recordDeclarations(tokens:Row){
  const items=new Map<string,Declaration>(),implementations:Declaration[]=[],uses:Row[]=[],macros=new Map<string,Row>();
  const modules=new Map<string,Declaration>();
  const calls:{row:Row;definition:Row}[]=[];
  let localMacros:ReadonlyMap<string,Row>|undefined;
  const visible=new Map<string,Row>();
  for(let i=0;i<tokens.length;){
    if(tokens[i]==="#"&&tokens[i+1]==="!"&&tokens[i+2]==="["){i=groupEnd(tokens,i+2);continue;}
    const k=visibility(tokens,attributes(tokens,i).end).end;
    const end=itemEnd(tokens,k);
    if(end<=i)throw SyntaxError("invalid declaration boundary");
    const kind=tokens[k];
    if(["enum","struct","type","fn","trait"].includes(kind)||kind==="const"&&tokens[k+1]==="fn"){
      items.set(identifierName(tokens[k+(kind==="const"?2:1)]),declaration(tokens.slice(i,end)));
    }else if(kind==="macro_rules"&&tokens[k+1]==="!"&&tokens[k+3]==="{"){
      macros.set(tokens[k+2],tokens.slice(k,end));
      localMacros=undefined;
      // An impl can contain calls to preceding textual macros. Record
      // only definitions with understood attributes at that source point.
      if(attributes(tokens,i).attrs.every(a=>metadataAttribute(a)))visible.set(tokens[k+2],macros.get(tokens[k+2])!);
      else visible.delete(tokens[k+2]);
    }else if(kind==="mod"&&tokens[k+2]===";")modules.set(identifierName(tokens[k+1]),declaration(tokens.slice(i,end)));
    else if(tokens[k+1]==="!"&&tokens[k+2]==="{"){
      // macro_rules! is textual. A later definition can shadow this name
      // for subsequent calls, but not for the one we are looking at.
      const definition=macros.get(kind);
      if(definition)calls.push({row:tokens.slice(k,end),definition});
    }else if(kind==="impl"){
      const impl=declaration(tokens.slice(i,end));
      if(visible.size&&impl.row.includes("!"))impl.localMacros=localMacros??=new Map(visible);
      implementations.push(impl);
    }
    else if(kind==="use")uses.push(tokens.slice(i,end));
    i=end;
  }
  return {items,implementations,uses,macros,modules,tokens,calls};
}

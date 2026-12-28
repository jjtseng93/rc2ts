// Publish a module's public unary character predicates as one API. Keep
// declaration order, require the entire signature group, and verify the
// actual resolved method dependencies before invoking the item translator.
import {readFileSync} from "node:fs";
import {sameBinding} from "./input-shapes";
import {type Row} from "./item-syntax";
import {type RecordIndex,type RecordScope} from "./record-index";
import {shape} from "./record-repetitions";
import {groupEnd,rustTokens} from "./rust";
import {checkSimilarity} from "./similarity";

function verify(scope:RecordScope,body:Row,arg:string){
  if(body[0]==="matches"&&body[1]==="!"&&body[2]==="("&&groupEnd(body,2)===body.length&&
     body[3]===arg&&body[4]===","&&body.slice(5,-1).every(t=>t==="|"||t.startsWith("'")))return scope.prelude("matches");
  if(body[0]===arg&&body[1]==="=="&&body[2].startsWith("'")&&body[3]==="||")body=body.slice(4);
  const p=shape(body,"unicode_ident::@method(@arg)",{arg});
  if(!p||!["is_xid_start","is_xid_continue"].includes(p.method))return false;
  const b=scope.find(["unicode_ident",p.method]);
  return b?.kind==="fn"&&b.name===p.method&&b.owner.id==="unicode_ident"&&b.owner.registry?.startsWith("unicode-ident-");
}

// The index has already applied cfg. Recover comments only from a unique
// matching definition. A second version is never chosen by source order.
function commented(scope:RecordScope,wanted:Map<string,Row>){
  const all=rustTokens(readFileSync(scope.file,"utf8"),true),result=new Map<string,Row>();
  for(let i=0;i<all.length;i++){
    if(["(","[","{"].includes(all[i])){i=groupEnd(all,i)-1;continue;}
    const name=all[i+2],row=wanted.get(name);
    if(all[i]!=="pub"||all[i+1]!=="fn"||!row)continue;
    let start=i,j=i;
    while(start&&all[start-1].startsWith("///"))start--;
    for(const token of row){
      while(all[j]?.startsWith("//"))j++;
      if(token!==all[j++])throw SyntaxError("changed character predicate "+name);
    }
    if(result.has(name))throw SyntaxError("ambiguous character predicate "+name);
    result.set(name,all.slice(start,j));
  }
  if(result.size!==wanted.size)throw SyntaxError("incomplete character predicate API");
  return [...result.values()].flat().join("\n");
}

export function characterApi(ctx:RecordIndex,path:string,names:Set<string>,translate:(rs:string)=>string){
  let scope:RecordScope|undefined;
  for(const name of names){
    const b=ctx.scope.find([path,name]);
    if(!b||b.kind!=="fn"||!b.owner.local||b.name!==name||scope&&scope!==b.owner||
       !sameBinding(b.owner.find([name]),b))throw SyntaxError("unresolved character predicate "+name);
    scope=b.owner;
  }
  if(!scope||!scope.primitive("char")||!scope.primitive("bool"))throw SyntaxError("invalid predicate input");
  const api=new Map<string,Row>();
  for(const [name,{row,start,vis,attrs}] of scope.source().items){
    if(vis!=="pub"||row[start]!=="fn")continue;
    const h=shape(row.slice(start,row.indexOf("{",start)),"fn @name(@arg:char)->bool",{name});
    if(!h)continue;
    if(attrs.length||!verify(scope,row.slice(start+10,-1),h.arg))throw SyntaxError("unsupported character predicate "+name);
    api.set(name,row);
  }
  for(const name of names)if(!api.has(name))throw SyntaxError("unexpected predicate signature "+name);
  const source=commented(scope,api),ts=translate(source);
  checkSimilarity(scope.id+"::fn(char) -> bool",source,ts);
  // Prefer the full module. Compare each generated function, including
  // the body, before publishing the original source path to the caller.
  if(ctx.load(scope)!==undefined){
    const functions=[...ts.matchAll(/^export function (\w+)\([\s\S]*?^}/gm)];
    if(functions.length!==api.size||functions.some(([code,id])=>!api.has(id)||
        !ctx.recordExport?.(scope!,id,code)))throw SyntaxError("incompatible character predicate provider");
    return ctx.link(scope);
  }
  return ctx.provide(scope,"char",ts);
}

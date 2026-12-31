// A method signature supplied by a local macro is an input contract.
// Expand the actual invocation in its impl's textual environment. Never
// manufacture methods from names in the call or a different definition.
import {bodyDeclarations,type FnItem} from "./body-declarations";
import {expandImports,importRules} from "./macro-imports";
import {metadataAttribute} from "./item-attributes";
import {groupEnd,identifierToken} from "./rust";
import type {Declaration} from "./record-index";

const expansions=new WeakMap<Declaration,Map<string,FnItem[]>>();
function documented(a:string[]){
  if(metadataAttribute(a))return true;
  // A computed doc may label the forwarding method with its sibling's
  // name. Accept only string literals and stringify!(ident) in concat!.
  if(a.slice(0,5).join(" ")!=="doc = concat ! ("||a.at(-1)!==")")return false;
  for(let i=5;i<a.length-1;){
    if(a[i].startsWith('"'))i++;
    else if(a[i]==="stringify"&&a[i+1]==="!"&&a[i+2]==="("&&identifierToken(a[i+3])&&a[i+4]===")")i+=5;
    else return false;
    if(i<a.length-1&&a[i++]!==",")return false;
  }
  return true;
}
export function memberExpansion(impl:Declaration,call:Declaration,key:string){
  const {row,start}=call;
  if(row[start+1]!=="!"||!["(","[","{"].includes(row[start+2]))return [];
  const def=impl.localMacros?.get(row[start]);
  if(!def||def.at(-1)!=="}"||!row.includes(key)&&!row.includes("r#"+key))return [];
  if(call.vis||!call.attrs.every(a=>metadataAttribute(a,"member")))throw SyntaxError("unverified method macro "+key);
  const id=JSON.stringify(row);
  let cache=expansions.get(impl);
  if(!cache)expansions.set(impl,cache=new Map());
  let fns=cache.get(id);
  if(!fns){
    const end=groupEnd(row,start+2);
    if(end!==row.length&&!(end===row.length-1&&row[end]===";"))throw SyntaxError("extra method macro tokens");
    const result=expandImports(importRules(def.slice(4,-1),true),row.slice(start+3,end-1));
    if(!result)throw SyntaxError("unmatched method macro "+row[start]);
    fns=[];
    for(const d of bodyDeclarations(result,{signaturesOnly:true})){
      if(d.kind!=="fn"||!d.attrs.every(documented)||d.modifiers.length||d.row.at(-1)!=="}"||
          d.args.some(a=>a.attrs.length))throw SyntaxError("unsupported method expansion "+row[start]);
      fns.push(d);
    }
    cache.set(id,fns);
  }
  return fns.filter(fn=>fn.name===key);
}

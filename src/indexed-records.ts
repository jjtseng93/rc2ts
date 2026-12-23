// An indexed table with a single key parameter. Put the protected storage
// constructor on a base class, preserving the order of the two Rust records
// and the separate block of methods without mutating any prototype.
import {collections} from "./collection-types";
import {indexedMethod} from "./indexed-body";
import {indexedTests} from "./indexed-tests";
import {indexedModel,type IndexedModel} from "./indexed-schema";
import {attributeComment} from "./item-attributes";
import type {Row} from "./item-syntax";
import {indent} from "./record-code";
import type {ResolveUse} from "./use";

export function indexedClass(model:IndexedModel,debug:boolean){
  const {name,key,table,vec,params,element,entry,imports,methods,used,scalars,plan:{items,notes}}=model;
  const head=notes(items[0].at),lines:Row=[];
  const attrs=(a:Row[])=>a.map(r=>attributeComment(["#","[",...r,"]"]));
  for(const {d,at,kind} of items){
    const {row,start}=d,open=row.indexOf("{",start);
    lines.push(...notes(at+open+1),...attrs(d.attrs));
    let pos=at+open+1;
    if(kind==="impl"){
      lines.push(model.header);
      for(const fn of methods.values()){
        const end=pos+fn.decl.row.length,begin=end-fn.body!.length-1;
        lines.push(...notes(begin).map(indent),...attrs(fn.decl.attrs).map(indent));
        lines.push(indent(indexedMethod(model,fn,begin,debug)),...notes(end).map(indent),"");
        pos=end;
      }
      lines.pop();
    }else if(row[start+1]===name){
      lines.push("class "+name+"Data"+params+" {",...notes(at+row.length-1).map(indent),
        indent("protected constructor(protected "+table+": "+vec+"<"+key+", "+element+"<"+key+">>) {}"));
    }else{
      lines.push("interface "+element+"<"+key+"> {");
      for(const f of entry.fields.values()){
        pos+=2+f.type.length;
        lines.push(...notes(pos).map(indent),"    "+f.name+": "+model.ty(f.type)+",");
        pos++;
      }
    }
    lines.push(...notes(at+row.length).map(indent),"}","");
  }
  for(const alias of ["Ordering","mem"])if(imports.has(alias)&&!used.has(alias))
    throw SyntaxError("unused index import "+alias);
  const names:Row=[];
  for(const id of ["Ordering","Ord","mem","Idx","Indexed",...scalars,"debug_assert","debug_assert_eq"]){
    const alias=imports.get(id);
    if(!alias&&!used.has(id)&&!scalars.has(id))continue;
    if(!alias&&model.names.has(id))throw SyntaxError("indexed import collision");
    names.push(alias&&alias!==id?id+" as "+alias:id);
  }
  return [...head,"import { "+names.join(", ")+" } from "+JSON.stringify(collections)+";","",...lines,...notes(Infinity)]
    .join("\n").trim()+"\n";
}

export function indexedRecords(tokens:Row,resolve:ResolveUse){
  if(!resolve.recordIndex||!tokens.includes("use"))return;
  try{
    if(resolve.cfg?.has("test")&&tokens.includes("test")&&tokens.includes("mut")&&tokens.includes("<"))
      return indexedTests(tokens,resolve.recordIndex());
    if(!tokens.includes("impl")||!tokens.includes("struct")||!tokens.includes("from_fn_n"))return;
    const model=indexedModel(tokens,resolve.recordIndex().scope);
    if(model)return indexedClass(model,resolve.cfg?.has("debug_assertions")??true);
  }catch(error){
    if(!(error instanceof SyntaxError))throw error;
  }
}

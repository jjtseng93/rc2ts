// Discover projected records from reached arguments, field reads and
// destructuring. Preserve unused payload fields in any consumed enum.
import {binding} from "./flow-bindings";
import {sameBinding} from "./input-shapes";
import type {Row} from "./item-syntax";
import {decl,formals} from "./receiver-types";
import {pathAt,typeName} from "./record-fields";
import type {RecordBinding,RecordScope} from "./record-index";
import {groupEnd} from "./rust";

export function typeAlias(path:Row){
  return path.map(id=>{
    const [first,...rest]=[...typeName(id)];
    return first.toUpperCase()+rest.join("");
  }).join("");
}

export type VisitorSchema=ReturnType<typeof visitorSchema>;
export function visitorSchema(root:RecordScope,scope:RecordScope,input:string){
  const defs=new Map<string,RecordBinding>(),imports=new Map<string,Row>();
  function select(id:string,kind?:string){
    const b=binding(root,id,kind);
    if(id!==input&&!sameBinding(scope.find([id]),b))throw SyntaxError("shadowed visitor type "+id);
    if(!defs.has(id)){
      const d=decl(b),{end,params}=formals(b);
      if(d.vis!=="pub"||!["struct","enum","type"].includes(b.kind)||params.some(r=>r.length!==(r[0]==="'"?2:1))||
         (b.kind==="type"?d.row[end]!=="=":d.row[end]!=="{"||groupEnd(d.row,end)!==d.row.length))
        throw SyntaxError("unverified visitor type "+id);
      defs.set(id,b);
    }
    return b;
  }
  function signature(type:Row){
    const {path,end}=pathAt(type),b=scope.find(path);
    if(!b?.owner.local)throw SyntaxError("unresolved visitor parameter "+path.join("::"));
    const name=path.length===1?typeName(path[0]):typeAlias(path);
    if(b.owner!==scope){
      const other=imports.get(name);
      if(!sameBinding(root.find(path),b)||other&&other.join("::")!==path.join("::"))
        throw SyntaxError("unverified visitor input "+name);
      imports.set(name,path);
    }
    return name+type.slice(end).join("").replaceAll("'","$");
  }
  select(input,"struct");
  return {defs,imports,select,signature};
}

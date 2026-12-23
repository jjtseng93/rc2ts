// Exhaustive matches on unit enums can use the same numeric discriminants
// as the enum itself. Resolve both the result type and each symbol constant
// from the original Rust imports before inlining its interned string.
import {enumImplStart} from "./enum-methods";
import {attributeComment,metadataAttribute} from "./item-attributes";
import {parts,type Row} from "./item-syntax";
import {members,method} from "./receiver-types";
import {typeName} from "./record-fields";
import {groupEnd} from "./rust";
import type {ResolveUse,Use} from "./use";

export function enumSymbols(tokens:Row,start:number,owner:string,variants:Row,uses:Use[],resolve:ResolveUse){
  const at=enumImplStart(tokens,start,owner);
  if(at<0||!resolve.symbolValue||!resolve.isSymbol)return;
  const end=groupEnd(tokens,at+2),row:Row=[],comments:[number,string][]=[];
  let cursor=0;
  for(const token of tokens.slice(start,end)){
    if(token.startsWith("//"))comments.push([row.length,token]);
    else row.push(token);
  }
  const methods=new Set<string>(),results=new Set<string>(),modules=new Set<string>(),lines:Row=[];
  function notes(before:number,pad=""){
    while(comments[cursor]?.[0]<before)lines.push(pad+comments[cursor++][1]);
  }
  function source(name:string){
    const imported=uses.filter(u=>u.local===name);
    if(imported.length!==1||imported[0].vis||imported[0].glob||imported[0].extern)
      throw SyntaxError("expected a unique symbol import "+name);
    return imported[0];
  }
  let offset=3;
  for(const d of members(row,2)){
    const fn=method(d);
    if(!fn?.body||!fn.receiver||fn.receiver==="mut"||fn.params.length||fn.generics.length||
       fn.predicates.length||fn.result.length!==1||d.row[d.start]!=="fn"||!d.attrs.every(a=>metadataAttribute(a)))return;
    const name=typeName(fn.name),result=typeName(fn.result[0]);
    if(name!==fn.name||result!==fn.result[0]||methods.has(name)||name===owner||!uses.some(u=>u.local===result)||
       !resolve.isSymbol(source(result)))return;
    const body=fn.body,brace=fn.receiver==="value"?2:3;
    if(body.slice(0,brace).join(" ")!==(brace===2?"match self":"match * self")||
       body[brace]!=="{"||groupEnd(body,brace)!==body.length)return;
    methods.add(name);
    results.add(result);
    const next=offset+d.row.length;
    let arm=next-body.length+brace;
    notes(arm);
    const prefix=d.vis&&d.vis!=="self"?"export ":"";
    lines.push(...d.attrs.map(a=>attributeComment(["#","[",...a,"]"])),
      prefix+"function "+name+"(self: "+owner+"): "+result+" {","    switch (self) {");
    const remaining=new Set(variants);
    for(const branch of parts(body.slice(brace+1,-1),true)){
      const arrow=branch.indexOf("=>"),[module,sep,id]=branch.slice(arrow+1);
      if(!remaining.size||arrow<1||arrow+4!==branch.length||sep!=="::")return;
      const value=resolve.symbolValue(source(module),id);
      if(value===undefined)return;
      modules.add(module);
      notes(arm+branch.length,"        ");
      if(arrow===1&&branch[0]==="_"){
        remaining.clear();
        lines.push("        default: return "+JSON.stringify(value)+";");
      }else{
        if(arrow%4!==3)return;
        for(let i=0;i<arrow;i+=4){
          if(i&&branch[i-1]!=="|"||![owner,"Self"].includes(branch[i])||branch[i+1]!=="::"||
             !remaining.delete(branch[i+2]))return;
          lines.push("        case "+owner+"."+branch[i+2]+":"+
            (i+3===arrow?" return "+JSON.stringify(value)+";":""));
        }
      }
      arm+=branch.length+1;
    }
    if(remaining.size)return;
    notes(next,"        ");
    lines.push("    }","}","");
    offset=next;
  }
  if(!methods.size||!modules.size)return;
  notes(Infinity);
  return {end,ts:lines.join("\n").trimEnd(),methods,results,modules};
}

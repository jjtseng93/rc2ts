// Resolve a macro-defined static only from a complete translated module.
// Its type comes from the original expansion in the provider's scope.
import {attributes} from "./record-index";
import {groupEnd,itemEnd} from "./rust";
import {shape} from "./record-repetitions";
import {typeName} from "./record-fields";
import {ty} from "./receiver-types";
import type {Values} from "./trait-values";

export function importedStatic(v:Values,name:string){
  const b=v.ctx.scope.find([name]),owner=b?.owner;
  const provider=owner?.local&&v.ctx.load(owner);
  if(b?.kind!=="static"||!owner||!provider||!new Bun.Transpiler({loader:"ts"}).scan(provider).exports.includes(b.name))
    throw SyntaxError("untranslated static "+name);
  const tokens=owner.source().tokens;
  for(let i=0;i<tokens.length;){
    const end=itemEnd(tokens,i);
    if(end<=i)break;
    const at=attributes(tokens,i).end,head=tokens[at];
    if(tokens[at+1]==="!"&&tokens[at+2]==="{"&&tokens.slice(at+3,end).includes(b.name)){
      const scope=owner.macro([head]),row=owner.expand([head],tokens.slice(at+3,groupEnd(tokens,at+2)-1));
      if(scope&&row){
        const start=attributes(row).end,decl=shape(row.slice(start,start+10),"pub static @key:&crate::@record={");
        if(decl?.key===b.name&&groupEnd(row,start+9)===row.length-1&&row.at(-1)===";"){
          const t=owner.find(["crate",decl.record]);
          if(!t||t.kind!=="struct"||t.owner!==scope.owner||t.name!==decl.record)
            throw SyntaxError("wrong imported static type");
          const id=typeName(name),spec=v.ctx.link(owner,owner.id.replaceAll("::","/"));
          if(v.imports.has(id)&&v.imports.get(id)!.spec!==spec)throw SyntaxError("conflicting import "+id);
          v.imports.set(id,{id:b.name,owner,spec,value:true,staticType:t});
          return {text:id,type:{...ty(t.name,[],t),borrow:"shared" as const}};
        }
      }
    }
    i=end;
  }
  throw SyntaxError("unresolved static "+name);
}

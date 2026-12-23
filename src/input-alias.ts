// Resolve inherent methods on a concrete alias such as View<Path>.
// The standard library's reflexive Borrow<T> for T needs no runtime
// coercion. Never infer Borrow from structural similarity or a local name.
import {parts,parametersAt} from "./item-syntax";
import {pathAt,typeName} from "./record-fields";
import type {RecordScope} from "./record-index";
import {decl,equal,formals,members,method,type Type} from "./receiver-types";
import {inputType,parameters,sameBinding} from "./input-shapes";

function borrowModel(receiver:Type){
  const b=receiver.binding;
  if(!b||b.kind!=="type"||!b.owner.local||receiver.args.length)return;
  const d=decl(b),g=formals(b);
  if(g.params.length||d.row[g.end]!=="="||d.row[g.end+2]!=="<"||d.row.at(-1)!==";")return;
  const target=inputType(b.owner,d.row.slice(g.end+1,-1),parameters([])),base=target.binding;
  if(!base?.owner.local||base.kind!=="struct"||target.borrow||target.args.length!==1)return;
  const t=target.args[0];
  if(!t.binding||t.args.length||t.borrow||t.binding.kind!=="struct")return;
  function borrow(scope:RecordScope,row:string[]){
    if(row[1]!==":")return false;
    const p=pathAt(row,2),bound=scope.find(p.path);
    if(!bound||!["trait","external"].includes(bound.kind)||
       !["std::borrow::Borrow","core::borrow::Borrow"].includes(bound.external??""))return false;
    const h=parametersAt(row,p.end);
    return h.end===row.length&&h.params.length===1&&equal(inputType(scope,h.params[0],parameters([])),t);
  }
  const formal=formals(base).params;
  if(formal.length!==1||!borrow(base.owner,formal[0]))return;
  return {b,base,t,borrow};
}

export function* borrowedAlias(from:RecordScope,receiver:Type,name:string,values:Type[]){
  const model=borrowModel(receiver);
  if(!model)return;
  const {b,base,t,borrow}=model;
  for(const scope of new Set([base.owner,...base.owner.implementations(base.name)])){
    for(const {row,start} of scope.source().implementations){
      if(!row.includes(name))continue;
      const {params,end}=parametersAt(row,start+1),open=row.indexOf("{",end);
      if(open<0||row.slice(end,open).includes("for")||!sameBinding(scope.find([row[end]]),base))continue;
      for(const item of members(row,open)){
        if(item.row[item.start]!=="fn"||item.row[item.start+1]!==name||!from.accessible(scope,item.vis))continue;
        if(params.length!==1||!borrow(scope,params[0])||row.slice(end+1,open).join("")!=="<"+params[0][0]+">")
          throw SyntaxError("unsupported specialization on "+base.name);
        const fn=method(item);
        if(!fn?.receiver||!fn.body||fn.generics.length||fn.predicates.length||fn.params.length!==values.length)
          throw SyntaxError("unexpected alias method "+name);
        const env=parameters(params);
        env.types.set(params[0][0],t);
        const args=fn.params.map(p=>inputType(scope,p.type,env));
        if(args.some((a,i)=>!equal(a,values[i])))throw SyntaxError("incompatible alias argument");
        const result=inputType(scope,fn.result,env);
        yield {b,fn,params:[] as string[],args,result,returns:result,
          formal:fn.params.map((p,i)=>({name:typeName(p.name),type:args[i]}))};
      }
    }
  }
}
// An alias of a one-field tuple struct exposes .0 only if that field
// is public and its actual type implements the standard derived Clone.
export function clonedTupleField(from:RecordScope,receiver:Type){
  const model=borrowModel(receiver);
  if(!model||receiver.borrow!=="shared"||!from.prelude("Clone"))return;
  const {base,t}=model,b=t.binding!,g=formals(base);
  const fields=decl(base).row.slice(g.end).join(" ");
  if(fields!=="( pub "+g.params[0][0]+" ) ;"||!b.owner.prelude("Clone")||
     !decl(b).attrs.some(a=>a[0]==="derive"&&parts(a.slice(2,-1)).some(p=>p.length===1&&p[0]==="Clone")))return;
  return t;
}

// The ToString blanket implementation requires the real Display trait.
// Keep the method on the supplied value so formatting stays with its owner.
export function displayAlias(from:RecordScope,receiver:Type){
  const model=borrowModel(receiver);
  if(!model||receiver.borrow!=="shared"||!from.prelude("ToString"))return false;
  const {base,borrow}=model;
  let found=0;
  for(const scope of new Set([base.owner,...base.owner.implementations(base.name)])){
    for(const {row,start} of scope.source().implementations){
      if(!row.includes(base.name))continue;
      const {params,end}=parametersAt(row,start+1),open=row.indexOf("{",end);
      if(open<0||row[end+1]!=="for"||!sameBinding(scope.find([row[end+2]]),base))continue;
      const bound=scope.find([row[end]]);
      if(!bound||!["trait","external"].includes(bound.kind)||
         !["std::fmt::Display","core::fmt::Display"].includes(bound.external??""))continue;
      if(params.length!==1||!borrow(scope,params[0])||row.slice(end+3,open).join("")!=="<"+params[0][0]+">")
        throw SyntaxError("unsupported display specialization");
      const items=[...members(row,open)],op=items.length===1&&method(items[0]);
      if(!op||op.name!=="fmt"||op.receiver!=="shared"||!op.body||op.generics.length||op.predicates.length||
         op.params.length!==1||op.params[0].type.join("")!=="&mutstd::fmt::Formatter<'_>"||op.result.join("")!=="std::fmt::Result")
        throw SyntaxError("invalid display implementation");
      found++;
    }
  }
  return found===1;
}

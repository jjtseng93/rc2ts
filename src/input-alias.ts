// Resolve inherent methods on a concrete alias such as View<Path>.
// The standard library's reflexive Borrow<T> for T needs no runtime
// coercion. Never infer Borrow from structural similarity or a local name.
import {parametersAt} from "./item-syntax";
import {pathAt,typeName} from "./record-fields";
import type {RecordScope} from "./record-index";
import {decl,equal,formals,members,method,type Type} from "./receiver-types";
import {inputType,parameters,sameBinding} from "./input-shapes";

export function* borrowedAlias(from:RecordScope,receiver:Type,name:string,values:Type[]){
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

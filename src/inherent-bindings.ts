// Preserve alias names at the TypeScript boundary, but follow each concrete
// alias while resolving fields, methods and associated types. Never accept
// an operation solely on the strength of a matching method name.
import {findImpl} from "./body-associated";
import {ensure,readType} from "./body-inputs";
import {associatedItems,parameters,plain,sameBinding} from "./input-shapes";
import {parametersAt,type Row} from "./item-syntax";
import {metadataAttribute} from "./item-attributes";
import {pathAt,recordFields} from "./record-fields";
import type {RecordBinding,RecordScope} from "./record-index";
import {decl,equal,formals,members,method,region,ty,type Type} from "./receiver-types";

function boundType(scope:RecordScope,row:Row,params:Row[],values:Type[]){
  ensure(params.length===values.length,"wrong applied arity");
  const env=parameters(params);
  for(const [i,p] of params.entries()){
    const key=region(p),value=values[i];
    if(p[1]===":"){
      const path=pathAt(p,2),trait=scope.find(path.path);
      ensure(path.end===p.length&&trait?.kind==="trait"&&trait.owner.local&&!formals(trait).params.length,"unsupported concrete bound "+p.join(""));
      const found=findImpl(trait,value);
      if(row[0]===key&&row[1]==="::"&&row.length===3){
        const name=row[2];ensure(associatedItems(trait).has(name),"missing associated declaration");
        const matches=[...members(found.row,found.open)].filter(d=>d.row[d.start]==="type"&&d.row[d.start+1]===name);
        const [item]=matches;
        ensure(matches.length===1&&item.row[item.start+2]==="="&&item.row.at(-1)===";","missing concrete associated type");
        return readType(found.owner,item.row.slice(item.start+3,-1),found.env);
      }
    }else ensure(p.length===(p[0]==="'"?2:1),"unsupported type argument");
    env.types.set(key,value);
  }
  return readType(scope,row,env);
}
function* aliases(input:Type){
  const seen=new Set<string>();let t=plain(input);
  while(t.binding){
    yield t;
    const b=t.binding;
    if(b.kind!=="type")break;
    const key=b.owner.id+"::"+b.name;
    const {params,end}=formals(b),{row}=decl(b);
    ensure(!seen.has(key)&&row[end]==="="&&row.at(-1)===";","unresolved alias "+key);
    seen.add(key);
    t=boundType(b.owner,row.slice(end+1,-1),params,t.args);
  }
}
export function concreteFields(scope:RecordScope,input:Type){
  const last=[...aliases(input)].at(-1),b=last?.binding;
  ensure(last&&b?.kind==="struct","expected concrete struct "+input.name);
  const {params,end}=formals(b),{row}=decl(b);
  ensure(row[end]==="{"&&row.at(-1)==="}","expected named fields "+b.name);
  const fields=recordFields(row.slice(end+1,-1),a=>["type_visitable","type_foldable","derive_where","lift"].includes(a[0]));
  function get(key:string){
    const field=fields.get(key);
    ensure(field&&scope.accessible(b!.owner,field.vis),"unknown field "+key);
    return boundType(b!.owner,field.type,params,last!.args);
  }
  return {fields,get,b};
}
export function concreteCall(scope:RecordScope,input:Type,key:string){
  const matches:Type[]=[];
  for(const value of aliases(input)){
    const b=value.binding!;
    for(const owner of new Set([b.owner,...b.owner.implementations(b.name)])){
      for(const {row,start} of owner.source().implementations){
        if(!row.includes(key))continue;
        const g=parametersAt(row,start+1);
        if(row[g.end]!==b.name||!sameBinding(owner.find([b.name]),b))continue;
        const args=parametersAt(row,g.end+1);
        if(row[args.end]!=="{")continue;
        for(const item of members(row,args.end)){
          if(item.row[item.start]!=="fn"||item.row[item.start+1]!==key)continue;
          const f=method(item);
          ensure(f?.receiver&&f.receiver!=="mut"&&f.body&&!f.params.length&&!f.generics.length&&!f.predicates.length&&
            item.attrs.every(a=>metadataAttribute(a))&&scope.accessible(owner,item.vis)&&
            args.params.length===g.params.length&&args.params.every((p,i)=>region(p)===region(g.params[i])&&p.length===(p[0]==="'"?2:1)),
            "unsupported concrete operation "+key);
          matches.push(boundType(owner,f.result,g.params,value.args));
        }
      }
    }
  }
  ensure(matches.length===1,"ambiguous concrete method "+input.name+"."+key);
  return matches[0];
}

export function fromValue(base:Type,target:Type){
  const b=base.binding,d=target.binding;
  ensure(b&&d&&!base.borrow&&!target.borrow&&base.args.length===target.args.length&&
    target.args.every((a,i)=>a.name.startsWith("$")&&equal(a,base.args[i])),"unresolved conversion");
  let count=0;
  for(const owner of new Set([b.owner,d.owner])){
    for(const {row,start} of owner.source().implementations){
      const g=parametersAt(row,start+1);
      if(row[g.end]!=="From"||!owner.prelude("From"))continue;
      const input=parametersAt(row,g.end+1);
      if(row[input.end]!=="for"||row[input.end+1]!==d.name||input.params.length!==1||!input.params[0].includes(b.name))continue;
      const out=parametersAt(row,input.end+2);
      if(row[out.end]!=="{"||!sameBinding(owner.find([d.name]),d))continue;
      const values=target.args;
      if(g.params.length!==values.length||!g.params.every((p,i)=>p.length===2&&p[0]==="'"&&p.join("")===out.params[i]?.join(""))||
        !equal(boundType(owner,input.params[0],g.params,values),base))continue;
      const [a,extra]=members(row,out.end),fn=method(a);
      ensure(!extra&&fn?.name==="from"&&!fn.receiver&&fn.params.length===1&&fn.body?.length&&
        !fn.generics.length&&!fn.predicates.length&&fn.result.join("")==="Self"&&
        equal(boundType(owner,fn.params[0].type,g.params,values),base),"invalid From");
      count++;
    }
  }
  ensure(count===1,"expected unique From implementation "+b.name+" -> "+d.name);
}

// A derive is a traversal in declaration order. In particular a field with
// #[type_visitable(ignore)] cannot be treated like an ordinary child.
export function derivedVisit(b:RecordBinding,external=false){
  const d=decl(b);
  if(!d.attrs.some(a=>a[0]==="derive"&&a.includes("TypeVisitable_Generic")))return false;
  ensure(b.owner.source().uses.some(u=>u[1]==="rustc_type_ir_macros"&&u.includes("TypeVisitable_Generic")&&!u.includes("as"))&&
    (external||!d.row.includes("type_visitable")),"unverified visitor derive");
  return true;
}

export function visitable(value:Type){
  const b=[...aliases(value)].at(-1)?.binding;
  ensure(b,"missing concrete visitor input");
  if(derivedVisit(b,true))return;
  const trait=b.owner.find(["TypeVisitable"]);
  ensure(trait?.kind==="trait"&&trait.owner.local,"missing TypeVisitable");
  const candidates=b.owner.source().implementations.filter(d=>{
    const {row,start}=d,g=parametersAt(row,start+1);
    if(row[g.end]!==trait.name)return false;
    const t=parametersAt(row,g.end+1);
    return row[t.end]==="for"&&row[t.end+1]===b.name&&sameBinding(b.owner.find([b.name]),b)
      &&parametersAt(row,t.end+2).end===row.indexOf("{",start)&&row.includes("visit_with");
  });
  ensure(candidates.length===1,"missing visitor operation "+b.name);
}

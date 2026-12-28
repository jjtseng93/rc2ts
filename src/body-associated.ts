// Resolve a trait's associated types where its parameter is instantiated.
// The implementing type can use other aliases than the declaring crate.
import {ensure,readType} from "./body-inputs";
import {associatedItems,parameters,sameBinding,type Vars} from "./input-shapes";
import {parametersAt,type Row} from "./item-syntax";
import {pathAt} from "./record-fields";
import type {RecordBinding,RecordScope} from "./record-index";
import {decl,equal,formals,members,region,ty,type Type} from "./receiver-types";

export function alias(t:Type,active=new Set<string>()):Type{
  const b=t.binding,args=t.args.map(a=>alias(a,active));
  if(b?.kind!=="type")return {...t,args};
  const key=b.owner.id+"::"+b.name;
  const g=formals(b),{row}=decl(b);
  ensure(!active.has(key)&&g.params.length===args.length&&row[g.end]==="="&&row.at(-1)===";","unresolved alias "+key);
  const env=parameters(g.params);
  for(const [i,p] of g.params.entries())env.types.set(region(p),args[i]);
  const target=readType(b.owner,row.slice(g.end+1,-1),env);
  ensure(!(target.borrow&&t.borrow),"nested alias borrow");
  return alias({...target,borrow:t.borrow??target.borrow},new Set([...active,key]));
}

export function equivalent(a:Type,b:Type){
  return equal(a,b)||equal(alias(a),alias(b));
}

export function findImpl(trait:RecordBinding,value:Type){
  const b=value.binding;
  ensure(b&&!value.borrow,"expected concrete implementation");
  const matches:Array<{owner:RecordScope;env:Vars;row:Row;open:number}>=[];
  for(const owner of new Set([b.owner,trait.owner,...b.owner.children(),...b.owner.implementations(b.name)])){
    for(const item of owner.source().implementations){
      const {row,start}=item,open=row.indexOf("{",start);
      if(open<0||!row.slice(start,open).includes("for")||!row.slice(start,open).includes(b.name))continue;
      const g=parametersAt(row,start+1),p=pathAt(row,g.end);
      if(row[p.end]!=="for"||!sameBinding(owner.find(p.path),trait))continue;
      const r=pathAt(row,p.end+1);
      if(!sameBinding(owner.find(r.path),b))continue;
      const args=parametersAt(row,r.end);
      ensure(args.end===open&&args.params.length===value.args.length&&args.params.length===g.params.length&&
        args.params.every((p,i)=>p.join(" ")===g.params[i].join(" ")&&p.length===(p[0]==="'"?2:1)),"non-uniform implementation");
      const env=parameters(g.params);
      for(const [i,arg] of args.params.entries())env.types.set(region(arg),value.args[i]);
      env.types.set("Self",value);
      matches.push({owner,env,row,open});
    }
  }
  ensure(matches.length===1,"expected unique "+trait.name+" for "+b.name);
  return matches[0];
}

export function bindTrait(b:RecordBinding,values:Type[],observed:Map<string,Set<string>>){
  const g=formals(b),env=parameters(g.params);
  ensure(g.params.length===values.length,"trait arity");
  for(const [i,p] of g.params.entries()){
    const value=values[i],key=region(p);
    env.types.set(key,value);
    ensure((p[0]==="'")===value.name.startsWith("$"),"trait argument kind");
    if(p.length===(p[0]==="'"?2:1))continue;
    const path=pathAt(p,2),trait=b.owner.find(path.path);
    ensure(p[1]===":"&&path.end===p.length&&trait?.kind==="trait"&&trait.owner.local&&
      !formals(trait).params.length,"unsupported trait bound "+p.join(""));
    const found=findImpl(trait,value);
    const bindings=new Map<string,Type>();
    const needed=observed.get(key)??new Set<string>();
    for(const item of members(found.row,found.open)){
      const {row,start}=item,name=row[start+1];
      if(row[start]!=="type"||!needed.has(name))continue;
      ensure(associatedItems(trait).has(name)&&row[start+2]==="="&&row.at(-1)===";"&&
        !bindings.has(name),"invalid associated type "+key+"::"+name);
      bindings.set(name,readType(found.owner,row.slice(start+3,-1),found.env));
    }
    ensure(bindings.size===needed.size,"missing associated type");
    env.bounds.set(key,{trait,args:[],bindings});
  }
  return env;
}

export function observeTrait(b:RecordBinding,types:Row[]){
  const g=formals(b),env=parameters(g.params),observed=new Map<string,Set<string>>();
  for(const [i,p] of g.params.entries()){
    if(p[1]!==":")continue;
    const path=pathAt(p,2),trait=b.owner.find(path.path),key=region(g.params[i]);
    ensure(path.end===p.length&&trait?.kind==="trait","unsupported bound");
    env.bounds.set(key,{trait,args:[],bindings:new Map()});
    const keys=new Set<string>();
    for(const row of types)for(let j=0;j<row.length;j++)if(row[j]===key&&row[j+1]==="::")keys.add(row[j+2]);
    observed.set(key,keys);
  }
  env.types.set("Self",ty("Self"));
  return {env,observed};
}

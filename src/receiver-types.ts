// Type identities for a call through a borrowed record. Keep lifetime
// arguments in the TS signatures. They do not become runtime parameters.
import {close,functionHeader,genericBindings,parameter,parametersAt,parts,type Row} from "./item-syntax";
import {memberName,typeName,pathAt} from "./record-fields";
import {attributes,declaration,type Declaration,type RecordBinding,type RecordScope} from "./record-index";
import {groupEnd,itemEnd} from "./rust";
import {visibility} from "./use";

export type Type={name:string;args:Type[];binding?:RecordBinding;copy?:boolean;additional?:Type[];borrow?:"shared"|"mut"};
export type Scope=Map<string,Type>;
export const ty=(name:string,args:Type[]=[],binding?:RecordBinding):Type=>({name,args,binding});
export const types=(args:string[])=>args.length?"<"+args.join(", ")+">":"";
export const region=(r:Row)=>r[0]==="'"?"$"+r[1]:r[0];
export const scalar=(n:string)=>/^(?:bool|[ui](?:8|16|32|64|size))$/.test(n);
export function subst(t:Type,vars:Scope):Type{
  if(!t.binding&&vars.has(t.name)){
    const value=vars.get(t.name)!;
    return {...value,borrow:t.borrow??value.borrow};
  }
  return {...t,args:t.args.map(a=>subst(a,vars))};
}

export function equal(a:Type,b:Type):boolean{
  return (a.binding||b.binding?a.binding?.owner===b.binding?.owner&&a.binding?.name===b.binding?.name:a.name===b.name)
    &&a.copy===b.copy&&a.borrow===b.borrow&&a.args.length===b.args.length&&a.args.every((x,i)=>equal(x,b.args[i]));
}

export function decl(b:RecordBinding){
  const d=b.owner.source().items.get(b.name)??b.expandedDeclaration;
  if(!d||d.row[d.start]!==b.kind)throw SyntaxError("unavailable type declaration "+b.name);
  return d;
}
export function formals(b:RecordBinding){
  const {row,start}=b.expandedRecord??decl(b);
  return parametersAt(row,start+2);
}
export function bind(params:Row[],args?:Type[],outer?:Scope){
  genericBindings(params);
  const locals:Scope=new Map(outer);
  if(args&&args.length!==params.length)throw SyntaxError("generic arity");
  for(const [i,r] of params.entries()){
    const id=region(r);
    if(locals.has(id))throw SyntaxError("duplicate type parameter "+id);
    locals.set(id,args?args[i]:ty(id));
  }
  return locals;
}

export function resolve(s:RecordScope,row:Row,locals:Scope):Type{
  if(!row.length)return ty("()");
  if(row[0]==="&"){
    let i=1;
    if(row[i]==="'"){resolve(s,row.slice(i,i+2),locals);i+=2;}
    const mut=row[i]==="mut",t=resolve(s,row.slice(i+Number(mut)),locals);
    if(t.borrow||t.name==="()")throw SyntaxError("unsupported reference");
    return {...t,borrow:mut?"mut":"shared"};
  }
  if(row.length===2&&row[0]==="'"){
    if(row[1]==="_")return ty("$_");
    const v=locals.get(region(row));
    if(v)return v;
    throw SyntaxError("unknown lifetime "+row[1]);
  }
  if(row.length===1){
    const item=locals.get(row[0]);
    if(item)return item;
    if(scalar(row[0])&&s.primitive(row[0]))return ty(row[0]);
  }
  const q=pathAt(row),a=parametersAt(row,q.end);
  if(!q.path.length||a.end!==row.length||locals.has(q.path[0]))throw SyntaxError("unresolved type "+row.join(" "));
  const args=a.params.map(r=>resolve(s,r,locals));
  if(q.path.join("")==="Option"&&args.length===1&&s.prelude("Option"))return ty("Option",args);
  const b=s.find(q.path);
  if(!b||!["struct","enum","trait"].includes(b.kind))throw SyntaxError("unverified type "+q.path.join("::"));
  const params=b.indexType?[]:formals(b).params;
  if(params.length!==args.length||params.some((r,i)=>(r[0]==="'")!==args[i].name.startsWith("$")))
    throw SyntaxError("generic arguments for "+b.name);
  return ty(typeName(q.path.at(-1)!),args,b);
}

export function render(t:Type,use:(b:RecordBinding,id:string)=>string):string{
  if(!t.binding){
    if(t.name==="()")return "void";
    if(t.name==="$_")return "unknown";
    if(t.name==="bool")return "boolean";
    if(scalar(t.name))return t.name.endsWith("64")?"bigint":"number";
    if(t.name==="Option")return render(t.args[0],use)+" | null";
    return t.name;
  }
  return use(t.binding,t.name)+types(t.args.map(p=>render(p,use)));
}

export function* members(row:Row,start:number){
  if(row[start]!=="{"||groupEnd(row,start)!==row.length)throw SyntaxError("expected item body");
  for(let i=start+1;i<row.length-1;){
    const k=visibility(row,attributes(row,i).end).end;
    const end=itemEnd(row,k);
    if(end<=k||end>=row.length)throw SyntaxError("invalid associated declaration");
    yield declaration(row.slice(i,end));
    i=end;
  }
}

export function method(d:Declaration,allowIgnored=false,bindings=false,ownedReceiver=false){
  const {row,start}=d;
  const i=start+Number(row[start]==="const");
  const h=functionHeader(row,i);
  if(!h)return;
  let first=h.params[0]?.join(" ");
  const explicit=bindings&&h.params[0]?.[0]==="&"&&h.params[0][1]==="'"&&
    ["self","mut self"].includes(h.params[0].slice(3).join(" "))?h.params[0][2]:undefined;
  if(explicit)first="& "+h.params[0].slice(3).join(" ");
  const receiver=first==="self"||ownedReceiver&&first==="mut self"?"value":first==="& self"?"shared":first==="& mut self"?"mut":undefined;
  const params=h.params.slice(Number(!!receiver)).map(r=>{
    const p=parameter(r);
    if(!p||p.mutable&&!bindings)throw SyntaxError("unsupported parameter "+r.join(" "));
    return {name:allowIgnored&&p.name==="_"?"_":memberName(p.name),type:p.type,mutable:p.mutable};
  });
  return {...h,receiver,receiverLifetime:explicit,params,decl:d,body:row[h.body]===";"?undefined:row.slice(h.body+1,-1),
    signature:row.slice(0,h.body).join(" ")+";"};
}
export type Method=NonNullable<ReturnType<typeof method>>;

// A where clause is a set of requirements. Keep Rust's source order in
// the TS intersection, and compare traits by original owner after binding.
export function boundTraits(t:Type){
  const {copy,additional,...first}=t;
  return [first,...additional??[]];
}
export function satisfies(actual:Type,required:Type,vars:Scope){
  if(required.copy&&!actual.copy)return false;
  const available=boundTraits(actual);
  return boundTraits(required).every(item=>{
    const bound=subst(item,vars);
    return available.some(t=>equal(bound,t));
  });
}
export function constraints(s:RecordScope,rows:Row[],locals:Scope,multiple=false){
  const result=new Map<string,Type>();
  for(const row of rows){
    if(!locals.has(row[0])||row[1]!==":"||result.has(row[0]))throw SyntaxError("invalid where predicate");
    const traits:Type[]=[];
    let copied=false,start=2;
    for(let i=start;i<=row.length;i++){
      if(row[i]==="<"){i=close(row,i);continue;}
      if(["(","[","{"].includes(row[i])){i=groupEnd(row,i)-1;continue;}
      if(i!==row.length&&row[i]!=="+")continue;
      const part=row.slice(start,i);
      start=i+1;
      if(part.length===1&&part[0]==="Copy"&&s.prelude("Copy")){
        if(copied)throw SyntaxError("duplicate Copy");
        copied=true;
        continue;
      }
      const trait=resolve(s,part,locals);
      if(trait.binding?.kind!=="trait"||trait.borrow||traits.some(t=>equal(t,trait)))
        throw SyntaxError("unsupported trait bound");
      traits.push(trait);
    }
    if(!traits.length||!multiple&&traits.length>1)throw SyntaxError("unsupported trait constraints");
    result.set(row[0],{...traits[0],copy:copied,additional:traits.slice(1)});
  }
  return result;
}

export function wherePredicates(row:Row,start:number){
  const end=row.indexOf("{",start);
  if(end===-1||start!==end&&row[start]!=="where")throw SyntaxError("expected trait bounds");
  return {end,rows:parts(row.slice(start+1,end))};
}

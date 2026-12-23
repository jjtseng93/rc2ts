// Specialize a method whose concrete borrowed argument is constrained
// by a trait, including a lifetime-dependent associated result. Both
// sides are resolved in their original scopes before emitting a call.
import {groupEnd} from "./rust";
import {parts,parametersAt} from "./item-syntax";
import {pathAt,recordFields,typeName} from "./record-fields";
import type {RecordBinding,RecordScope} from "./record-index";
import {equal,formals,type Scope,members,decl,ty,type Type,type Method} from "./receiver-types";
import {inputType,sameBinding,plain,parameters,recordVars,substitute,type Vars} from "./input-shapes";

function traitImpl(trait:RecordBinding,b:RecordBinding){
  const matches=[];
  for(const scope of new Set([trait.owner,b.owner,...b.owner.implementations(b.name)])){
    for(const d of scope.source().implementations){
      const {row,start}=d;
      if(!row.includes(trait.name)||!row.includes(b.name)||row[start+1]==="<")continue;
      const left=pathAt(row,start+1);
      if(row[left.end]!=="for"||!sameBinding(scope.find(left.path),trait))continue;
      const right=pathAt(row,left.end+1);
      if(row[right.end]!=="{"||!sameBinding(scope.find(right.path),b))continue;
      if(d.attrs.length||d.vis)throw SyntaxError("unsupported argument implementation");
      matches.push({scope,items:[...members(row,right.end)]});
    }
  }
  if(matches.length!==1)throw SyntaxError("unverified trait for concrete input "+b.name);
  return matches[0];
}

export function projectedInput(scope:RecordScope,fn:Method,vars:Vars,values:Type[]){
  const region=fn.generics[0],arg=fn.generics[1],bound=fn.predicates[0];
  if(fn.result[0]!=="Option"||fn.generics.length!==2||region[0]!=="'"||region.length!==2||arg.length!==1||
     fn.predicates.length!==1||bound[0]!==arg[0]||bound[1]!==":"||fn.params.length!==values.length)return;
  const path=pathAt(bound,2),trait=scope.find(path.path);
  if(path.end!==bound.length||!trait?.owner.local||trait.kind!=="trait"||formals(trait).params.length)return;
  const pattern=["&",...region,arg[0]].join(" ");
  const index=fn.params.findIndex(p=>p.type.join(" ")===pattern);
  if(index<0)return;
  const x=values[index],b=x.binding;
  if(x.borrow!=="shared"||!b||!b.owner.local||x.args.length)return;
  const implementation=traitImpl(trait,b),env=parameters(fn.generics,vars);
  env.types.set(arg[0],plain(x));
  const args=fn.params.map(p=>inputType(scope,p.type,env));
  if(args.some((a,i)=>!equal(a,values[i])&&!(a.name==="Option"&&!a.binding&&values[i].name==="$None")))throw SyntaxError("incompatible method input");
  const row=fn.result;
  if(row[0]!=="Option"||!scope.prelude(row[0]))throw SyntaxError("expected optional method output");
  const group=parametersAt(row,1);
  if(group.end!==row.length||group.params.length!==1)throw SyntaxError("invalid optional result");
  const inner=group.params[0];
  if(inner[0]!==arg[0])return {args,result:inputType(scope,row,env)};
  if(inner.length<4||inner[1]!=="::"||inner.slice(3).join("")!=="<"+region.join("")+">")
    throw SyntaxError("unverified output lifetime "+fn.name);
  const name=typeName(inner[2]),d=decl(trait);
  const assoc=([...members(d.row,formals(trait).end)]).filter(m=>m.row[m.start]==="type"&&m.row[m.start+1]===name);
  const slots=implementation.items.filter(m=>m.row[m.start]==="type"&&m.row[m.start+1]===name);
  if(assoc.length!==1||slots.length!==1)throw SyntaxError("unknown associated result "+name);
  const header=assoc[0].row.slice(assoc[0].start+2),slot=slots[0].row.slice(slots[0].start+2);
  const t=parametersAt(header,0),s=parametersAt(slot,0);
  if([s,t].some(x=>x.params.length!==1||x.params[0].length!==2||x.params[0][0]!=="'")||
    ![";","whereSelf:"+t.params[0].join("")+";"].includes(header.slice(t.end).join(""))||
    slot[s.end]!=="="||slot.at(-1)!==";")throw SyntaxError("invalid associated result");
  const value=slot.slice(s.end+1,-1);
  if(value[0]==="("&&groupEnd(value,0)===value.length){
    const pair=parts(value.slice(1,-1));
    const borrow="&"+s.params[0].join("");
    if(pair.length!==2||pair[0].length!==1||pair[1].slice(0,3).join("")!==borrow)
      throw SyntaxError("expected a value and a borrowed projection");
    const fields=pair.map(row=>inputType(implementation.scope,row,parameters(s.params)));
    if(fields.some(t=>!t.binding||t.args.length)||fields[0].borrow||fields[1].borrow!=="shared")
      throw SyntaxError("invalid associated tuple");
    return {args,result:ty("Option",[ty("(,)",fields)])};
  }
  if(value.slice(0,3).join("")!=="&"+s.params[0].join(""))
    throw SyntaxError("return reference does not borrow the input");
  const result=inputType(implementation.scope,value,parameters(s.params));
  return {args,result:ty("Option",[result])};
}
// A borrowed field &'a Record<'b> implies 'b: 'a. Follow named, owned
// records and substitute their original lifetimes, never equating two '_.
function implied(self:Type,longer:string,shorter:string,seen=new Set<string>()):boolean{
  const b=self.binding;
  if(!b||b.kind!=="struct"||self.borrow)return false;
  const id=b.owner.id+"::"+b.name;
  if(seen.has(id))return false;
  const {row,open,vars}=recordVars(b);
  if(row[open]!=="{"||self.args.length!==vars.types.size)return false;
  const map:Scope=new Map([...vars.types.keys()].map((name,i)=>[name,self.args[i]]));
  for(const r of parts(row.slice(open+1,-1))){
    if(!r.includes("'"))continue;
    try{
      const f=[...recordFields(r).values()][0],t=inputType(b.owner,f.type,vars);
      const value=substitute(t,map,vars);
      if(value.borrow){
        if(f.type[1]==="'"&&map.get("$"+f.type[2])?.name===shorter&&value.binding?.kind==="struct"&&
          value.args.some(x=>x.name===longer))return true;
      }
      if(value.args.some(x=>x.name===longer)&&value.args.some(x=>x.name===shorter)&&
        implied(plain(value),longer,shorter,new Set([...seen,id])))return true;
    }catch{continue;} // Other fields supply no proof.
  }
  return false;
}
export function impliedBounds(self:Type,vars:Vars,map:Scope){
  const outlives=new Map(vars.outlives);
  for(const [longer,shorter] of outlives)
    if(map.get(longer)?.name==="$_"&&map.get(shorter)?.name==="$_"&&implied(self,longer,shorter))
      outlives.delete(longer);
  return {...vars,outlives};
}

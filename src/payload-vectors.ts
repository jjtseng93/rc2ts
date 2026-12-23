// Infer the element and capacity from a checked consuming constructor.
// The vector is built with straight-line pushes, then moved exactly once.
import type {Calls} from "./receiver-calls";
import {groupEnd} from "./rust";
import {parts,type Row} from "./item-syntax";
import {statementEnd} from "./receiver-control";
import {id} from "./receiver-inputs";
import type {RecordBinding} from "./record-index";
import {type Type,ty} from "./receiver-types";

export function arrayVector(b:RecordBinding){
  const path=b.external??(!b.owner.local?id(b):"");
  return path==="arrayvec::ArrayVec"||path==="arrayvec::arrayvec::ArrayVec";
}

function consumed(c:Calls,row:Row,name:string,start:number):Type{
  let i=start;
  while(row[i]===name&&row[i+1]==="."&&row[i+2]==="push"&&row[i+3]==="("){
    const next=groupEnd(row,i+3);
    if(row[next]!==";"||row.slice(i+4,next).includes(name))throw SyntaxError("invalid vector mutation");
    i=next+1;
  }
  const end=statementEnd(row,i);
  if(end<0||row.slice(i).filter(t=>t===name).length!==1)throw SyntaxError("ambiguous vector use");
  for(;i<end;i++){
    if(row[i+1]!=="::"||row[i+3]!=="("||c.locals.has(row[i]))continue;
    const b=c.graph.ctx.scope.find([row[i]]),model=b&&c.graph.factories.models.get(id(b));
    const ctor=model?.constructors.get(row[i+2]);
    if(!ctor)continue;
    const args=parts(row.slice(i+4,groupEnd(row,i+3)-1),true);
    const index=args.findIndex(r=>r.length===1&&r[0]===name);
    const t=ctor.params[index];
    if(t&&!t.binding&&t.name==="ArrayVec"&&t.args.length===2&&!t.borrow)return t;
  }
  throw SyntaxError("undetermined vector capacity");
}
export function vectorBinding(c:Calls,row:Row,name:string,start:number,end:number){
  const token=row[start];
  if(row.slice(start+1,end).join("")!=="::new()"||c.locals.has(token))return;
  const b=c.graph.ctx.scope.find([token]);
  if(!b||!arrayVector(b))return;
  const g=c.graph,p=g.caller;
  const type=consumed(c,row,name,end+1);
  p.nativeUses.set(token,b);
  p.compat.add(token);
  if(token!=="ArrayVec")p.aliases.set(token,"ArrayVec");
  const [item,limit]=type.args,element=g.text(p,item);
  const text="new "+token+"<"+element+", "+limit.name+">("+limit.name+")";
  return {type,text};
}

export function vectorPush(c:Calls,row:Row){
  const v=c.locals.get(row[0]);
  if(!v||v.type.name!=="ArrayVec"||v.type.binding||v.type.borrow||row[1]!=="."||row[2]!=="push")return;
  if(row[3]!=="("||groupEnd(row,3)!==row.length)throw SyntaxError("invalid vector operation");
  const args=parts(row.slice(4,-1),true);
  if(args.length!==1)throw SyntaxError("expected one vector element");
  const type=v.type.args[0],arg=c.expr(args[0],type);
  c.match(arg.type,type);
  if(!c.copy(type))throw SyntaxError("unsupported vector element move");
  return {text:v.text+".push("+arg.text+")",type:ty("()")};
}

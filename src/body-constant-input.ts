// An imported scalar constant has no callable ABI or hidden storage.
// Check its literal in the declaring Rust scope. A standalone projection
// can only supply that exact export, never the whole defining module.
import type {BodyInference} from "./body-inference";
import {bodyDeclaration} from "./body-declarations";
import {attributes,declaration,type RecordBinding,type RecordScope,type RecordIndex,type Declaration} from "./record-index";
import {ensure} from "./body-inputs";
import {rustLiteral} from "./body-operators";
import {big,ident,primitive,same,type Term} from "./body-values";
import {exportsValue} from "./body-providers";
import {sameBinding} from "./input-shapes";
import {metadataAttribute} from "./item-attributes";
import {groupEnd,identifierName,itemEnd,rustTokens} from "./rust";
import {visibility} from "./use";
import {similarity} from "./similarity";

const entries=new WeakMap<RecordScope,Map<string,Declaration>>();
function constants(scope:RecordScope){
  const prior=entries.get(scope);
  if(prior)return prior;
  const rows=new Map<string,Declaration>(),t=scope.source().tokens;
  for(let i=0;i<t.length;){
    if(t[i]==="#"&&t[i+1]==="!"){i=groupEnd(t,i+2);continue;}
    if(t[i]===";"){i++;continue;}
    const at=visibility(t,attributes(t,i).end).end,end=itemEnd(t,at);
    ensure(end>i,"invalid constant boundary");
    if(t[at]==="const"&&t[at+2]===":"&&t[at+1]!=="_"){
      const key=identifierName(t[at+1]);
      ensure(!rows.has(key),"duplicate constant "+key);
      rows.set(key,declaration(t.slice(i,end)));
    }
    i=end;
  }
  entries.set(scope,rows);
  return rows;
}
export type ConstantInput={type:Term;host:string;literal:string;source:string};
export function scalarInput(infer:BodyInference,b:RecordBinding):ConstantInput|undefined{
  const {owner,name}=b;
  if(b.kind!=="const"||!owner.local||owner===infer.scope||b.foreignItem)return;
  const entry=constants(owner).get(name);
  if(!entry)return;
  const item=bodyDeclaration(entry);
  ensure(item.kind==="const"&&item.name===name&&item.vis&&infer.scope.accessible(owner,item.vis)&&
    sameBinding(owner.find([name]),b)&&!item.modifiers.length&&item.attrs.every(a=>metadataAttribute(a)),
    "unverified input constant "+name);
  const negative=item.init?.kind==="unary"&&item.init.op==="-";
  const init=item.init?.kind==="unary"&&negative?item.init.value:item.init;
  if(init?.kind!=="literal")return;
  const type=infer.resolve(item.type,new Map(),owner);
  ensure(!type.binding&&!type.parameter&&!type.def&&!type.container&&!type.args.length&&!type.pointee&&
    primitive(type.name)&&(type.name==="str"?type.borrow==="shared":!type.borrow),
    "unsupported scalar constant type "+name);
  const literal=rustLiteral(init.token,type,negative);
  ensure(same(literal.type,type)&&literal.type.borrow===type.borrow,"mismatched scalar constant "+name);
  const host=type.name==="bool"?"boolean":type.name==="str"||type.name==="char"?"string":big(type.name)?"bigint":"number";
  return {type,host,literal:literal.ts,source:item.row.join(" ")};
}

function matchingExport(code:string,name:string,c:ConstantInput){
  if(!exportsValue(code,name))return false;
  const t=rustTokens(code),literal=rustTokens(c.literal);
  for(let i=0;i<t.length;i++){
    if(["(","[","{"].includes(t[i])){i=groupEnd(t,i)-1;continue;}
    if(t[i]!=="export"||t[i+1]!=="const"||t[i+2]!==name)continue;
    let j=i+3;
    if(t[j]===":"&&(t[j+1]===c.host||t[j+1]===c.type.name))j+=2;
    return t[j]==="="&&literal.every((v,k)=>v===t[j+k+1])&&t[j+literal.length+1]===";";
  }
  return false;
}

export function constantProvider(ctx:RecordIndex,b:RecordBinding,c:ConstantInput,code:string|undefined,namespace?:string){
  const name=ident(b.name);
  if(code!==undefined){
    ensure(matchingExport(code,name,c),"incompatible constant provider "+name);
    return ctx.link(b.owner);
  }
  ensure(!namespace&&ctx.verifyValueExport&&b.owner===b.via&&b.owner.file!==ctx.scope.file&&
    !b.owner.inlineParent()&&b.owner.source().items.size>0,"unavailable constant provider "+name);
  const content="export const "+name+": "+c.host+" = "+c.literal+";\n";
  ensure(similarity(c.source,content)>=.6,"constant provider below similarity threshold "+name);
  return ctx.provide(b.owner,"const."+name,content);
}

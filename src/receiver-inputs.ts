// Public operations supplied by the caller. A method signature is a type
// projection, never a generated implementation of the provider's body.
import {parametersAt,parts,type Row} from "./item-syntax";
import {recordFields,typeName} from "./record-fields";
import {type RecordBinding} from "./record-index";
import {visibility} from "./use";
import {groupEnd} from "./rust";
import {bind,constraints,decl,equal,formals,members,method,region,resolve,scalar,ty,
  type Type,type Scope,type Method} from "./receiver-types";

export type Operation={fn:Method;params:Type[];result:Type;bounds:Map<string,Type>;into?:Type[]};
export type Input={
  b:RecordBinding;params:Row[];inherited:boolean;fields:Map<string,{type:Type;row:Row}>;
  ops:Map<string,Operation>;base?:Type;
};
export function id(b:RecordBinding){return b.owner.id+"::"+b.name;}

export function* implementations(b:RecordBinding){
  const {params}=formals(b);
  for(const {row,start} of b.owner.source().implementations){
    const a=parametersAt(row,start+1);
    if(a.params.length!==params.length||a.params.some((r,i)=>region(r)!==region(params[i])))continue;
    const open=row.indexOf("{",a.end);
    if(open<0||row[open-1]===",")continue;
    const x=row.indexOf("for",a.end),target=x>0&&x<open?x+1:a.end;
    if(row[target]!==b.name)continue;
    const own=parametersAt(row,target+1);
    if(own.end!==open||own.params.length!==params.length||
       own.params.some((r,i)=>r.join("")!==params[i].slice(0,r[0]==="'"?2:1).join("")))continue;
    yield {row,open,trait:row.slice(a.end,target===a.end?a.end:target-1),params:a.params};
  }
}

function fieldAt(t:Type,key:string){
  const b=t.binding;
  if(!b||b.kind!=="struct")throw SyntaxError("invalid dereference field");
  const {params,end}=formals(b),{row}=decl(b),locals=bind(params,t.args);
  const contents=row.slice(end+1,groupEnd(row,end)-1);
  if(row[end]==="("){
    const slot=parts(contents)[Number(key)];
    if(!slot||!/^(0|[1-9]\d*)$/.test(key)||visibility(slot,0).scope!=="pub")throw SyntaxError("invalid tuple field");
    return resolve(b.owner,slot.slice(1),locals);
  }
  const f=recordFields(contents).get(key);
  if(!f||f.vis!=="pub")throw SyntaxError("invalid named field "+key);
  return resolve(b.owner,f.type,locals);
}

// Check Deref::Target and the complete chain of ordinary fields. Only a
// shared borrow can provide access to these inherited members.
function borrowedBase(b:RecordBinding){
  let result:Type|undefined;
  for(const {row,open,trait,params} of implementations(b)){
    if(trait.join("")!=="Deref")continue;
    const external=b.owner.find(trait)?.external;
    if(!external||!/^(?:std|core)::ops::(?:deref::)?Deref$/.test(external))
      throw SyntaxError("unverified Deref import");
    const [item,fn,...other]=members(row,open);
    if(!item||!fn||other.length||result||item.row.slice(0,4).join(" ")!=="type Target = &")
      throw SyntaxError("unsupported Deref implementation");
    const locals=bind(params),target=resolve(b.owner,item.row.slice(3,-1),locals);
    const h=method(fn);
    const returns=h?.result[0]==="&&"?["&","&",...h.result.slice(1)]:h?.result;
    if(!h?.body||h.name!=="deref"||h.receiver!=="shared"||h.params.length||h.generics.length||
       h.predicates.length||returns?.[0]!=="&"||!equal(resolve(b.owner,returns.slice(1),locals),target)||
       h.body[0]!=="&"||h.body[1]!=="self"||h.body.length<4||target.borrow!=="shared"||!target.binding)
      throw SyntaxError("unsupported Deref signature");
    let field=ty(b.name,[...locals.values()],b);
    for(let i=2;i<h.body.length;i+=2){
      if(h.body[i]!==".")throw SyntaxError("expected a dereference field");
      field=fieldAt(field,h.body[i+1]);
    }
    if(!equal(field,target))throw SyntaxError("wrong Deref target");
    result={...target,borrow:undefined};
  }
  return result;
}

function publicScalarTuple(t:Type){
  const b=t.binding;
  if(b?.kind!=="struct"||t.args.length||!b.owner.local)return false;
  const {row}=decl(b),{end}=formals(b);
  return row[end]==="("&&groupEnd(row,end)===end+4&&row[end+1]==="pub"&&scalar(row[end+2])&&b.owner.primitive(row[end+2]);
}
function operation(b:RecordBinding,fn:Method,locals:Scope):Operation|undefined{
  if(!fn.receiver||!fn.body||fn.params.length>1||
      fn.result.length&&(fn.result.length!==1||!scalar(fn.result[0])))return;
  const vars=bind(fn.generics,undefined,locals);
  const result=resolve(b.owner,fn.result,vars);
  const params=fn.params.map(p=>resolve(b.owner,p.type,vars));
  const bounds=constraints(b.owner,fn.predicates,vars);
  if(fn.generics.length){
    if(fn.generics.length!==1||fn.generics[0].length!==1||bounds.size!==1||params.length!==1||
       params[0].name!==fn.generics[0][0]||params[0].borrow!=="shared"||
       ![...bounds.values()][0].args.some(t=>t.name===params[0].name))return;
  }else if(bounds.size||params.some(t=>t.borrow||!(scalar(t.name)||publicScalarTuple(t)||t.name==="Option"&&
           t.args[0].binding?.kind==="struct"&&!t.args[0].args.length)))return;
  return {fn,params,result,bounds};
}

function operations(b:RecordBinding,locals:Scope){
  const ops=new Map<string,Operation>();
  for(const {row,open,trait,params} of implementations(b)){
    if(trait.length)continue;
    if(params.some((r,i)=>r.join("")!==formals(b).params[i].join("")))continue;
    for(const d of members(row,open)){
      if(d.vis!=="pub")continue;
      let op:Operation|undefined;
      try{
        const fn=method(d);
        op=fn&&operation(b,fn,locals);
      }catch{continue;}
      if(!op)continue;
      if(ops.has(op.fn.name))throw SyntaxError("ambiguous method "+op.fn.name);
      ops.set(op.fn.name,op);
    }
  }
  return ops;
}

export function inputShapes(){
  const shapes=new Map<string,Input>();
  function visit(b:RecordBinding,deref=false){
    if(shapes.has(id(b)))return;
    if(b.kind!=="struct"||!b.owner.local)throw SyntaxError("unsupported receiver "+b.name);
    const {row}=decl(b),{params,end}=formals(b);
    if(row[end]!=="{"||groupEnd(row,end)!==row.length)throw SyntaxError("unsupported input structure "+b.name);
    const vars=bind(params),ops=operations(b,vars);
    const fields:Input["fields"]=new Map();
    const base=borrowedBase(b);
    const info:Input={b,params,inherited:deref,ops,fields,base};
    shapes.set(id(b),info);
    for(const rowPart of parts(row.slice(end+1,-1))){
      const {scope:vis,end:i}=visibility(rowPart,0);
      if(vis!=="pub"||rowPart[i+1]!==":")continue;
      const name=typeName(rowPart[i]);
      const data=rowPart.slice(i+2);
      // Scalar and generic public fields can be used directly. Preserve
      // the underlying data fields exposed via a verified Deref as well.
      const generic=!deref&&data.some(v=>vars.has(v));
      if(!generic&&!deref&&!(data.length===1&&scalar(data[0])))continue;
      const t=resolve(b.owner,data,vars);
      if(t.borrow)continue;
      if(t.binding&&t.binding.kind==="struct"&&(generic||
         t.binding.owner===b.owner&&!t.args.length&&decl(t.binding).row[formals(t.binding).end]==="{"&&
         operations(t.binding,new Map()).size))visit(t.binding);
      fields.set(name,{type:t,row:rowPart});
    }
    if(base)visit(base.binding!,true);
    if(!ops.size&&!fields.size&&!base)throw SyntaxError("empty receiver shape "+b.name);
  }
  return {visit,shapes};
}

// Project the static operations of a bound whose first parameter carries
// Self. The receiver stays explicit. The caller's generic bound uses the
// resulting interface and the original argument order.
export function boundOperations(b:RecordBinding,shapes:Map<string,Input>){
  const {row}=decl(b),{params,end}=formals(b);
  const locals=bind(params),open=row.indexOf("{",end);
  locals.set("Self",ty("this"));
  const items:Operation[]=[];
  for(const d of members(row,open)){
    const m=method(d);
    if(!m||m.body||m.receiver||m.generics.length||m.predicates.length||!m.result.length||
       !m.params[0]?.type.includes("Self"))continue;
    const args=m.params.map(p=>resolve(b.owner,p.type,locals));
    if(!args[0]?.binding||!shapes.has(id(args[0].binding))||
       args.slice(1).some(t=>t.borrow&&(!locals.has(t.name)||t.borrow!=="shared")))continue;
    items.push({fn:m,params:args,result:resolve(b.owner,m.result,locals),bounds:new Map()});
  }
  if(!items.length)throw SyntaxError("no verified receiver operations on "+b.name);
  return {params,items};
}

// A borrowed Rust receiver can expose a field or shared method through
// several Deref implementations. Follow only transparent borrows of
// actual fields. A computed dereference requires a translated method.
import {parametersAt,parts} from "./item-syntax";
import {recordFields} from "./record-fields";
import {shape} from "./record-repetitions";
import type {RecordScope} from "./record-index";
import {equal,members,type Type} from "./receiver-types";
import {inputType,parameters,recordVars,substitute,substitutions,type Vars} from "./input-shapes";
import {readField,lookupOperation} from "./input-operations";
import type {InputContracts} from "./input-contracts";
import {readDirective,type Directives} from "./use";

function deref(receiver:Type,vars:Vars){
  const b=receiver.binding;
  if(!b||b.kind!=="struct"||receiver.args.some(t=>!t.name.startsWith("$")))return;
  const owner=b.owner,{uses,implementations}=owner.source();
  const impls=implementations.flatMap(d=>{
    const r=d.row.slice(d.start),at=r.indexOf("for"),open=r.indexOf("{");
    if(at<1||at>open||r[at-1]!=="Deref"||r[at+1]!==b.name)return [];
    const g=parametersAt(r,1),params=parametersAt(r,at+2);
    if(g.end!==at-1||params.end!==open||g.params.length!==receiver.args.length||
      params.params.length!==g.params.length||params.params.some((p,i)=>p.length!==2||p[0]!=="'"||
        g.params[i][0]!=="'"||p[1]!==g.params[i][1]))throw SyntaxError("specialized Deref");
    return [r.slice(open+1,-1)];
  });
  if(impls.length!==1||!uses.some(row=>{
    const d:Directives={uses:[],modules:[]};
    return readDirective(row,0,d)===row.length&&d.uses.some(u=>u.local==="Deref"&&
      ["std::ops::Deref","core::ops::Deref"].includes(u.path.join("::")));
  }))return;
  const row=impls[0],end=row.indexOf(";");
  if(row.slice(0,3).join(" ")!=="type Target ="||end<4)return;
  const f=row.slice(end+1+(row.slice(end+1,end+5).join("")==="#[inline]"?4:0));
  const borrowed=shape(f,"fn deref(&self)->&Self::Target { self.@field }");
  const access=borrowed??shape(f,"fn deref(&self)->&Self::Target { &self.@field }")??
    shape(f,"fn deref(&self)->&@target { &self.@field }");
  if(!access)return;
  const field=readField(owner,receiver,access.field,vars).actual;
  const target=inputType(owner,row.slice(3,end),recordVars(b).vars);
  if(!!borrowed!==!!field.borrow||access.target&&access.target!==target.name||
    !equal({...field,borrow:undefined},substitute(target,substitutions(receiver,vars),vars)))
    throw SyntaxError("invalid Deref target");
  return {...field,borrow:"shared" as const};
}

export function fieldAccess(from:RecordScope,receiver:Type,key:string,vars:Vars){
  const b=receiver.binding;
  if(!b||b.kind!=="struct")return readField(from,receiver,key,vars);
  let base=receiver;
  const visited=new Set<string>();
  for(;;){
    const source=base.binding!,input=recordVars(source);
    if(visited.has(source.owner.id+"::"+source.name))throw SyntaxError("cyclic Deref");
    visited.add(source.owner.id+"::"+source.name);
    if(parts(input.row.slice(input.open+1,-1)).some(r=>r.includes(key)&&recordFields(r).has(key))){
      const field=readField(from,base,key,vars);
      if(base===receiver)return field;
      if(receiver.args.some(t=>t.name!=="$_"))throw SyntaxError("specialized dereferenced input");
      return {...field,b,declared:field.actual};
    }
    const next=deref(base,vars);
    if(!next)throw SyntaxError("unknown field "+source.name+"."+key);
    base=next;
  }
}

export function sharedCall(from:RecordScope,receiver:Type,name:string,inputs:Type[],contracts:InputContracts){
  const b=receiver.binding,vars=parameters([]);
  if(!b||receiver.args.some(t=>t.name!=="$_"))throw SyntaxError("unsupported receiver");
  const seen=new Set<string>();
  let base=receiver;
  while(base.binding){
    const target=base.binding,key=target.owner.id+"::"+target.name;
    if(seen.has(key))break;
    seen.add(key);
    if(target.owner.source().implementations.some(d=>{
      const open=d.row.indexOf("{"),header=d.row.slice(d.start,open);
      return !header.includes("for")&&header.includes(target.name)&&d.row.includes(name)&&
        [...members(d.row,open)].some(m=>m.row[m.start]==="fn"&&m.row[m.start+1]===name);
    })){
      const op=lookupOperation(from,base,name,vars,inputs,contracts.view);
      if(op.fn.receiver!=="shared"||op.params.length||op.args.length)throw SyntaxError("expected shared accessor");
      contracts.operation({...op,b,returns:op.result},true);
      return op.result;
    }
    const next=deref(base,vars);
    if(!next)break;
    base=next;
  }
  throw SyntaxError("unknown shared accessor "+name);
}

// Public operations supplied by the caller. A method signature is a type
// projection, never a generated implementation of the provider's body.
import {parametersAt,parts,type Row} from "./item-syntax";
import {pathAt,recordFields,typeName,structure} from "./record-fields";
import {type RecordBinding,type RecordScope} from "./record-index";
import {visibility} from "./use";
import {groupEnd,identifierToken} from "./rust";
import {bind,subst,constraints,decl,equal,formals,members,method,region,resolve,scalar,ty,
  type Type,type Scope,type Method} from "./receiver-types";

export type Operation={fn:Method;params:Type[];result:Type;bounds:Map<string,Type>;into?:Type[];target?:RecordBinding};
export type Input={
  b:RecordBinding;params:Row[];inherited:boolean;fieldsOnly?:boolean;transparent?:boolean;fields:Map<string,{type:Type;row:Row;boxedSlice?:boolean}>;
  ops:Map<string,Operation>;base?:Type;wrapped?:Type;
};
export function id(b:RecordBinding){return b.owner.id+"::"+b.name;}

// A '_ in the target consumes a lifetime slot but introduces no name
// into the impl. Other consumers still require their original binders.
export function* implementations(b:RecordBinding,includeElided=false){
  const {params}=formals(b);
  for(const {row,start} of b.owner.source().implementations){
    const a=parametersAt(row,start+1);
    if(!includeElided&&a.params.length!==params.length)continue;
    const open=row.indexOf("{",a.end);
    if(open<0||row[open-1]===",")continue;
    const x=row.indexOf("for",a.end),target=x>0&&x<open?x+1:a.end;
    if(row[target]!==b.name)continue;
    const own=parametersAt(row,target+1);
    if(own.end!==open||own.params.length!==params.length)continue;
    let formal=0;
    const elided=own.params.map((r,i)=>includeElided&&r.join(" ")==="' _"&&params[i][0]==="'");
    if(own.params.some((r,i)=>{
      if(elided[i])return false;
      const v=a.params[formal++];
      return !v||region(v)!==region(params[i])||r.join("")!==params[i].slice(0,r[0]==="'"?2:1).join("");
    })||formal!==a.params.length)continue;
    yield {row,open,trait:row.slice(a.end,target===a.end?a.end:target-1),params:a.params,elided};
  }
}

// Field visibility depends on the module doing the read. In particular,
// a Deref implementation can read its own private field. Another module
// cannot read that field directly through the public wrapper.
function directField(t:Type,key:string,from:RecordScope){
  const b=t.binding;
  if(!b||b.kind!=="struct")throw SyntaxError("invalid dereference field");
  const {params,end}=formals(b),{row}=b.expandedRecord??decl(b),locals=bind(params,t.args);
  const contents=row.slice(end+1,groupEnd(row,end)-1);
  if(row[end]==="("){
    if(identifierToken(key))return;
    const slot=parts(contents)[Number(key)];
    if(!slot||!/^(0|[1-9]\d*)$/.test(key))throw SyntaxError("invalid tuple field");
    const vis=visibility(slot,0);
    if(!from.accessible(b.owner,vis.scope))throw SyntaxError("private tuple field");
    return resolve(b.owner,slot.slice(vis.end),locals);
  }
  if(row[end]!=="{")throw SyntaxError("expected named fields");
  const f=recordFields(contents).get(key);
  if(!f)return;
  if(!from.accessible(b.owner,f.vis))throw SyntaxError("private field "+key);
  return resolve(b.owner,f.type,locals);
}

// An implementation can borrow a field or return a reference field by
// value. The latter supplies &Target directly, not an extra reference.
export function borrowedBase(b:RecordBinding,projection?:Row){
  let result:Type|undefined;
  for(const {row,open,trait,params,elided} of implementations(b,true)){
    if(!trait.length||trait.at(-1)!=="Deref"&&!(row.includes("deref")&&trait.length===1))continue;
    const path=pathAt(trait);
    if(path.end!==trait.length)throw SyntaxError("invalid Deref path");
    const external=b.owner.find(path.path)?.external;
    if(!external||!/^(?:std|core)::ops::(?:deref::)?Deref$/.test(external)){
      if(trait.at(-1)!=="Deref")continue;
      throw SyntaxError("unverified Deref import");
    }
    const [item,fn,...other]=members(row,open);
    if(!item||!fn||other.length||result||item.row.slice(0,3).join(" ")!=="type Target =")
      throw SyntaxError("unsupported Deref implementation");
    const locals=bind(params),target=resolve(b.owner,item.row.slice(3,-1),locals);
    const h=method(fn);
    const returns=h?.result[0]==="&&"?["&","&",...h.result.slice(1)]:h?.result;
    if(!h?.body||h.name!=="deref"||h.receiver!=="shared"||h.params.length||h.generics.length||
       h.predicates.length||returns?.[0]!=="&"||!target.binding||target.borrow==="mut"||
       (returns.slice(1).join(" ")!=="Self :: Target"&&!equal(resolve(b.owner,returns.slice(1),locals),target)))
      throw SyntaxError("unsupported Deref signature");
    const borrow=h.body[0]==="&",start=Number(borrow);
    if(h.body[start]!=="self"||h.body.length<start+3)throw SyntaxError("expected a dereference field");
    const supplied=[...locals.values()];
    let k=0,field=ty(b.name,elided.map(v=>v?ty("$_"):supplied[k++]),b);
    for(let i=start+1;i<h.body.length;i+=2){
      if(h.body[i]!=="."||!h.body[i+1])throw SyntaxError("expected a dereference field");
      const next=directField(field,h.body[i+1],b.owner);
      if(!next)throw SyntaxError("unknown dereference field "+h.body[i+1]);
      projection?.push(h.body[i+1]);
      field=next;
    }
    const valid=borrow?equal(field,target):!target.borrow&&equal(field,{...target,borrow:"shared"});
    if(!valid)
      throw SyntaxError("wrong Deref target");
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
  const self=fn.result.length===1&&fn.result[0]==="Self"&&fn.receiver==="value"&&
    fn.generics.length===1&&[1,2].includes(fn.params.length);
  const indexedSelf=fn.receiver==="shared"&&fn.generics.length===1&&fn.params.length===1&&
    fn.result.length===8&&fn.result.slice(0,3).join("")==="Option<("&&fn.result.slice(4).join("")===",Self)>"&&
    b.owner.prelude("Option");
  const optional=fn.receiver==="shared"&&fn.generics.length===1&&fn.params.length===1&&
    fn.result.length===4&&fn.result[0]==="Option"&&fn.result[1]==="<"&&fn.result[3]===">";
  const indexed=b.kind==="enum"&&fn.receiver==="shared"&&!fn.generics.length&&fn.params.length===1&&
    fn.params[0].type.join("")==="usize"&&fn.result.length===1;
  const context=fn.receiver==="value"&&fn.generics.length===1&&fn.params.length===2&&fn.result.join("")==="bool";
  if(!fn.receiver||!fn.body||!self&&!indexedSelf&&!optional&&!indexed&&!context&&(fn.params.length>1||
      fn.result.length&&(fn.result.length!==1||!scalar(fn.result[0]))))return;
  const vars=bind(fn.generics,undefined,locals);
  const owner=()=>ty(b.name,formals(b).params.map(p=>vars.get(region(p))!),b);
  const result=indexedSelf?ty("Option",[ty("(,)",[resolve(b.owner,[fn.result[3]],vars),owner()])]):
    self?owner():resolve(b.owner,fn.result,vars);
  if(optional){
    const item=result.args[0]?.binding;
    if(result.binding||!item||item.kind!=="enum"||!item.owner.local||decl(item).vis!=="pub"||formals(item).params.length)return;
  }
  const params=fn.params.map(p=>resolve(b.owner,p.type,vars));
  const bounds=constraints(b.owner,fn.predicates,vars);
  if(fn.generics.length){
    const param=fn.generics[0][0];
    if(fn.generics.length!==1||fn.generics[0].length!==1||(!context&&bounds.size!==1||context&&(bounds.size!==2||!bounds.has(param)))||
       params.length&&(params[0].name!==param||params[0].borrow!=="shared")||
       params.slice(1).some(t=>t.borrow||!(context&&t.binding?.kind==="struct"&&t.binding.owner.local&&!t.args.length||!t.binding&&scalar(t.name)))||
       ![...bounds.values()][0].args.some(t=>t.name===param))return;
  }else if(bounds.size||params.some(t=>t.borrow||!(scalar(t.name)||!t.binding&&locals.has(t.name)&&!t.args.length||publicScalarTuple(t)||t.name==="Option"&&
           t.args[0].binding?.kind==="struct"&&!t.args[0].args.length)))return;
  return {fn,params,result,bounds};
}

export function operations(b:RecordBinding,locals:Scope){
  const ops=new Map<string,Operation>();
  for(const {row,open,trait,params} of implementations(b)){
    if(trait.length)continue;
    if(params.some((r,i)=>r.join("")!==formals(b).params[i].join("")))continue;
    for(const d of members(row,open)){
      if(d.vis!=="pub")continue;
      let op:Operation|undefined;
      try{
        const fn=method(d,false,false,true);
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
    const path:Row=[],base=borrowedBase(b,path);
    const info:Input={b,params,inherited:deref,ops,fields,base};
    shapes.set(id(b),info);
    for(const rowPart of parts(row.slice(end+1,-1))){
      const {scope:vis,end:i}=visibility(rowPart,0);
      if(vis!=="pub"||rowPart[i+1]!==":")continue;
      const name=typeName(rowPart[i]);
      const data=rowPart.slice(i+2);
      // Scalar and generic public fields can be used directly. Preserve
      // the underlying data fields exposed via a verified Deref as well.
      // Preserve an explicit intermediate wrapper only when both Deref
      // implementations lead through exactly the same sequence of fields.
      if(base&&path.length>1&&path[0]===name){
        const field=resolve(b.owner,data,vars),wrapper=field.binding;
        if(wrapper?.kind==="struct"&&wrapper.owner===b.owner&&!field.borrow){
          const {params,end}=formals(wrapper);
          const nested:Row=[],target=borrowedBase(wrapper,nested);
          if(decl(wrapper).row[end]==="("&&target?.binding&&nested.join(".")===path.slice(1).join(".")&&
             equal(subst(target,bind(params,field.args)),base)){
            if(!shapes.has(id(wrapper)))shapes.set(id(wrapper),{b:wrapper,params,base:target,transparent:true,
              inherited:false,ops:new Map(),fields:new Map()});
            info.wrapped=field;
            fields.set(name,{type:field,row:rowPart});
            continue;
          }
        }
      }
      const generic=!deref&&data.some(v=>vars.has(v));
      if(!generic&&!deref&&!(data.length===1&&scalar(data[0]))){
        const local=data.length===1&&b.owner.find(data);
        if(!local||local.owner!==b.owner||local.kind!=="enum"||formals(local).params.length)continue;
      }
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
  locals.set("Self",ty("Self"));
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

// Include public records returned by a bound through Option. Reject a
// partial shape if a private field or an unprojected dependency is needed.
export function optionalRecord(t:Type,roots:ReadonlyMap<string,RecordBinding>):Input|undefined{
  const b=t.name==="Option"&&!t.binding&&t.args[0]?.binding;
  if(!b||b.kind!=="struct"||!b.owner.local||roots.has(id(b))||formals(b).params.length)return;
  const d=decl(b),items=structure(d);
  if(d.vis!=="pub"||!items?.size)return;
  const fields:Input["fields"]=new Map();
  for(const [name,f] of items){
    if(f.vis!=="pub"||f.initial)return;
    const type=resolve(b.owner,f.type,new Map());
    const inner=type.name==="Option"&&!type.binding?type.args[0]:type,record=inner.binding;
    if(inner.borrow||inner.args.length||(!record?!scalar(inner.name):
       record.owner!==b.owner||!roots.has(id(record))&&record.kind!=="enum"))return;
    fields.set(name,{type,row:["pub",name,":",...f.type]});
  }
  return {b,fields,params:[],ops:new Map(),fieldsOnly:true,inherited:false};
}

// A read may require several shared auto-dereferences. Never continue
// through an inaccessible or ill-typed field of the same name.
export function fieldAt(t:Type,key:string,from:RecordScope):Type{
  const visited=new Set<string>();
  let current=t;
  for(;;){
    const b=current.binding;
    if(!b||b.kind!=="struct")throw SyntaxError("not a record "+current.name);
    if(visited.has(id(b)))throw SyntaxError("recursive Deref for "+b.name);
    visited.add(id(b));
    const field=directField(current,key,from);
    if(field)return field;
    const base=borrowedBase(b);
    if(!base)throw SyntaxError("unknown field "+b.name+"."+key);
    current=subst(base,bind(formals(b).params,current.args));
  }
}

// An outer record can pass a mutable member to a helper accepting the
// already checked receiver. Preserve the member's own lifetime arguments.
export function outerInputs(scope:RecordScope,shapes:Map<string,Input>){
  const roots=new Set([...shapes.values()].filter(s=>s.b.owner===scope&&s.params.length).map(s=>s.b.name));
  if(!roots.size)return;
  for(const [name,d]of scope.source().items){
    const {row,start}=d;
    if(row[start]!=="struct"||d.vis!=="pub"||roots.has(name)||!row.some(t=>roots.has(t)))continue;
    const g=parametersAt(row,start+2);
    if(row[g.end]!=="{"||!g.params.length||g.params.some(p=>p.length!==(p[0]==="'"?2:1)))continue;
    const fields:Input["fields"]=new Map(),vars=bind(g.params);
    for(const part of parts(row.slice(g.end+1,-1))){
      if(part[0]!=="pub"||part[2]!==":")continue;
      const boxedSlice=part.slice(3,6).join("")==="Box<["&&part.slice(-2).join("")==="]>"&&scope.prelude("Box");
      const data=boxedSlice?part.slice(6,-2):part.slice(3);
      if(!roots.has(data[0]))continue;
      const type=resolve(scope,data,vars);
      if(!type.binding||!shapes.has(id(type.binding)))continue;
      fields.set(typeName(part[1]),{type,row:part,boxedSlice});
    }
    if(!fields.size)continue;
    const b=scope.find([name]);
    if(!b||b.owner!==scope||b.kind!=="struct")throw SyntaxError("unverified receiver container "+name);
    shapes.set(id(b),{b,params:g.params,inherited:false,fieldsOnly:true,fields,ops:new Map()});
  }
}

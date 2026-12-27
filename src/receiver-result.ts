// An inherent impl may live in a sibling module. Resolve its receiver,
// method signature, public re-exports and associated accessors separately.
// These declarations describe external inputs, not method bodies.
import {parametersAt} from "./item-syntax";
import {type RecordBinding,type RecordScope} from "./record-index";
import type {ReceiverGraph,Portion} from "./receiver-contract";
import {bind,constraints,decl,members,method,region,resolve,ty,type Type,type Method} from "./receiver-types";
import {id,implementations,type Input,type Operation} from "./receiver-inputs";
import {projectionUses} from "./record-projection";
import {copied} from "./receiver-enum";

type Access={fn:Method;output:Type};
type ResultOp={op:Operation;ok:RecordBinding;err:RecordBinding;access:Access};
export type ResultOps=Map<string,ResultOp>;

function accessor(g:ReceiverGraph,b:RecordBinding){
  const found:Access[]=[];
  for(const {row,trait,open} of implementations(b)){
    if(trait.length)continue;
    for(const d of members(row,open)){
      if(d.vis!=="pub"||d.attrs.length)continue;
      const fn=method(d);
      if(!fn?.body||fn.receiver!=="value"||fn.params.length||fn.generics.length||fn.predicates.length||
        fn.result.length!==4||fn.result[0]!=="Option")continue;
      const result=resolve(b.owner,fn.result,new Map()),output=result.args[0],item=output?.binding;
      if(!result.binding&&item&&g.factories.models.has(id(item))&&copied(item)&&!output.args.length)
        found.push({fn,output});
    }
  }
  if(found.length===1)return found[0];
}

function typePath(g:ReceiverGraph,b:RecordBinding){
  const parent=b.owner.parent?.();
  if(!parent||!parent.local)throw SyntaxError("unverified return module");
  const item=parent.find([b.name]);
  const {order}=projectionUses(parent,new Map([[b.name,{id:b.name,value:false}]]),u=>u.vis==="pub");
  if(!item||id(item)!==id(b)||order.length!==1)throw SyntaxError("unverified return type");
  return "import("+JSON.stringify(g.ctx.typeImport(parent,[b.name]))+")."+b.name;
}
function externalMethod(g:ReceiverGraph,input:Input,from:RecordScope,fn:Method):ResultOp|undefined{
  if(!fn.body||fn.receiver!=="shared"||fn.generics.length!==1||fn.generics[0].length!==1||
     fn.params.length!==1||fn.params[0].type.join("")!=="&"+fn.generics[0][0]||
     fn.result.length!==6||fn.result[0]!=="Result"||!from.prelude("Result"))return;
  const generic=bind(fn.generics,undefined,bind(input.params));
  const {params,end}=parametersAt(fn.result,1);
  if(end!==fn.result.length||params.length!==2)return;
  const args=params.map(row=>resolve(from,row,generic)),[ok,err]=args.map(t=>t.binding);
  if(!ok||ok.kind!=="enum"||!err||err.kind!=="struct"||[ok,err].some(b=>b.owner!==from||decl(b).vis!=="pub"||!copied(b)))return;
  const access=accessor(g,ok);
  if(!access)return;
  const bounds=constraints(from,fn.predicates,generic);
  if(bounds.size!==1||![...bounds.values()][0].args.some(t=>t.name===fn.generics[0][0]))return;
  const op={fn,params:fn.params.map(p=>resolve(from,p.type,generic)),result:ty("Result",args),bounds};
  return {op,ok,err,access};
}

export function externalResults(g:ReceiverGraph,input:Input){
  const {b,params,ops}=input;
  if(!input.base||params.length!==2||params[0][0]!=="'"||params[1].length!==1)return;
  const variable=region(params[1]);
  const keys=[...input.fields].filter(([,f])=>!f.type.binding&&f.type.name===variable&&!f.type.borrow);
  // A single public field witnesses the type parameter in the receiver.
  // A where requirement is the intersection of that field with its trait.
  if(keys.length!==1||b.owner.find(["where"]))return;
  const additions=new Map<string,ResultOp>();
  for(const from of b.owner.implementations(b.name)){
    if(from===b.owner||!from.local||from.id.split("::")[0]!==b.owner.id.split("::")[0])continue;
    const actual=from.find([b.name]);
    if(!actual||id(actual)!==id(b))continue;
    for(const {row,start} of from.source().implementations){
      const gen=parametersAt(row,start+1);
      if(row[gen.end]!==b.name||gen.params.length!==params.length||
         gen.params.some((r,i)=>r.join("")!==params[i].join("")))continue;
      const use=parametersAt(row,gen.end+1);
      if(row[use.end]!=="{"||use.params.length!==params.length||use.params.some((r,i)=>r.join("")!==params[i].join("")))continue;
      for(const d of members(row,use.end)){
        if(d.vis!=="pub"||!d.row.includes("Result"))continue;
        const fn=method(d);
        if(!fn)continue;
        const ext=externalMethod(g,input,from,fn);
        if(!ext||!ext.op.bounds.has(variable))continue;
        if(ops.has(fn.name)||additions.has(fn.name))throw SyntaxError("ambiguous extension method");
        additions.set(fn.name,ext);
      }
    }
  }
  if(!additions.size)return;
  for(const [name,value] of additions){
    ops.set(name,value.op);
    g.results.set(id(b)+"::"+name,value);
  }
  return {variable,field:keys[0][0]};
}

export function returnType(g:ReceiverGraph,p:Portion,ext:ResultOp){
  const b=ext.access.output.binding!,spec=g.section(b.owner).spec;
  const path="import("+JSON.stringify(spec)+")."+b.name;
  p.compat.add("Result");
  p.compat.add("Option");
  return "Result<"+typePath(g,ext.ok)+" & { "+ext.access.fn.name+"(): Option<"+path+"> }, "+typePath(g,ext.err)+">";
}

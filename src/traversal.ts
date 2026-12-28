import {implementationItems} from "./associated-impl-syntax";
import {collections} from "./collection-types";
import type {Row} from "./item-syntax";
import type {Method} from "./receiver-types";
import {indent} from "./record-code";
import {typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {shape} from "./record-repetitions";
import {TraversalBody} from "./traversal-body";
import {traversalContract} from "./traversal-contract";
import {bounds,fieldName,generic,itemType,model,need,type Model,type Context,type Impl} from "./traversal-model";

function callable(ctx:Context,fn:Method,notes:(i:number)=>Row,base:number,owner?:Model,impl?:Impl){
  const free=!owner,factory=owner&&!fn.receiver;
  const bound=impl?.bounds??bounds(fn.generics[0],fn.generics.map(p=>p[0]),ctx);
  const params=owner?.params??fn.generics.map(p=>typeName(p[0]));
  const vars=params.slice();
  let signature=free||factory?generic(params,bound):"";
  const visitor=new Map<string,number>();
  if(owner&&fn.generics.length){
    const k=fn.generics[0][0],t=fn.predicates[0]?.[2],trait=ctx.types.get(t);
    need(fn.generics.length===1&&fn.generics[0].length===1&&fn.predicates.length===1&&trait?.kind==="trait"&&
        shape(fn.predicates[0],"@k:@trait<@graph>",{k,trait:t,graph:params.at(-1)!}),"invalid visitor argument");
    for(const f of trait.impl[0].methods)visitor.set(f.name,f.params.length);
    signature=generic([typeName(k)],[t+"<"+params.at(-1)+">"]);
    vars.push(k);
  }else need(!fn.predicates.length&&(owner||fn.generics.length===1),"unsupported generic function");
  const body=new TraversalBody(ctx,owner,fn,vars,bound,notes);
  for(const [name,n]of visitor)body.visitor.set(name,n);
  const args:Row=[],env=new Map<string,string>();
  if(owner&&bound.length!==owner.bounds.length){
    const extra=bound.filter(b=>!owner.bounds.includes(b));
    need(extra.length===1&&fn.receiver==="value","unexpected receiver bound");
    args.push("this: "+owner.name+generic([...params.slice(0,-1),params.at(-1)+" & "+extra[0]]));
  }
  for(const p of fn.params){
    const ty=body.type(p.type);
    need(!p.mutable&&!env.has(p.name),"unsupported traversal argument");
    args.push(body.bind(p.name,env,ty)+": "+ty);
  }
  const ret=body.type(fn.result);
  if(factory)need(ret==="this","expected factory result");
  const prefix=free?(fn.decl.vis?"export ":"")+"function ":factory?"static ":"";
  const code=body.block(fn.body!,env,base);
  return prefix+fn.name+signature+"("+args.join(", ")+")"+(factory||ret==="void"?"":": "+ret)+" {\n"+indent(code)+"\n}";
}

function render(tokens:Row,ctx:RecordIndex){
  const p=implementationItems(tokens,["fn","impl","enum","struct","trait"]);
  if(!p)return;
  const {items,notes}=p;
  const api=traversalContract(ctx,p.groups.flat());
  const c=model(api,items);
  const header=notes(items[0].at),out:Row=[];
  function record(m:Model){
    const fields=[...m.fields.values()].map(f=>f.name+": "+itemType(f.type,c,m.params));
    if(!m.impl.length||m.data)out.push("type "+m.name+(m.data?"Data":"")+generic(m.params,m.bounds)+" = { "+fields.join(", ")+" };");
  }
  function emit(m:Model){
    const name=m.name,args=generic(m.params),params=generic(m.params,m.bounds);
    const output:Row=[];let prefix="";
    const parent=m.parent&&c.types.get(m.parent);
    if(m.kind==="trait"){
      need(m.slot,"unbound visitor type");
      prefix="export abstract class "+name+params+" {";
      output.push("declare "+m.slot+": {};");
    }else if(parent){
      need(m.slot===parent.slot&&parent.impl[0].methods.every(a=>a.body),"incomplete visitor");
      for(const impl of m.impl[0].methods){
        const proto=parent.impl[0].methods.find(f=>f.name===impl.name);
        need(proto&&proto.receiver===impl.receiver&&proto.params.length===impl.params.length&&proto.result.join()===impl.result.join()&&
          proto.params.every((p,i)=>p.type.join()===impl.params[i].type.join()),"incompatible visitor override");
      }
      prefix="export class "+name+params+" extends "+parent.name+args+" {";
      output.push("declare "+m.slot+": [];");
    }else if(m.data){
      prefix="export class "+name+params+" {";
      output.push("private constructor(private self: "+name+"Data"+args+") {}");
    }else{
      const fields=[...m.fields.values()].map(f=>"protected "+fieldName(m,f.name)+": "+itemType(f.type,c,m.params));
      prefix="abstract class "+name+"Base"+params+" extends Iter<"+m.params.at(-1)+'["'+api.slot+'"]> {';
      output.push("protected constructor("+fields.join(", ")+") { super(); }");
    }
    let base=name+"Base";
    for(const impl of m.impl){
      const item=items.find(e=>e.at===impl.at)!;
      const {row}=item.d,open=row.indexOf("{");
      const comments=notes(impl.at+open+1);
      if(impl.trait==="Debug"||impl.trait==="Iterator"){
        const last=impl.trait==="Iterator";
        out.push(prefix,indent(output.join("\n")),"}",...comments);
        output.length=0;
        const id=last?name:impl.trait+name;
        prefix=(last?"export ":"abstract ")+"class "+id+params+" extends "+base+args+(last?"":" implements fmt.Debug")+" {";
        base=id;
      }else output.push(...comments);
      let offset=impl.at+open+1;
      for(const f of impl.methods){
        const start=row.findIndex((v,i)=>i+impl.at>=offset&&v==="fn"&&row[i+1]===f.name);
        need(start>open,"missing method declaration");
        const pos=impl.at+row.indexOf("{",start)+1;
        output.push(...notes(pos),callable(c,f,notes,pos,m,impl));
        offset=pos+f.body!.length+1;
      }
      output.push(...notes(impl.at+row.length));
    }
    out.push(prefix,indent(output.join("\n")),"}");
  }
  const starts=new Map<number,Model>();
  for(const m of c.types.values())if(m.impl.length)starts.set(m.impl[0].at,m);
  for(const {d:{row,start,vis},kind,at} of items){
    if(kind==="impl"&&!starts.has(at))continue;
    out.push(...notes(at));
    const key=row[start+1];
    if(kind==="fn"){
      const fn=c.functions.get(key)!;
      out.push(callable(c,fn,notes,at+row.indexOf("{")+1));
    }else if(kind==="enum")out.push((vis?"export ":"")+"enum "+key+" { "+[...c.types.get(key)!.variants].join(", ")+" }");
    else if(kind==="struct"){
      const m=c.types.get(key)!;
      if(!m.unit)record(m);
    }
    const m=starts.get(at);if(m)emit(m);
    out.push(...notes(at+row.length),"");
  }
  const names=["ControlFlow","DenseBitSet","IndexSlice","Flags as IndexVec","Vector as Vec","bool",
    "Optional as Option","None","Some","assert","fmt","Nodes as Iterator","Iter","Stack","Lifo"];
  header.push("import { "+names.join(", ")+" } from "+JSON.stringify(collections)+";",
    "import type { "+[...api.traits].join(", ")+" } from "+JSON.stringify(api.publish())+";","export type { "+[...api.traits].join(", ")+" };","");
  return [...header,...out,...notes(Infinity)].join("\n").trimEnd()+"\n";
}

export function traversal(tokens:Row,get:()=>RecordIndex){
  if(!["ControlFlow","DenseBitSet","IndexVec","Iterator","trait","impl","struct"].every(t=>tokens.includes(t)))return;
  try{return render(tokens,get());}
  catch(error){if(!(error instanceof SyntaxError))throw error;}
}

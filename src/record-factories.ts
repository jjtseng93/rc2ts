// A module can have unrelated items outside the record graph. Starting
// from an imported function, emit only complete declarations reached by
// its calls. Every consumer checks the resulting projection separately.
import {functionHeader,parameter,parts,type Row} from "./item-syntax";
import {indent,type Expression,type Imports} from "./record-code";
import {RecordFunctions,signature,type FunctionItem} from "./record-functions";
import type {Declaration,RecordBinding,RecordScope} from "./record-index";
import {definition,projectionUses,renderImports,type Projection} from "./record-projection";
import {derives,sameType,underlying,type Definition,type RecordSchema,type Ref} from "./record-schema";
import {metadataAttribute} from "./item-attributes";
import {groupEnd,tsName} from "./rust";
import {checkSimilarity} from "./similarity";

type Member={fn:FunctionItem;owner?:Definition;ts?:string};

// A record-returning tuple with local unit-enum arguments can be typed
// entirely from the original function signature and the sealed family.
export function factory(schema:RecordSchema,b:RecordBinding,decl:Declaration,
    env:ReadonlyMap<string,string>,spec:(scope:RecordScope)=>string,callable?:Definition,keepSelf=false){
  const scope=b.owner,source=scope.source(),root=functionHeader(decl.row,decl.start);
  if(root?.result[0]!=="("||schema.modules.has(scope))return;
  const enums=new Map<string,Definition>();
  for(const p of root.params){
    const arg=parameter(p);
    if(!arg||arg.type.length!==1)continue;
    const [id]=arg.type,t=schema.find(scope,[id]);
    if(t?.owner===scope&&t.kind==="enum")enums.set(id,schema.unitEnum(scope,id));
  }
  if(!enums.size)return;
  const imports:Imports=new Map(),queue=new Map<string,Member>();
  const members=new Map<Definition,Map<string,Declaration>>();
  for(const owner of enums.values()){
    const methods=new Map<string,Declaration>();
    for(const m of schema.members(owner)){
      if(m.scope!==scope||m.receiver.length!==1||m.receiver[0]!==owner.name)continue;
      const name=m.row[m.start+1];
      if(methods.has(name))throw SyntaxError("ambiguous method "+name);
      methods.set(name,m);
    }
    members.set(owner,methods);
  }
  function schedule(name:string,owner?:Definition){
    const id=owner?owner.name+"::"+name:name;
    const prior=queue.get(id);
    if(prior)return prior.fn;
    let item:Declaration|undefined;
    if(owner){
      if(enums.get(owner.name)!==owner||!derives(owner,"Copy"))throw SyntaxError("expected copyable enum receiver");
      item=members.get(owner)?.get(name);
      if(!item||functionHeader(item.row,item.start)?.params[0]?.join("")!=="self")throw SyntaxError("expected self in "+id);
    }else{
      const local=schema.find(scope,[name]);
      if(local?.owner!==scope||local.kind!=="fn")throw SyntaxError("expected local helper "+name);
      item=source.items.get(name);
    }
    if(!item||!item.attrs.every(a=>metadataAttribute(a)))throw SyntaxError("unsupported factory item "+id);
    const fn=signature(schema,scope,item.row,item.start,item.vis,owner);
    queue.set(id,{fn,owner});
    return fn;
  }
  const fn=schedule(b.name);
  if(fn.result.name!=="()"||!fn.result.args.some(t=>underlying(t).def?.fields))return;
  class Body extends RecordFunctions{
    name(def:Definition,value=true,local=def.name){
      if(keepSelf&&value&&def===this.self)return "Self";
      return super.name(def,value,local);
    }
    invoke(path:Row,args:Row[],call:boolean,expected?:Ref):Expression{
      if(call&&path.length===1&&!this.locals.has(path[0])&&schema.find(scope,path)?.owner===scope)
        return this.call(schedule(path[0]),tsName(path[0]),args);
      return super.invoke(path,args,call,expected);
    }
    expr(row:Row,expected?:Ref):Expression{
      const receiver=this.locals.get(row[0]);
      const owner=receiver&&underlying(receiver.type).def;
      if(owner&&enums.get(owner.name)===owner&&row[1]==="."&&row[3]==="("&&groupEnd(row,3)===row.length){
        const fn=schedule(row[2],owner);
        const impl=owner.name+"Impl";
        if(this.locals.has(impl)||schema.find(scope,[impl]))throw SyntaxError("conflicting method binding "+impl);
        const result=this.call(fn,impl+"."+tsName(fn.name),[[row[0]],...parts(row.slice(4,-1),true)]);
        if(expected&&!sameType(result.type,expected))throw SyntaxError("unexpected method result "+fn.name);
        return result;
      }
      return super.expr(row,expected);
    }
  }
  for(const member of queue.values()){
    const code=new Body(schema,scope,env,member.owner);
    code.imports=imports;
    member.ts=code.emit(member.fn,!!member.owner);
  }
  const uses=projectionUses(scope,imports);
  if(callable)for(const binding of imports.values()){
    if(binding.scope===callable.owner&&binding.id===callable.name)binding.id+="Class";
  }
  const ts=renderImports(imports,spec,uses.order),rs=[...uses.lines];
  const code=new RecordFunctions(schema,scope,env);
  const blocks=new Map<string,string>();
  for(const name of source.items.keys()){
    const start=ts.length;
    const owner=enums.get(name),entry=queue.get(name);
    if(owner){
      const item=definition(code,owner);
      rs.push(item.source);
      ts.push("",item.ts);
      const methods=[...members.get(owner)!.keys()].flatMap(id=>queue.get(name+"::"+id)??[]);
      if(methods.length){
        rs.push("impl "+name+" { "+methods.map(m=>m.fn.source.join(" ")).join(" ")+" }");
        // Merging a namespace into a numeric enum forces computed reverse
        // lookups in Bun AOT. Keep impl methods on a separate static object.
        const lines=methods.map(m=>indent(m.ts!+",")).join("\n\n");
        if(keepSelf)ts.push("const "+name+"Impl = ((Self: typeof "+name+") => ({",lines,"}))("+name+");");
        else ts.push("const "+name+"Impl = {",lines,"};");
      }
    }else if(entry){
      rs.push(entry.fn.source.join(" "));
      ts.push("",entry.ts!);
    }
    if(ts.length!==start)blocks.set(name,ts.slice(start+1).join("\n"));
  }
  const key=fn.name;
  const group:Projection={scope,key,spec:scope.id.replaceAll("::","/")+"/@"+key,ts:ts.join("\n")+"\n",
    source:rs.join("\n"),reexports:new Set()};
  checkSimilarity(group.spec,group.source,group.ts);
  return {group,fn,blocks,imports,methods:new Set([...queue.keys()].filter(k=>k.includes("::")))};
}

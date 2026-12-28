import {functionHeader} from "./item-syntax";
import {indent} from "./record-code";
import {memberName} from "./record-fields";
import {RecordFunctions,signature,type FunctionItem} from "./record-functions";
import type {Declaration} from "./record-index";
import {definition} from "./record-projection";
import {ResultBody,type RecordCalls} from "./record-results";
import {ref,scalar,scalarVariants,type Definition} from "./record-schema";

type Member=Declaration&{at:number};
type Item={ts:string;source:string};
type Group={
  functions:Map<string,Member>;emitted:Map<string,Item>;constants:Map<string,Item>;
};

// A result-returning constructor may need another scalar record, its
// methods, and its own error variants. Discover this subgraph privately:
// an unsupported method must not change the shared record layout.
export function checkedMethods(parent:RecordFunctions,root:Definition,classes?:RecordCalls["classes"]){
  if(!root.fields||[...root.fields.values()].some(f=>!scalar.test(f.ref.name)||f.initial))return;
  const {scope,env}=parent,schema=parent.schema.fork();
  const code=new RecordFunctions(schema,scope,env);
  code.imports=new Map(parent.imports);
  const groups=new Map<Definition,Group>();
  const queue=new Map<FunctionItem,Definition>();
  const methods=new Map<Definition,Map<string,FunctionItem>>();
  function discover(def:Definition){
    const cached=groups.get(def);
    if(cached)return cached;
    if(def.owner!==scope||!def.fields||[...def.fields.values()].some(f=>!scalar.test(f.ref.name)||f.initial||f.ref.def)||
        def!==root&&parent.schema.modules.get(scope)?.has(def.name))throw SyntaxError("unsupported constructor dependency "+def.name);
    const group:Group={functions:new Map(),emitted:new Map(),constants:new Map()};
    groups.set(def,group);
    for(const member of schema.members(def)){
      if(member.scope!==scope||member.receiver.join("::")!==def.name)continue;
      const {row,start,vis}=member;
      const at=start+(row[start]==="const"?1:0);
      const id=row[at+1];
      if(row[at]==="fn"){
        if(group.functions.has(id))throw SyntaxError("ambiguous constructor "+id);
        group.functions.set(id,{...member,at});
      }else if(row[start]==="const"&&row[at+1]===":"&&[def.name,"Self"].includes(row[at+2])&&
          row[at+3]==="="&&[def.name,"Self"].includes(row[at+4])&&row[at+5]==="{"&&row.at(-1)===";"){
        const name=memberName(row[at]);
        const init=new RecordFunctions(schema,scope,env,def);
        init.imports=code.imports;
        const value=init.expr(row.slice(at+4,-1),ref(def.name,[],def));
        if(!value.literal)throw SyntaxError("expected record constant");
        const text=(vis&&vis!=="self"?"export ":"")+"const "+name+": "+def.name+" = "+value.literal+";";
        group.constants.set(name,{ts:text,source:row.join(" ")});
      }
    }
    return group;
  }
  const calls:RecordCalls={classes,
    method(def,name){
      const prior=methods.get(def)?.get(name);
      if(prior)return prior;
      const item=discover(def).functions.get(name);
      if(!item)throw SyntaxError("unknown scalar method "+name);
      const fn=signature(schema,scope,item.row,item.at,item.vis,def);
      const set=methods.get(def)??new Map<string,FunctionItem>();
      set.set(name,fn);
      methods.set(def,set);
      queue.set(fn,def);
      return fn;
    },
    constant(def,name){
      if(!discover(def).constants.has(name))throw SyntaxError("unknown scalar constant "+name);
      return ref(def.name,[],def);
    },
  };
  const failures=new Set<Definition>();
  for(const [name,{row,at,vis}] of discover(root).functions){
    if(!vis||vis==="self")continue;
    const h=functionHeader(row,at);
    if(!h||h.generics.length||h.predicates.length||h.params.some(p=>p.includes("self"))||
       h.result[0]!=="Result"||h.result[1]!=="<"||![root.name,"Self"].includes(h.result[2]))continue;
    const fn=calls.method(root,name),result=fn.result;
    const error=result.args[1]?.def;
    if(result.def||result.args[0]?.def!==root||!error||!scalarVariants(error)||error.owner!==scope||
       parent.schema.modules.get(scope)?.has(error.name))throw SyntaxError("expected local Result and enum error");
    failures.add(error);
  }
  if(!failures.size)return;
  for(const [fn,owner] of queue){
    if(classes&&owner!==root){
      if(!classes.get(owner.name)?.has(fn.name))throw SyntaxError("missing checked class dependency "+fn.name);
      continue;
    }
    const body=new ResultBody(schema,env,fn,calls,owner);
    body.imports=code.imports;
    const ts=classes?"public "+body.emit(fn,"class"):body.emit(fn);
    groups.get(owner)!.emitted.set(fn.name,{ts,source:fn.source.join(" ")});
  }
  const items:Item[]=[];
  function implementation(def:Definition){
    const group=groups.get(def)!;
    const lines=[...group.constants.values()];
    for(const name of group.functions.keys()){
      const fn=group.emitted.get(name);
      if(fn)lines.push(fn);
    }
    return {source:"impl "+def.name+" { "+lines.map(i=>i.source).join(" ")+" }",
      ts:"export namespace "+def.name+" {\n"+lines.map(i=>indent(i.ts)).join("\n")+"\n}"};
  }
  if(!classes){
    for(const def of groups.keys())if(def!==root)items.push(definition(code,def),implementation(def));
    items.push(definition(code,root));
  }
  const errors=new Map<Definition,Item>();
  for(const def of failures){
    const lines:string[]=[];
    for(const v of def.choices!.values()){
      lines.push("    "+v.name+": "+code.use("variant",true)+"("+lines.length+")<"+code.type(v.args[0])+">,");
    }
    const name=def.name;
    errors.set(def,{source:def.source,ts:["export const "+name+" = {",...lines,"} as const;",
      "export type "+name+" = "+code.use("Variant")+"<typeof "+name+">;"].join("\n")});
  }
  if(!classes)items.push(...errors.values(),implementation(root));
  for(const def of schema.modules.get(scope)!.values())
    if(!parent.schema.modules.get(scope)?.has(def.name)&&!groups.has(def)&&!failures.has(def))
      throw SyntaxError("untranslated scalar dependency "+def.name);
  parent.imports=code.imports;
  parent.methods.set(root,methods.get(root)!);
  return {ts:items.map(i=>i.ts).join("\n\n"),source:items.map(i=>i.source).join("\n"),errors,signatures:methods.get(root)!,emitted:groups.get(root)!.emitted};
}

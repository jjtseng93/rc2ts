// An unbound Rust method item takes the receiver as its first argument.
// Project public predicates from the actual configured impls. Only the
// receiver's required method signatures belong in the TS interface.
import {functionHeader,parameter} from "./item-syntax";
import {RecordCode,indent} from "./record-code";
import {memberName,typeName} from "./record-fields";
import type {Declaration,RecordBinding,RecordIndex,RecordScope} from "./record-index";
import {projectionUses,renderImports,type Projection} from "./record-projection";
import {RecordSchema} from "./record-schema";

export type Predicates=Projection&{name:string;methods:Set<string>};
const cached=new WeakMap<RecordScope,Map<string,Predicates>>();

export function predicates(ctx:RecordIndex,binding:RecordBinding){
  const {owner,name}=binding;
  if(!owner.local||binding.kind!=="struct"||!owner.prelude("bool"))
    throw SyntaxError("expected a local predicate receiver "+name);
  typeName(name);
  let known=cached.get(owner);
  if(!known)cached.set(owner,known=new Map());
  const found=known.get(name);
  if(found)return found;
  const schema=new RecordSchema(),code=new RecordCode(schema,owner,ctx.env);
  const all=new Map<string,Declaration>();
  for(const member of schema.members(binding,true)){
    if(member.scope!==owner||member.row[member.start]!=="fn")continue;
    const id=member.row[member.start+1];
    if(all.has(id))throw SyntaxError("duplicate inherent method "+id);
    all.set(id,member);
  }
  const signatures=new Map<string,{rs:string;ts:string;factory:string}>(),source:string[]=[],lines:string[]=[];
  const methods=new Set<string>(),imports=new Map(code.imports);
  for(const [method,{row,start,vis}] of all){
    if(vis!=="pub")continue;
    const h=functionHeader(row,start);
    if(!h||h.generics.length||h.predicates.length||h.result.join("")!=="bool"||
       h.params.length!==1||h.params[0].join("")!=="&self"||row[h.body]!=="{")continue;
    const body=row.slice(h.body+1,-1),callee=body[2],module=body[4],key=body[6];
    if(body.join(" ")!=="self . "+callee+" ( "+module+" :: "+key+" )")continue;
    const target=all.get(callee);
    if(!target)continue;
    const f=functionHeader(target.row,target.start);
    if(!f||f.generics.length||f.predicates.length||f.result.join("")!=="bool"||
       f.params.length!==2||f.params[0].join("")!=="&self")continue;
    const p=parameter(f.params[1]);
    if(!p||p.mutable||p.type.length!==1||!schema.find(owner,p.type)?.symbolType)continue;
    const symbol=schema.find(owner,[module,key])?.symbolValue;
    if(symbol===undefined)continue;
    const type=code.use("Symbol",false,undefined,typeName(p.type[0]));
    imports.set(type,code.imports.get(type)!);
    imports.set(module,{id:module,value:true});
    const bool=code.use("bool");
    // Each distinct receiver operation has one closure body. A different
    // function per symbol makes indirect calls exceed Bun's dispatch limit.
    const arg=typeName(p.name),signature=memberName(callee)+"("+arg+": "+type+")";
    signatures.set(callee,{rs:target.row.slice(0,f.body).join(" ")+";",ts:signature+": "+bool+";",
      factory:signature+" { return (self: "+name+"): "+bool+" => self."+callee+"("+arg+"); },"});
    source.push(row.join(" "));
    methods.add(memberName(method));
    lines.push(method+": predicate."+callee+"("+JSON.stringify(symbol)+"),");
  }
  if(!methods.size)throw SyntaxError("no verified symbol predicates "+name);
  const uses=projectionUses(owner,imports),members=[...signatures.values()];
  const ts=[...renderImports(code.imports,()=>"",uses.order),"","export interface "+name+" {",
    ...members.map(m=>indent(m.ts)),"}","","const predicate = {",...members.map(m=>indent(m.factory)),
    "};","","export const "+name+" = {",...lines.map(indent),"};",""].join("\n");
  const rs=[...uses.lines,"impl "+name+" {",...members.map(m=>m.rs),...source,"}"].join("\n");
  const key=name+".methods",spec=owner.id.replaceAll("::","/")+"/@"+key;
  const result={scope:owner,name,methods,key,spec,source:rs,ts,reexports:new Set<string>()};
  known.set(name,result);
  return result;
}

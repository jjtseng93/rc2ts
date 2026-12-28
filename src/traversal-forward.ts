// Publish only public generic adapters that delegate directly to the same
// traversal module. Keep each original call chain and both static and
// by-value receivers, including the construction of unit visitors.
import {implementationItems} from "./associated-impl-syntax";
import {traversalContract} from "./traversal-contract";
import {dirname,relative,sep} from "node:path";
import {sameBinding} from "./input-shapes";
import type {Row} from "./item-syntax";
import {method,type Method} from "./receiver-types";
import {typeName} from "./record-fields";
import {testProviderTokens,type RecordIndex,type RecordScope} from "./record-index";
import {shape} from "./record-repetitions";
import {checkSimilarity} from "./similarity";
import {model,need,type Context} from "./traversal-model";

function forwarded(m:Method,module:string,c:Context,owner:RecordScope){
  const [k]=m.generics,[param,arg]=m.params,[where]=m.predicates;
  if(!param||!m.body||!k||k.length!==1||m.generics.length!==1||m.decl.attrs.length||
     m.predicates.length!==1||where[0]!==k[0]||where[1]!==":"||m.decl.vis!=="pub"||m.receiver||
     m.params.some(p=>p.mutable)||m.decl.row[m.decl.start]!=="fn")return;
  const vars:Row=[];
  for(let i=2;i<where.length;){
    if(where[i]==="?"&&where[i+1]==="Sized"&&owner.prelude("Sized"))i+=2;
    else{
      const name=where[i++],def=owner.find([name]);
      if(!def||def.owner!==owner||!c.contract.traits.has(name)||!sameBinding(c.contract.scope.find([name]),def))return;
      vars.push(module+"."+name);
    }
    if(i<where.length&&where[i++]!=="+")return;
  }
  const g=typeName(k[0]),id=typeName(param.name),f=typeName(m.name);
  if(!vars.length||[g,id,f].includes(module))return;
  const make=shape(m.body,"@mod::@type::@new(@arg).@method(&mut @mod::@unit).is_some()",{mod:module,arg:id});
  const build=arg&&shape(m.body,"@mod::@type::@new(@arg).@method(@from)",{mod:module,arg:id,from:arg.name});
  const info=make??build;
  if(!info)return;
  const ty=c.types.get(info.type);
  const bound=ty?.impl.find(impl=>impl.methods.some(op=>op.name===info.method&&op.receiver==="value"&&op.decl.vis==="pub"));
  const ctor=ty?.impl.some(impl=>impl.methods.some(op=>!op.receiver&&op.name===info.new&&op.params.length===1&&op.decl.vis==="pub"));
  need(ty&&ctor&&bound,"unverified traversal forwarding target");
  const op=bound.methods.find(op=>op.name===info.method)!;
  const call=module+"."+info.type+"."+info.new+"("+id+")."+info.method;
  if(make){
    const unit=c.types.get(make.unit);
    need(unit?.unit&&unit.parent&&m.params.length===1&&param.type.join("")==="&"+g&&m.result.join("")==="bool"&&
      bound.bounds.every(b=>vars.includes(module+"."+b))&&owner.primitive("bool"),"unsupported visitor adapter");
    need(op.result[0]==="Option"&&op.params.length===1&&op.params[0].type.slice(0,2).join("")==="&mut"&&
      op.predicates.length===1&&op.predicates[0][2]===unit.parent,"invalid visitor contract");
    return "export function "+f+"<"+g+">("+id+": "+g+" & "+vars.join(" & ")+") {\n    return "+call+
      "(new "+module+"."+make.unit+") !== null;\n}";
  }
  need(op.result.join("")==="Self"&&op.params.length===1&&
    shape(op.params[0].type,"@g::@slot",{g:ty.params.at(-1)!,slot:c.contract.slot})&&
    ty.impl.some(imp=>imp.trait==="Iterator"),"expected iterator builder");
  need(arg&&m.params.length===2&&param.type.join("")===g&&shape(arg.type,"@g::@slot",{g,slot:c.contract.slot})&&
    shape(m.result,"@mod::@type<@g>",{mod:module,type:info.type,g}),"unsupported iterator adapter");
  return "export const "+f+" = <"+g+" extends "+vars.join(" & ")+">("+id+": "+g+", "+typeName(arg.name)+": "+g+
    '["'+c.contract.slot+'"]): '+module+"."+info.type+"<"+g+"> => {\n    return "+call+"("+arg.name+");\n}";
}

export function forwardTraversal(ctx:RecordIndex,c:Context,owner:RecordScope){
  const child=c.contract.scope,{modules,items}=owner.source();
  const entry=[...modules].find(([id])=>owner.child(id)===child);
  need(entry&&entry[1].vis==="pub"&&!entry[1].attrs.length&&entry[1].row.join(" ")==="pub mod "+entry[0]+" ;",
    "unverified traversal module");
  const id=typeName(entry[0]),source=[entry[1].row.join(" ")],names=new Set<string>();
  const path=relative(dirname(owner.file),child.file).split(sep).join("/");
  need(path.startsWith(id+"/")&&path.endsWith(".rs"),"unexpected traversal output path");
  const lines=['import * as '+id+' from "./'+path.slice(0,-3)+'";'];
  for(const [name,d]of items){
    if(d.row[d.start]!=="fn"||!d.row.includes(id)||d.vis!=="pub")continue;
    const fn=method(d);
    const code=fn&&forwarded(fn,id,c,owner);
    if(!code)continue;
    source.push(d.row.join(" "));
    lines.push(code);
    names.add(name);
  }
  const ts=lines.join("\n\n")+"\n";
  need(names.size,"missing traversal adapter");
  checkSimilarity(owner.id+"::traversal",source.join("\n"),ts);
  return {names,path:ctx.relative(owner,"traversal"),publish(){
    ctx.provide(owner,"traversal",ts);
  }};
}

export function traversalAdapter(ctx:RecordIndex,owner:RecordScope,name:string){
  const decl=owner.source().items.get(name),f=decl&&method(decl);
  need(f&&f.predicates.length===1&&f.result[1]==="::"&&shape(f.predicates[0],"@g:@bound"),"unexpected adapter");
  const child=owner.child(f.result[0]);
  need(child,"missing traversal module");
  const tokens=testProviderTokens(child),plan=implementationItems(tokens,["fn","struct","impl","trait","enum"]);
  need(plan,"missing traversal implementation");
  const context=model(traversalContract({...ctx,scope:child},plan.groups.flat()),plan.items);
  const actual=ctx.load(child);
  need(actual?.includes("export type { "+[...context.contract.traits].join(", ")+" };"),"unavailable traversal types");
  const forward=forwardTraversal(ctx,context,owner);
  need(forward.names.has(name),"unavailable traversal adapter");
  return {forward,bound:f.predicates[0][2]};
}

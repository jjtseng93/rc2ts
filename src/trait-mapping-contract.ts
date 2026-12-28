// Wrapper impls tie the small stateless traits to their owner. Use the
// same projection for every member of the associated-type family.
import {ensure} from "./body-inputs";
import {sameBinding} from "./input-shapes";
import {indent} from "./record-code";
import {typeName} from "./record-fields";
import {decl} from "./receiver-types";
import type {RecordScope} from "./record-index";
import {shape} from "./record-repetitions";
import {associatedType,contract,type Contract} from "./trait-constants";
import {TraitProjections} from "./trait-projections";

function adapters(owner:RecordScope){
  const edges=new Map<string,string>();
  for(const d of owner.source().implementations){
    const row=d.row.slice(d.start);
    const edge=shape(row.slice(0,row.indexOf("{")),"impl<@t: @bound> @trait for @wrapper<@t>");
    if(!edge||d.vis||d.attrs.length)continue;
    const trait=owner.find([edge.trait]),bound=owner.find([edge.bound]),wrapper=owner.find([edge.wrapper]);
    if(trait?.kind!=="trait"||trait.owner!==owner||bound?.kind!=="trait"||bound.owner!==owner||
      wrapper?.kind!=="struct"||wrapper.owner!==owner)continue;
    if(edges.has(bound.name)&&edges.get(bound.name)!==trait.name)return;
    edges.set(bound.name,trait.name);
  }
  return edges;
}
export function mappingFamily(graph:TraitProjections,trait:Contract){
  const owner=trait.binding.owner,edges=adapters(owner);
  ensure(edges,"ambiguous callback adapter");
  const family=new Set([trait.binding.name]);
  for(;;){
    const before=family.size;
    for(const [from,to] of edges)if(family.has(to))family.add(from);
    if(before===family.size)break;
  }
  for(const key of owner.source().items.keys()){
    if(!family.has(key)||key===trait.binding.name)continue;
    graph.trait(contract(owner.find([key])!));
  }
  return mappingContract(graph,trait);
}
export function mappedAdapters(graph:TraitProjections,owner:RecordScope){
  const group=graph.groups.get(owner);
  if(!group?.associated)return;
  const to=adapters(owner)?.get(group.associated);
  if(!to)return;
  const b=owner.find([to]);
  if(!b||!decl(b).row.slice(0,decl(b).row.indexOf("{")).includes("Default"))return;
  const trait=contract(b);
  if(![...trait.constants.values()].some(c=>c.type.args.some(a=>a.name==="Self")))return;
  mappingFamily(graph,trait);
}

export function mappingContract(graph:TraitProjections,trait:Contract){
  const {binding,constants,methods,types}=trait,{owner}=binding;
  const g=graph.group(binding,graph.id(binding));
  ensure(!types.size&&constants.size===3&&methods.size===2,"unexpected callback trait");
  const [table,targets,safety]=constants.values(),[finalize,check]=methods.values();
  const mapping=table.type.binding;
  ensure(mapping?.kind==="type"&&mapping.owner===owner&&
    table.type.args.length===1&&table.type.args[0].name==="Self"&&!table.value&&!targets.value&&safety.value,
    "expected a stateful callback table");
  const d=decl(mapping),layout=shape(d.row.slice(d.start),
    "type @table<@arg> = &'static [(&'static [@symbol], @template, @stability, @accept<@arg>)];");
  ensure(layout&&layout.table===mapping.name&&layout.arg!=="C","invalid callback layout");
  const fn=owner.find([layout.accept]);
  ensure(fn?.kind==="type"&&fn.owner===owner,"unresolved callback");
  const f=decl(fn),pointer=shape(f.row.slice(f.start),
    "type @fn<@t> = for<'@a> fn(&mut @t, &mut @context<'_, '@a>, &@args);");
  ensure(pointer&&pointer.fn===fn.name&&pointer.t!=="C","invalid callback signature");
  const finish=shape(finalize,"fn @name(self, @cx: &mut @context<'_, '_>) -> Option<@out>;");
  const hook=shape(check,"fn @method(&self) -> Option<(@check, @span)> { None }");
  ensure(finish&&hook&&owner.prelude("Option")&&owner.prelude("None"),"expected a consuming method and optional hook");
  const h=owner.find([hook.check]);
  ensure(h?.kind==="type","unknown hook signature");
  const hd=decl(h),hs=shape(hd.row.slice(hd.start),"type @name = fn(&mut @ctx<'_, '_>, @span);");
  const span=owner.find([hook.span]);
  ensure(hs&&hs.name===h.name&&span?.kind==="struct"&&sameBinding(h.owner.find([hs.span]),span)&&
    owner.find([hs.ctx])&&sameBinding(h.owner.find([hs.ctx]),owner.find([hs.ctx])!),"invalid hook signature");
  const type=(name:string)=>associatedType(owner,[name]);
  function borrowed(name:string,kind:string){
    const b=owner.find([name]),u=g.uses.get(name);
    ensure(b&&b.kind===kind&&u&&u.local===b.name&&!u.glob&&sameBinding(owner.find(u.path),b),"bad input "+name);
    const spec=graph.ctx.typeImport(owner,u.path);
    graph.links.set(graph.id(b),{spec});
    g.imports.set(name,spec);
    return b;
  }
  const context=borrowed(pointer.context,"struct"),args=borrowed(pointer.args,"enum");
  borrowed(finish.context,"struct");borrowed(hs.ctx,"struct");
  for(const name of [pointer.context,pointer.args,finish.context,hs.ctx,h.name])g.borrowed.add(name);
  g.optional=true;
  g.imports.set(h.name,graph.id(h));
  g.callback={name:h.name,context:hs.ctx,span:hook.span};
  const symbol=type(layout.symbol),template=type(layout.template),stability=type(layout.stability);
  ensure(symbol.binding?.symbolType&&template.binding?.kind==="struct"&&stability.binding?.kind==="enum","invalid mapping metadata");
  graph.type(g,symbol);
  graph.dependency(g,template,undefined,true);
  graph.type(g,stability);
  graph.type(g,targets.type);
  graph.type(g,safety.type);
  graph.type(g,type(hook.span));
  graph.type(g,type(finish.out),span);
  graph.links.set(graph.id(binding),{spec:g.spec});
  graph.links.set(graph.id(mapping),{spec:g.spec});
  const [id,sep,choice,...more]=safety.value,def=owner.variant([id,choice]),safe=safety.type.binding;
  ensure(sep==="::"&&!more.length&&def&&safe&&def.name===safe.name&&def.owner===safe.owner&&
    graph.lookup(safe).model?.layout==="object"&&graph.lookup(safe).model?.members.get(def.variant)?.args.length===0,
    "invalid safety default");
  g.parts.set(fn.name,{source:f.row.join(" "),ts:"export type "+fn.name+"<"+pointer.t+", C, A> = (self: "+pointer.t+
    ", cx: C, args: A) => void;"});
  g.parts.set(mapping.name,{source:d.row.join(" "),ts:"export type "+mapping.name+"<"+layout.arg+
    ", C, A = "+pointer.args+"> = readonly (readonly [readonly "+symbol.name+"[], "+template.name+", "+stability.name+", "+fn.name+"<"+layout.arg+", C, A>])[];"});
  const entries=[
    "abstract readonly "+table.name+": "+mapping.name+"<this, C, A>;",
    "abstract readonly "+targets.name+": "+targets.type.name+";",
    "readonly "+safety.name+": "+safety.type.name+" = "+JSON.stringify(def.variant)+";",
    "abstract "+finish.name+"("+typeName(finish.cx)+": "+finish.context+"): Option<"+finish.out+">;",
    hook.method+"(): Option<["+h.name+", "+hook.span+"]> { return null; }"
  ];
  g.parts.set(binding.name,{source:decl(binding).row.join(" "),ts:"export abstract class "+binding.name+
    "<C extends "+context.name+", A = "+pointer.args+"> {\n"+indent(entries.join("\n"))+"\n}"});
  return {context,args,table,targets,symbol,template,stability,mapping,finish};
}
export type Mapping=ReturnType<typeof mappingContract>;

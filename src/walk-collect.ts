// Translate an ordered collector by binding its initializer, receiver,
// index comparison and inserted location independently of their names.
import {implementationItems} from "./associated-impl-syntax";
import {collections} from "./collection-types";
import {moduleSpec} from "./collection-graph";
import {binding} from "./flow-bindings";
import {sameBinding} from "./input-shapes";
import type {Row} from "./item-syntax";
import {decl,members,method} from "./receiver-types";
import {indent} from "./record-code";
import {recordFields,typeName} from "./record-fields";
import type {RecordIndex,RecordBinding} from "./record-index";
import {metadata,requireShape,type Capture} from "./record-repetitions";
import {recordInitializer} from "./record-syntax";
import {groupEnd} from "./rust";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";
import {remember} from "./visitor-body";
import {substitute} from "./visitor-walker";
import {WalkBody} from "./walk-body";
import {render} from "./walk-render";
import {setup} from "./walk-setup";

function orderedCollector(tokens:Row,ctx:RecordIndex){
  const p=implementationItems(tokens,["fn","struct","impl"]);
  need(p&&p.items.length===3&&p.items.every(i=>metadata(i.d.attrs)),"unsupported collector");
  const [f,s,i]=p.items;
  need(f.kind==="fn"&&s.kind==="struct"&&i.kind==="impl"&&!s.d.vis&&!i.d.vis,"unexpected collector items");
  const {scope}=ctx,a:Capture=Object.create(null);
  const fn=method(f.d,false,true);
  need(fn?.body&&!fn.generics.length&&!fn.predicates.length&&!fn.receiver&&fn.params.length===2,"invalid collector function");
  remember(a,"routine",fn.name);
  const [body,key]=fn.params;
  requireShape(body.type,"&@bodyType<'_>",a);
  requireShape(key.type,"@index",a);
  remember(a,"body",body.name);remember(a,"filter",key.name);
  requireShape(fn.result,"@set<@location>",a);
  const object=s.d.row,open=s.d.start+2;
  need(object[open]==="{"&&groupEnd(object,open)===object.length,"named record expected");
  remember(a,"struct",object[open-1]);
  const record=binding(scope,a.struct,"struct");
  need(record.owner===scope&&decl(record).row.join(" ")===object.join(" "),"unverified collector");
  const fields=recordFields(object.slice(open+1,-1)),data:Row=[];
  need(fields.size===2,"unexpected collector fields");
  for(const [k,field] of fields){
    need(!field.vis&&!field.initial,"invalid field");
    if(field.type.join("")===a.index)remember(a,"target",k);
    else{requireShape(field.type,"@set<@location>",a);remember(a,"storage",k);}
    data.push(typeName(k)+": "+field.type.join(""));
  }
  const b=fn.body;
  requireShape(b.slice(0,5),"let mut @v = @struct",a);
  need(b[5]==="{","expected record initializer");
  const end=groupEnd(b,5),init=recordInitializer(b.slice(6,end-1),fields.keys());
  need(!init.base,"unsupported struct update");
  const values=init.fields.map(({key,value,shorthand})=>{
    if(key===a.target){requireShape(value,"@filter",a);return shorthand?key:key+": "+a.filter;}
    requireShape(value,"@set::default()",a);
    return key+": "+a.set+".default(compare)";
  });
  requireShape(b.slice(end),"; @v.@entry(@body); @v.@storage",a);
  const impl=i.d.row,at=impl.indexOf("{",i.d.start);
  requireShape(impl.slice(i.d.start,at),"impl<'@region> @visitor<'@region> for @struct",a);
  const [member,...rest]=members(impl,at);
  need(member&&!rest.length&&!member.vis&&metadata(member.attrs),"invalid visitor implementation");
  const cb=method(member,true,true);
  need(cb?.body&&cb.receiver==="mut"&&!cb.generics.length&&!cb.predicates.length&&!cb.result.length&&cb.params.length===3,"invalid callback");
  remember(a,"local",cb.name);
  const args=cb.params.map(({name,type},j)=>{
    const role=["index","context","location"][j];
    need(type.length===1,"callback requires a plain parameter");
    const id=remember(a,role,type[0]);
    if(j===1){if(name!=="_")typeName(name);}
    else{
      need(name!=="_","missing callback argument");
      remember(a,j===0?"k":"pos",name);
    }
    return name+": "+id;
  });
  need(new Set(cb.params.map(p=>p.name)).size===3&&body.name!==key.name,"duplicate binding");
  requireShape(cb.body,"if @k==self.@target { self.@storage.insert(@pos); }",a);
  const trait=binding(scope,a.visitor,"trait"),root=binding(scope,a.bodyType,"struct").owner;
  const names=new Set([a.visitor,a.context,a.index,a.location,a.bodyType,a.set]);
  for(const u of p.groups.flat()){
    const actual=scope.find([u.local]);
    need(!u.glob&&names.delete(u.local)&&actual&&sameBinding(scope.find(u.path),actual),"invalid collector import");
    if(u.local===a.set)need(actual.external==="alloc::collections::btree::set::BTreeSet"||actual.external==="std::collections::BTreeSet","invalid BTreeSet");
    else need(sameBinding(([a.visitor,a.context].includes(u.local)?trait.owner:root).find([u.local]),actual),"shadowed collector input");
  }
  need(!names.size,"incomplete collector imports");
  const locals=[a.body,a.filter,a.v,a.routine,a.struct,a.set,"compare"];
  need(new Set(locals).size===locals.length,"conflicting collector name");
  const {spec,visitor}=publishWalker(ctx,trait,a);
  const pre=f.d.vis?"export ":"";
  const func=substitute(`function @routine(@body: @bodyType<unknown>, @filter: @index): @set<@location> {
    let @v = new @struct({ ${values.join(", ")} });
    @v.@entry(@body);
    return @v.self.@storage;
}`,a);
  const cls=substitute(`type @struct`,a)+"Data = { "+data.join(", ")+" };\n"+
    "class "+a.struct+"<$"+a.region+"> extends "+a.visitor+"<$"+a.region+"> {\n"+
    indent("constructor(readonly self: "+a.struct+"Data) { super(); }\n"+
    a.local+"("+args.join(", ")+") {\n"+indent(substitute("if (@k === this.self.@target) {\n    this.self.@storage.insert(@pos);\n}",a))+"\n}")+"\n}";
  return [...p.notes(f.at),"import { "+a.set+" } from "+JSON.stringify(collections)+";",
    "import { "+a.context+", "+a.visitor+" } from "+JSON.stringify(visitor)+";",
    "import { "+a.bodyType+", "+a.index+", "+a.location+", compare } from "+JSON.stringify(spec)+";","",
    ...p.notes(s.at),pre+func,"",...p.notes(Infinity),cls,""].join("\n");
}

export function walkingCollector(tokens:Row,index:()=>RecordIndex){
  if(!tokens.includes("BTreeSet")||!tokens.includes("impl")||!tokens.includes("insert"))return;
  try{return orderedCollector(tokens,index());}
  catch(e){if(!(e instanceof SyntaxError))throw e;}
}

export function publishWalker(ctx:RecordIndex,trait:RecordBinding,a:Capture){
  const w=setup(ctx,trait,a),c=new WalkBody(ctx,w);
  c.visit(a.entry);
  return publishWalkBody(c);
}

export function publishWalkBody(c:WalkBody){
  const {ctx,w:{root,trait}}=c;
  const {data:inputs,visit,spec}=render(c),visitor=moduleSpec(trait.owner)+"/walk";
  checkSimilarity(root.id+"::walk",inputs.source,inputs.ts);
  checkSimilarity(trait.owner.id+"::walk",visit.source,visit.ts);
  ctx.provide(root,"walk",inputs.ts,spec);
  ctx.provide(trait.owner,"walk",visit.ts,visitor);
  // Rust monomorphizes trait defaults for concrete receivers. Two clients
  // requiring incompatible methods on Body/Place must not merge their shapes
  // in the same AOT walker. Share one specialization per input contract,
  // independent of the source path, impl name and consumer's aliases.
  // Methods still call through this and use the original virtual overrides.
  const forInputs=(contract:string)=>{
    need(contract.length>0,"empty visitor contract");
    const key=Bun.hash(contract).toString(16),path=visitor+"/"+key;
    ctx.provide(trait.owner,"walk."+key,visit.ts,path);
    return path;
  };
  return {spec,visitor,methods:visit.ts,data:inputs.ts,forInputs};
}

// Typed read / collect / edit passes over a graph. Resolve the indexed
// data, analysis, successor iterator and constructor in their own scopes.
import {implementationItems,type Entry} from "./associated-impl-syntax";
import {BodyReader} from "./body-syntax";
import {moduleSpec,publishPortions} from "./collection-graph";
import {collections} from "./collection-types";
import {binding} from "./flow-bindings";
import {unitImpl,type UnitImpl} from "./flow-traits";
import {sameBinding} from "./input-shapes";
import type {Row} from "./item-syntax";
import {formals,method,type Method} from "./receiver-types";
import {indent} from "./record-code";
import {typeName} from "./record-fields";
import type {RecordBinding,RecordIndex,RecordScope} from "./record-index";
import {metadata,requireShape,shape,type Capture} from "./record-repetitions";
import {availableMethods} from "./shared-storage";
import {checkSimilarity} from "./similarity";
import {publicField,remember} from "./visitor-body";
import {indexedPolicy,type IndexedPolicy} from "./visitor-policy";
import {IndexedOps,local,requireOp as check} from "./visitor-index-ops";

function predicates(scope:RecordScope,items:Entry[],a:Capture){
  const helpers=new Map<string,Method>();
  for(const {kind,d} of items){
    if(kind!=="fn")continue;
    const fn=method(d);
    check(fn&&!d.vis&&!fn.generics.length&&!fn.predicates.length&&!fn.receiver&&fn.params.length===3&&
      fn.result.join("")==="bool"&&scope.primitive("bool")&&fn.body&&d.row[d.start]==="fn"&&!helpers.has(fn.name),"predicate");
    requireShape(fn.params[0].type,"&@analysis<@index>",a);
    requireShape(fn.params[1].type,"@index",a);
    requireShape(fn.params[2].type,"&@entry<'_>",a);
    helpers.set(typeName(fn.name),fn);
  }
  check(helpers.size,"missing index predicates");
  return helpers;
}

function fields(impl:UnitImpl,a:Capture){
  const body=impl.run.body!;
  // Discover roles from the receiver path, without binding a particular
  // name for the body, its table, its terminator or any constructor.
  for(let i=0;i<body.length;i++){
    if(body[i]===a.body&&body[i+1]==="."&&body[i+3]==="."&&body[i+4]==="iter_enumerated")
      remember(a,"field",body[i+2]);
    if(body[i]==="matches"&&body[i+1]==="!"&&body[i+2]==="("&&body[i+4]==="."&&body[i+6]==="."&&body[i+8]===","){
      remember(a,"header",body[i+5]);
      remember(a,"kind",body[i+7]);
    }
  }
  check(a.field&&a.header&&a.kind,"missing collection or tag path");
}

function methods(ctx:RecordIndex,p:IndexedPolicy,a:Capture){
  const scope=ctx.scope,b=binding(scope,a.analysis,"struct"),form=formals(b);
  check(form.params.length===1&&a.entry===p.entry.name&&a.index===p.index.name,"analysis type parameters");
  const loaded=ctx.load(b.owner);
  check(loaded&&loaded.includes("export class "+b.name+"<"),"untranslated analysis");
  for(const [name,{fn}] of availableMethods(p.storage)){
    if(fn.receiver!=="shared"||fn.params.length)continue;
    if(shape(fn.result,"&@analysis<@index>",{...a})&&sameBinding(p.storage.owner.find([a.analysis]),b)&&
        sameBinding(p.storage.owner.find([a.index]),p.index))
      remember(a,"analysisOp",name);
  }
  for(const [name,{fn}] of availableMethods(b)){
    if(fn.receiver!=="shared"||fn.result.join("")!=="bool"||!b.owner.primitive("bool")||
      fn.params.some(arg=>arg.type.join("")!==form.params[0][0])||!loaded.includes(name+"("))continue;
    if(fn.params.length===1)remember(a,"unary",name);
    if(fn.params.length===2)remember(a,"binary",name);
  }
  const enumerate=availableMethods(p.slice).get("iter_enumerated")?.fn,params=formals(p.slice).params;
  check(enumerate?.receiver==="shared"&&!enumerate.params.length&&params.length===2,"enumeration");
  requireShape(enumerate.result,"impl DoubleEndedIterator<Item=(@key,&@row)>+ExactSizeIterator",
    {key:params[0][0],row:params[1][0]});
  const header=p.header,edges=availableMethods(header).get("successors")?.fn;
  check(edges?.receiver==="shared"&&!edges.params.length&&edges.body&&sameBinding(header.owner.find([a.index]),p.index),
    "successor iterator");
  requireShape(edges.body,"self.@kind.@edges()",a);
  requireShape(edges.result,"@iterator<'_>",a);
  // The successor alias may live behind a re-export in the same module.
  const it=header.owner.find([a.iterator]);
  check(it&&it.kind==="type"&&it.name===a.iterator,"successor type");
  const sourceItems=it.owner===header.owner?it.owner.source():it.owner.inlineSource?.(header.owner);
  const alias=sourceItems?.items.get(it.name);
  check(alias?.vis==="pub","successor alias");
  requireShape(alias.row.slice(alias.start),"type @iterator<'@region> =impl DoubleEndedIterator<Item=@index>+'@region;",a);
  check(sameBinding(it.owner.find([a.index]),p.index),"successor index");
  const {graph}=p,element=graph.info.b;
  a.items=graph.record.retention.sequence;
  a.element=element.name;
  a.variants=graph.tags.root.name;
  const init=availableMethods(element).get("new")?.fn;
  check(init&&!init.receiver&&init.params.length===2&&init.result.join("")==="Self"&&
    graph.element.ts.includes(init.name+"<"),"element constructor");
  a.create=init.name;
  const [source,kind]=init.params;
  requireShape(kind.type,"@variants<'@life>",a);
  requireShape(source.type,"@sourceType",a);
  a.source=source.name;
  requireShape(publicField(header,a.source).type,"@sourceType",a);
  const info=binding(element.owner,a.sourceType,"struct");
  check(info.owner===p.root.owner&&sameBinding(header.owner.find([a.sourceType]),info)&&
    sameBinding(element.owner.find([a.variants]),graph.tags.root)&&a.analysisOp&&a.unary&&a.binary&&a.edges===edges.name,
    "analysis and statement providers");
  return b;
}

function contracts(ctx:RecordIndex,p:IndexedPolicy,a:Capture,dep:string){
  const root=moduleSpec(p.root.owner),life="$"+a.life,entry=a.entry+"<"+life+">";
  const key='import("'+root+'").'+a.index;
  const text=[
    'export type { '+a.receiver+' } from "'+p.model.inputs+'";',"",
    "export type "+entry+' = import("'+root+'").'+entry+" & {",
    "    "+a.header+": {",
    '        '+a.kind+': import("'+p.tagSpec+'").'+a.choices+"<"+life+">;",
    '        '+a.source+': import("'+root+'").'+a.sourceType+";",
    '        '+a.edges+'(): import("'+collections+'").Iterator<'+key+">;",
    "    };","};","",
    "export type "+a.bodyType+"<"+life+"> = {",
    '    '+a.field+': Pick<import("'+collections+'").IndexedRows<'+key+', '+entry+'>, "iter_enumerated"> & {',
    '        '+a.analysisOp+'(): import("'+dep+'").'+a.analysis+"<"+key+">;",
    "        "+a.borrow+"(): "+entry+"[];",
    "    };",'} & import("'+root+'").'+a.bodyType+"<"+life+">;",""
  ];
  return ctx.inputs(ctx.scope,text.join("\n"));
}

function translate(tokens:Row,ctx:RecordIndex){
  const plan=implementationItems(tokens,["struct","impl","fn"]);
  if(!plan||plan.items.some(({d})=>!metadata(d.attrs)))return;
  const {scope}=ctx,units=plan.items.filter(t=>t.kind==="struct"),items=plan.items.filter(t=>t.kind==="impl");
  if(units.length!==1||!units[0].d.vis||items.length!==1)return;
  const unit=units[0].d,item=items[0],impl=unitImpl(scope,item.d,true);
  const a:Capture={name:impl.name,life:impl.life.slice(1),receiver:impl.receiver.name,
    body:impl.run.params[1].name,bodyType:impl.data.name};
  requireShape(unit.row.slice(unit.start),"struct @name;",a);
  const helpers=predicates(scope,plan.items,a);
  fields(impl,a);
  const p=indexedPolicy(ctx,impl,a),{graph,model,tags,tagSpec}=p,b=methods(ctx,p,a);
  const expected=new Map<string,RecordBinding>([
    [a.receiver,impl.receiver.binding!],[a.bodyType,p.root],[a.index,p.index],[a.entry,p.entry],[a.element,graph.info.b],
    [a.choices,tags.root],[a.variants,graph.tags.root],[model.info.name,model.info.b],[a.analysis,b]
  ]);
  const imported=new Set(expected.keys());
  const ops=new IndexedOps(scope,p,a,new Set(helpers.keys()),imported);
  const output=new Map<string,string>();
  for(const [name,helper] of helpers){
    const [d,i,e]=helper.params,env=new Map();
    const args=[local(env,d.name,"analysis")+": "+a.analysis+"<"+a.index+">",
      local(env,i.name,"index")+": "+a.index,local(env,e.name,"entry")+": "+a.entry+"<unknown>"];
    const body=ops.visit(new BodyReader(helper.body!).read(),env,"bool");
    output.set(name,"function "+name+"("+args.join(", ")+"): boolean {\n"+indent(body)+"\n}");
  }
  const env=new Map();
  local(env,a.body,"body");
  const code=ops.visit(new BodyReader(impl.run.body!).read(),env,"void");
  check([...helpers.keys()].every(k=>ops.called.has(k)),"unused predicate");
  const dep=ctx.link(b.owner,moduleSpec(b.owner)),spec=contracts(ctx,p,a,dep);
  const api=ctx.relative(impl.trait.via,"api",true);
  const imports=new Map<string,Row>();
  function add(id:string,spec:string){
    if(!imports.has(spec))imports.set(spec,[]);
    imports.get(spec)!.push(id);
  }
  let span=impl.span;
  for(const u of plan.groups.flat()){
    check(!u.glob&&!u.selfImport,"import form");
    const n=u.local;
    if(n===span&&u.path.join("::")==="tracing::instrument"){
      add(n,"@rc2ts/flow");span=undefined;continue;
    }
    const target=expected.get(n);
    check(target&&sameBinding(scope.find(u.path),target),"unverified import "+n);
    expected.delete(n);
    add(n,n===a.analysis?dep:n===a.receiver||n===a.bodyType||n===a.entry?spec:
      n===a.choices?tagSpec:n===model.info.name?api:n===a.element?moduleSpec(graph.info.b.owner):moduleSpec(p.root.owner));
  }
  check(!span&&!expected.size,"incomplete imports");
  for(const name of ops.flow)add(name,"@rc2ts/flow");
  for(const name of ops.collections)add(name,collections);
  const out=[...plan.notes(plan.items[0].at),...[...imports].map(([spec,names])=>
    'import { '+names.join(", ")+' } from "'+spec+'";'),'import * as crate from "'+api+'";'];
  const first=typeName(impl.run.params[0].name),life=impl.life;
  const work=impl.span?impl.span+'("'+impl.run.name+'", () => {\n'+indent(code)+"\n});":code;
  const run=impl.run.name+"("+first+": "+a.receiver+"<"+life+">, "+a.body+": "+a.bodyType+"<"+life+">) {\n"+
    indent(work)+"\n}";
  for(const part of plan.items){
    if(part.kind==="struct")continue;
    out.push("",...plan.notes(part.at+1));
    if(part.kind==="fn")out.push(...plan.notes(part.at+part.d.row.length),output.get(part.d.row[part.d.start+1])!);
    else{
      const names=part.d.row,methods=[impl.run,impl.check].sort((l,r)=>names.indexOf(l.name)-names.indexOf(r.name));
      out.push("export class "+a.name+"<"+life+"> extends crate."+impl.trait.name+"<"+life+"> {",
        '    readonly type_name = "'+a.name+'";');
      for(const fn of methods){
        const notes=plan.notes(part.at+names.indexOf(fn.name)+fn.decl.row.length-fn.decl.start-1);
        out.push(indent([...notes,fn===impl.run?run:model.policy].join("\n")));
      }
      out.push("}");
    }
  }
  checkSimilarity(tags.root.owner.id+"::"+a.choices,tags.source,tags.ts);
  ctx.provide(tags.root.owner,"variants."+a.choices,tags.ts,tagSpec);
  publishPortions(ctx,[...graph.portions,...model.portions]);
  return [...out,...plan.notes(Infinity)].join("\n")+"\n";
}

export function indexedVisitor(tokens:Row,index:()=>RecordIndex){
  if(!tokens.includes("impl")||!tokens.includes("iter_enumerated")||!tokens.includes("filter_map")||!tokens.includes("matches"))return;
  try{return translate(tokens,index());}
  catch(e){if(!(e instanceof SyntaxError))throw e;}
}

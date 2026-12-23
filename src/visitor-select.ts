// A policy-driven pass filters an input sequence, then applies an
// independently translated collector to other records in the same body.
import {implementationItems} from "./associated-impl-syntax";
import {moduleSpec,publishPortions} from "./collection-graph";
import {binding} from "./flow-bindings";
import {unitImpl} from "./flow-traits";
import {sameBinding} from "./input-shapes";
import type {Row} from "./item-syntax";
import {decl,method,type Method} from "./receiver-types";
import {indent} from "./record-code";
import {typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {matchRows,metadata,requireShape,type Capture} from "./record-repetitions";
import {checkSimilarity} from "./similarity";
import {remember} from "./visitor-body";
import {visitorDefinition} from "./visitor-collect";
import {optionMatch,policyGraph,type PolicyGraph} from "./visitor-policy";
import {retainGuard,retainHelper} from "./visitor-retention";
import {bindingParts,forParts,outside,statements} from "./visitor-syntax";

function collector(ctx:RecordIndex,fn:Method,a:Capture){
  if(fn.receiver||fn.generics.length||fn.predicates.length||fn.params.length!==1||fn.result.length||!fn.body)
    throw SyntaxError("invalid filtering helper");
  const [body]=fn.params;
  requireShape(body.type,"&mut @bodyType<'_>",a);
  for(const s of statements(fn.body)){
    if(s.kind==="let"){
      const {value}=bindingParts(s.head);
      const callee:Capture={body:body.name};
      requireShape(value,"@collector(@body)",callee);
      remember(a,"collector",typeName(callee.collector));
    }else if(s.kind==="for"){
      const route:Capture={body:body.name};
      requireShape(forParts(s.head).value,"@body.@field.@borrow()",route);
      if(a.field&&(route.field!==a.field||route.borrow!==a.borrow))throw SyntaxError("mixed collection views");
      a.field=typeName(route.field);
      a.borrow=typeName(route.borrow);
    }
  }
  if(!a.field||!a.collector)throw SyntaxError("missing filtering inputs");
  const b=binding(ctx.scope,a.collector,"fn"),owner=b.owner;
  const def=visitorDefinition(owner.source().tokens,owner),input=method(decl(b));
  if(!def||!input||input.decl.vis!=="pub"||input.params.length!==1||!def.functions.has(b.name)||
     !sameBinding(ctx.scope.find([a.bodyType]),binding(owner,def.a.bodyType,"struct"))||def.a.bodyType!==a.bodyType)
    throw SyntaxError("unverified collection provider");
  const loaded=ctx.load(owner);
  if(!loaded?.includes(def.functions.get(b.name)!))throw SyntaxError("missing translated collector");
  for(const key of ["sequence","record","index"])remember(a,key,def.a[key]);
  return {b,set:def.set,key:def.key};
}

// This is an input contract only. Reuse the existing MIR, visitor and
// pass-manager providers. Narrow the opaque terminator only at the
// additional field that the guarded arm reads.
function inputs(ctx:RecordIndex,p:PolicyGraph,a:Capture,view:string){
  const root=moduleSpec(p.root.owner),body=a.bodyType,life="$"+a.life;
  const entry='import("'+root+'").'+p.entry.name+"<"+life+">";
  const tags='import("'+p.tagSpec+'").'+p.tags.root.name+"<"+life+">";
  if(!a.count||!p.model.inputs.startsWith("."))throw SyntaxError("missing collection inputs");
  const text=[
    'export type { '+a.receiver+' } from "'+p.model.inputs+'";',"",
    "export type "+body+"<"+life+"> = {","    readonly "+a.count+": number;",
    "    "+a.field+": {",
    "        "+a.borrow+"(): ("+entry+" & { "+a.header+": { "+a.kind+": "+tags+" } })[];",
    "    };",
    '} & import("'+view+'").'+body+"<"+life+'> & import("'+root+'").'+body+"<"+life+">;",""
  ];
  return ctx.inputs(ctx.scope,text.join("\n"));
}

function translate(tokens:Row,ctx:RecordIndex){
  const plan=implementationItems(tokens,["struct","impl","fn"]);
  if(!plan||plan.items.some(t=>!metadata(t.d.attrs)))return;
  const units=plan.items.filter(t=>t.kind==="struct"),items=plan.items.filter(t=>t.kind==="impl");
  const [unit]=units,[item]=items;
  if(units.length!==1||!unit.d.vis||items.length!==1)return;
  const {scope}=ctx,impl=unitImpl(scope,item.d);
  const uses=plan.groups.flat(),globs=uses.filter(u=>u.glob);
  if(globs.length!==1||uses.some(u=>u.selfImport))return;
  const a:Capture={name:impl.name,life:impl.life.slice(1),receiver:impl.receiver.name,
    body:impl.run.params[1].name,bodyType:impl.data.name,ns:typeName(globs[0].path.at(-1)!)};
  requireShape(unit.d.row.slice(unit.d.start),"struct @name;",a);
  const helpers=new Map<typeof item,Method>(),names=new Set<string>();
  let filter:ReturnType<typeof collector>|undefined;
  for(const part of plan.items){
    if(part.kind!=="fn")continue;
    const fn=method(part.d);
    if(!fn||names.has(fn.name))return;
    filter=collector(ctx,fn,a);
    helpers.set(part,fn);
    names.add(fn.name);
  }
  if(!filter||names.has(filter.b.name))return;
  const foreign=filter.b;
  const rows=[...statements(impl.run.body!)];
  if(rows[0]?.kind!=="match")return;
  const guarded=matchRows(["match","{",...rows[0].block!,"}"],1,true)?.filter(r=>r.pattern.includes("if"));
  if(guarded?.length!==1)return;
  const arm=guarded[0].pattern;
  requireShape(arm.slice(outside(arm,"if")),"if let @choices::@case{..}=@body.@field[@origin].@header.@kind",a);
  const policy=policyGraph(ctx,impl,a),{graph,model,tags,read,root,tagSpec}=policy;
  const view=moduleSpec(root.owner)+"/view";
  const lines:Row=[];
  let called=false;
  for(const [i,row] of rows.entries()){
    if(i===0)lines.push(optionMatch(ctx,row.block!,policy,a));
    else if(row.kind==="expression"&&row.head[0]===a.body)lines.push(retainGuard(scope,row.head,root,a));
    else if(row.kind==="expression"){
      const call:Capture={body:a.body};
      requireShape(row.head,"@name(@body)",call);
      if(!names.has(call.name))throw SyntaxError("unverified pass call");
      lines.push(call.name+"("+a.body+");");
      called=true;
    }else throw SyntaxError("unsupported pass statement");
  }
  if(!called)return;
  const provider=ctx.relative(impl.trait.via,"api",true),inputsSpec=inputs(ctx,policy,a,view);
  const imports:Row=[],expected=new Set([a.receiver,foreign.name,read.name,model.info.name]);
  for(const u of uses){
    if(u.glob){
      for(const name of [a.bodyType,a.origin,a.choices,a.index]){
        if(!sameBinding(scope.find([...u.path,name]),binding(root.owner,name)))
          throw SyntaxError("unverified glob input "+name);
      }
      imports.push('import * as '+a.ns+' from "'+view+'";','import { '+a.choices+' } from "'+tagSpec+'";');
      continue;
    }
    if(!expected.delete(u.local))throw SyntaxError("unverified pass import");
    const b=scope.find(u.path);
    if(u.local===a.receiver&&sameBinding(b,impl.receiver.binding!)){
      imports.push('import { '+a.bodyType+', '+a.receiver+' } from "'+inputsSpec+'";');
    }else if(u.local===foreign.name&&sameBinding(b,foreign)){
      imports.push('import { '+u.local+' } from "'+ctx.link(foreign.owner,moduleSpec(foreign.owner))+'";');
    }else if(u.local===read.name&&sameBinding(b,policy.selector.binding)){
      imports.push('import { '+u.local+' } from "'+ctx.typeImport(scope,u.path)+'";');
    }else if(u.local===model.info.name&&sameBinding(b,model.info.b)){
      imports.push('import { '+u.local+' } from "'+provider+'";');
    }else throw SyntaxError("incorrect pass input path");
  }
  if(expected.size)throw SyntaxError("incomplete pass inputs");
  imports.push('import * as crate from "'+provider+'";');
  const first=typeName(impl.run.params[0].name),life=impl.life;
  const run=impl.run.name+"("+first+": "+a.receiver+"<"+life+">, "+a.body+": "+a.bodyType+"<"+life+">) {\n"+
    indent(lines.join("\n"))+"\n}";
  const head="export class "+a.name+"<"+life+"> extends crate."+impl.trait.name+"<"+life+"> {";
  const pass=[head,'    readonly type_name = "'+a.name+'";',indent(model.policy),indent(run),"}"].join("\n");
  const out=[...plan.notes(plan.items[0].at),...imports];
  for(const part of plan.items){
    if(part===item)continue;
    out.push("",...plan.notes(part.at+1),part===unit?pass:retainHelper(helpers.get(part)!,policy,a,filter));
  }
  checkSimilarity(tags.root.owner.id+"::"+a.choices,tags.source,tags.ts);
  ctx.provide(tags.root.owner,"variants."+a.choices,tags.ts,tagSpec);
  publishPortions(ctx,[...graph.portions,...model.portions]);
  return [...out,...plan.notes(Infinity)].join("\n")+"\n";
}

export function selectingVisitor(tokens:Row,index:()=>RecordIndex){
  if(!tokens.includes("impl")||!tokens.includes("retain")||!tokens.includes("matches")||!tokens.includes("match"))return;
  try{return translate(tokens,index());}
  catch(e){if(!(e instanceof SyntaxError))throw e;}
}

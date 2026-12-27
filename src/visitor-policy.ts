// Resolve a guarded unit-enum match against the checked session and an
// indexed collection. A read may use the mutable accessor only after
// proving that Deref selects exactly the same field and keeps its cache.
import {collectionGraph,moduleSpec} from "./collection-graph";
import {sharedVectorView} from "./collection-types";
import {visitorLoop} from "./filter-visitors";
import {binding} from "./flow-bindings";
import {flowTrait,matchedOption,type UnitImpl} from "./flow-traits";
import {sameBinding} from "./input-shapes";
import type {Row} from "./item-syntax";
import {implementations} from "./receiver-inputs";
import {decl,formals,members} from "./receiver-types";
import {indent} from "./record-code";
import {pathAt,typeName,variants} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {matchRows,requireShape,shape,type Capture} from "./record-repetitions";
import {availableMethods} from "./shared-storage";
import {variantMap} from "./variant-map";
import {publicField} from "./visitor-body";
import {indexOrigin} from "./visitor-records";
import {outside} from "./visitor-syntax";

type Graph=ReturnType<typeof collectionGraph>;

function sharedIndex(graph:Graph,a:Capture){
  const storage=graph.container.get(a.field)?.binding;
  const view=graph.holder.ops.get(a.borrow),[key,entry]=view?.args??[];
  if(!storage||!view?.binding||!entry?.binding||!key?.binding?.indexType)
    throw SyntaxError("not a projected indexed collection");
  const method=availableMethods(storage).get(a.borrow)?.fn;
  if(!method?.body)throw SyntaxError("missing mutable accessor");
  const vars:Capture={...a,index:key.name,item:entry.name};
  requireShape(method.body,"&mut self.@data",vars);
  const derefs=[...implementations(storage)].filter(({trait})=>{
    if(!trait.length)return false;
    const {path,end}=pathAt(trait);
    return end===trait.length&&/^(?:core|std)::ops::(?:deref::)?Deref$/.test(storage.owner.find(path)?.external??"");
  });
  if(derefs.length!==1)throw SyntaxError("missing collection deref");
  const [target,deref,...rest]=members(derefs[0].row,derefs[0].open);
  if(!target||!deref||rest.length)throw SyntaxError("unexpected collection deref");
  requireShape(target.row.slice(target.start),"type Target=@slice<@index,@item<'@life>>;",vars);
  requireShape(deref.row.slice(deref.start),"fn deref(&self)->&@slice<@index,@item<'@life>>{&self.@data}",vars);
  const slice=binding(storage.owner,vars.slice,"struct");
  const origin=indexOrigin(key.binding.owner,key.name);
  if(!sharedVectorView(view.binding,slice)||!origin||a.origin&&origin.name!==a.origin)
    throw SyntaxError("unverified indexed access");
  return {entry:entry.binding,index:key.binding,slice,storage};
}

export function indexedPolicy(ctx:RecordIndex,impl:UnitImpl,a:Capture){
  // Sibling passes over this same field must agree on the shared record
  // representation, independent of translation order.
  const routes=new Map<string,ReturnType<typeof visitorLoop>>();
  const model=flowTrait(ctx,impl,(scope,item)=>{
    const route=visitorLoop(scope,item);
    if(route.loop.field===a.field&&(!a.borrow||route.loop.borrow===a.borrow))
      routes.set(JSON.stringify([route.loop,route.source]),route);
  });
  if(routes.size!==1)throw SyntaxError("ambiguous visitor contract");
  const [route]=routes.values(),root=impl.data.binding!;
  a.borrow=route.loop.borrow;
  const graph=collectionGraph(ctx,root,route.loop,new Set([route.source]));
  const access=sharedIndex(graph,a),{entry}=access;
  const middle=publicField(entry,a.header),header=binding(entry.owner,middle.type[0],"struct");
  const end=publicField(header,a.kind),choice=binding(header.owner,end.type[0],"enum");
  requireShape(middle.type,"@headType<'@life>",a);
  requireShape(end.type,"@choices<'@life>",a);
  const tags=variantMap(ctx,choice);
  const tagSpec=moduleSpec(choice.owner)+"/"+typeName(choice.name);
  return {model,graph,header,...access,tags,tagSpec,root};
}
export type IndexedPolicy=ReturnType<typeof indexedPolicy>;

export function policyGraph(ctx:RecordIndex,impl:UnitImpl,a:Capture){
  const policy=indexedPolicy(ctx,impl,a),{model}=policy,[read]=model.reads;
  if(model.reads.length!==1||read.kind!=="enum"||!a.origin)throw SyntaxError("missing visitor selector");
  const selector=matchedOption(ctx.scope,impl,read,model.field);
  return {...policy,selector,read};
}
export type PolicyGraph=ReturnType<typeof policyGraph>;

// An arm with a guard must fall through to the next arm for that same
// variant when its guard is false. Emit one JS case per variant.
export function optionMatch(ctx:RecordIndex,block:Row,policy:PolicyGraph,a:Capture){
  const {selector,tags}=policy,b=selector.binding,options=variants(decl(b).row.slice(formals(b).end+1,-1));
  const rows=matchRows(["match","{",...block,"}"],1,true);
  if(!rows?.length)throw SyntaxError("missing option arms");
  const lines:Row=[],guards=new Map<string,string>();
  for(const {pattern,expr} of rows){
    const at=outside(pattern,"if"),unit=shape(pattern.slice(0,at),"@mode::@value",{mode:b.name});
    const variant=unit&&ctx.scope.variant([unit.mode,unit.value]);
    if(!unit||!variant||variant.owner!==b.owner||variant.name!==b.name||
       !options.has(unit.value)||expr.length&&expr.join("")!=="return")throw SyntaxError("invalid option match");
    const result=expr.length?"return;":"break;";
    if(at<pattern.length){
      requireShape(pattern.slice(at),"if let @choices::@case{..}=@body.@field[@origin].@header.@kind",a);
      const choice=ctx.scope.variant([a.choices,a.case]);
      if(guards.has(unit.value)||!choice||choice.owner!==tags.root.owner||choice.name!==tags.root.name||
         !tags.conditions.has(a.case)||!sameBinding(ctx.scope.find([a.origin]),binding(policy.root.owner,a.origin,"const")))
        throw SyntaxError("invalid discriminant test");
      const indexed=a.body+"."+a.field+"."+a.borrow+"()["+a.ns+"."+a.origin+"]";
      const condition=indexed+"."+a.header+"."+a.kind+".tag === "+a.choices+"."+a.case;
      guards.set(unit.value,"if ("+condition+") "+result);
    }else{
      options.delete(unit.value);
      const guard=guards.get(unit.value);
      guards.delete(unit.value);
      lines.push("case "+unit.mode+"."+unit.value+":"+(guard?"\n"+indent(guard+"\n"+result):" "+result));
    }
  }
  if(guards.size||options.size)throw SyntaxError("incomplete option match");
  return "switch ("+selector.path.join(".")+") {\n"+indent(lines.join("\n"))+"\n}";
}

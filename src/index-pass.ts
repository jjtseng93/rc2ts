// Shared policy, graph and source-order checks for mutable unit passes.
// Match the operation before resolving or publishing any dependencies.
import {implementationItems} from "./associated-impl-syntax";
import {publishPortions} from "./collection-graph";
import {unitImpl} from "./flow-traits";
import {sameBinding} from "./input-shapes";
import type {Row} from "./item-syntax";
import {decl,formals} from "./receiver-types";
import {indent} from "./record-code";
import {variants} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {shape,requireShape,type Capture} from "./record-repetitions";
import {checkSimilarity} from "./similarity";
import {publicField} from "./visitor-body";
import {requireOp as check} from "./visitor-index-ops";
import {indexedPolicy} from "./visitor-policy";
import {substitute} from "./visitor-walker";

export function unitPass(tokens:Row,get:()=>RecordIndex,helper=false){
  const plan=implementationItems(tokens,["struct","impl","fn"]);
  if(!plan||plan.items.length!==(helper?3:2)||helper&&plan.items[2].kind!=="fn")return;
  const [unit,trait]=plan.items;
  if(unit.kind!=="struct"||trait.kind!=="impl"||trait.d.row[trait.d.start]!=="impl")return;
  const a:Capture=Object.create(null);
  if(!shape(unit.d.row,"pub(super) struct @name;",a))return;
  const ctx=get(),scope=ctx.scope;
  let impl;
  try{impl=unitImpl(scope,trait.d);}
  catch(e){if(e instanceof SyntaxError)return;throw e;}
  if(impl.name!==a.name)return;
  a.body=impl.run.params[1].name;
  Object.assign(a,{life:impl.life.slice(1),receiver:impl.receiver.name,bodyType:impl.data.name,run:impl.run.name,trait:impl.trait.name});
  return {unit,trait,plan,ctx,scope,impl,a};
}
export type UnitPass=NonNullable<ReturnType<typeof unitPass>>;

export function checkedGraph(pass:UnitPass,extra:Row){
  const {ctx,impl,a,plan,scope}=pass;
  const p=indexedPolicy(ctx,impl,a),{model,tags,graph}=p;
  const uses=plan.groups.flat(),glob=uses.filter(u=>u.glob);
  const expected=new Set([...extra,a.receiver,model.info.name]);
  check(glob.length===1&&sameBinding(scope.find([...glob[0].path,a.bodyType]),p.root)&&
    uses.every(u=>u.glob||!u.selfImport&&expected.delete(u.local))&&!expected.size&&
    (!a.entry||a.entry===p.entry.name)&&sameBinding(scope.find([a.choices]),tags.root),"pass imports");
  Object.assign(a,{policy:model.info.name,index:p.index.name,entry:p.entry.name});
  requireShape(publicField(p.entry,a.items).type,"ThinVec<@statement<'@life>>",a);
  const options=variants(decl(tags.root).row.slice(formals(tags.root).end+1,-1),
    attr=>["type_foldable(identity)","type_visitable(ignore)"].includes(attr.join("")));
  check(sameBinding(tags.root.owner.find([a.index]),p.index)&&a.statement===graph.info.b.name,"pass record inputs");
  return {p,options,api:ctx.relative(impl.trait.via,"api",true)};
}

export function renderPass(pass:UnitPass,graphView:ReturnType<typeof checkedGraph>,names:string,
  run:(before:(id:string)=>Row)=>string,helper?:(notes:(at:number)=>Row)=>string){
  const {plan,unit,trait,ctx,a,scope,impl}=pass;
  const {api,p:{tags,graph,model,tagSpec}}=graphView;
  const code=(s:string)=>substitute(s,a);
  const out=[...plan.notes(unit.at+1),
    code("import { "+names+" } from ")+JSON.stringify(ctx.relative(scope,"imports"))+';',
    'import * as crate from "'+api+'";',"",
    code('export class @name<$@life> extends crate.@trait<$@life> {'),
    code('    readonly type_name = "@name";')];
  const methods=[impl.check,impl.run].sort((l,r)=>trait.d.row.indexOf(l.name)-trait.d.row.indexOf(r.name));
  for(const fn of methods){
    const start=trait.d.row.indexOf(fn.name),end=trait.at+start+fn.decl.row.length-fn.decl.start-1;
    if(fn===impl.check)out.push(indent([...plan.notes(end),model.policy].join("\n")));
    else{
      const before=(id:string)=>plan.notes(trait.at+trait.d.row.indexOf(id,start)+1);
      out.push(run(before),...plan.notes(end).map(comment=>"    "+comment));
    }
  }
  out.push("}");
  if(helper)out.push("",helper(plan.notes));
  checkSimilarity(tags.root.owner.id+"::"+a.choices,tags.source,tags.ts);
  ctx.provide(tags.root.owner,"variants."+a.choices,tags.ts,tagSpec);
  publishPortions(ctx,[...graph.portions,...model.portions]);
  return [...out,...plan.notes(Infinity),""].join("\n");
}

// A category is returned, never reconstructed from its discriminant.
// The input projection likewise retains all payloads. Matching a
// wildcard field only allows the method to skip reading that field.
import {BodyReader,type Expr} from "./body-syntax";
import type {Item,bodyItems} from "./body-module";
import {ensure} from "./body-inputs";
import {moduleSpec} from "./collection-graph";
import {sameBinding} from "./input-shapes";
import {type Row} from "./item-syntax";
import {indent} from "./record-code";
import {typeName,variants} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {decl,formals,members,method} from "./receiver-types";
import {checkSimilarity} from "./similarity";
import {unitEnum} from "./unit-enum";
import {variantMap,variantPatterns,variantTypes,type VariantMap} from "./variant-map";

function readEnum(d:Item,ctx:RecordIndex){
  const {start,row}=d,key=typeName(row[start+1]),b=ctx.scope.find([key]);
  ensure(row[start]==="enum"&&row[start+2]==="{"&&row.at(-1)==="}"&&d.vis&&b?.kind==="enum"&&
    b.owner===ctx.scope&&decl(b).row.join(" ")===row.join(" "),"expected a declared local enum");
  const choices=variants(row.slice(start+3,-1));
  ensure(choices.size,"empty enum");
  return {key,b,choices,notes:d.notes};
}
type Local=ReturnType<typeof readEnum>;
function path(x:Expr,n:number){
  ensure(x.kind==="path"&&!x.path.qualifier&&x.path.segments.length===n&&x.path.args.every(a=>!a.length),
    "expected a local value or constructor");
  return x.path.segments;
}
function result(body:Expr,record:Local,units:Map<string,Local>):string{
  if(body.kind==="block"){
    const [s,more]=body.statements;
    ensure(s?.kind==="expr"&&!s.attrs.length&&!s.semi&&!more&&!body.modifier&&!body.label,"expected a single tail expression");
    return result(s.value,record,units);
  }
  if(body.kind!=="call"){
    ensure(path(body,1)[0]==="None","expected None");
    return "None";
  }
  ensure(path(body.callee,1)[0]==="Some"&&body.args.length===1,"expected Some");
  const [value]=body.args,[name,tag]=path(value.kind==="call"?value.callee:value,2),field=record.choices.get(tag);
  ensure(name===record.key&&field&&!field.fields,"invalid output variant");
  let code=name+"."+tag;
  if(value.kind==="call"){
    ensure(field.tuple?.length===1&&value.args.length===1,"wrong payload arity");
    const [owner,variant]=path(value.args[0],2);
    ensure(field.tuple[0].join("")===owner&&units.get(owner)?.choices.has(variant),"wrong payload type");
    code+="("+owner+"."+variant+")";
  }else ensure(!field.tuple,"missing payload");
  return "Some("+code+")";
}

export function classify(ctx:RecordIndex,m:ReturnType<typeof bodyItems>){
  const {scope}=ctx,items=m.items.slice(),d=items.pop();
  ensure(d&&d.row[d.start]==="impl"&&!d.vis&&d.row[d.start+2]==="{"&&items.length&&
    ["Option","Some","None"].every(k=>scope.prelude(k)),"expected a classifier");
  const enums=items.map(e=>readEnum(e,ctx)),record=enums.find(e=>e.key===d.row[d.start+1]);
  ensure(record,"unknown classifier");
  const units=new Map(enums.filter(e=>e!==record).map(e=>[e.key,e]));
  ensure(units.size+1===enums.length&&enums.every(e=>!["Some","Option","None","Cases"].includes(e.key)),"duplicate type");
  const codes:Row=[],factory:Row=[];
  for(const e of enums){
    codes.push("",...e.notes);
    if(e===record){
      codes.push(...variantTypes(e.key,"Cases",e.choices,r=>{
        ensure(r.length===1&&units.has(r[0]),"unknown variant field");
        return typeName(r[0]);
      }));
      for(const [k,v] of e.choices){
        ensure(!v.fields&&(!v.tuple||v.tuple.length===1),"unsupported category shape");
        const tag=JSON.stringify(k);
        factory.push(v.tuple?k+"(data: "+v.tuple[0][0]+"): "+e.key+" { return { tag: "+tag+", data }; },":
          k+": { tag: "+tag+" },");
      }
    }else{
      ensure([...e.choices.values()].every(v=>!v.fields&&!v.tuple),"expected unit payloads");
      codes.push(unitEnum(e.key,[...e.choices.keys()].map(name=>({name,docs:[]}))).trimEnd());
    }
  }
  const used=new Set<string>(),views=new Map<string,VariantMap>(),methods=new Set<string>();
  for(const part of members(d.row,d.start+2)){
    const f=method(part);
    ensure(f?.body&&part.vis&&part.row[part.start]==="fn"&&!part.attrs.length&&
      !f.generics.length&&!f.predicates.length&&!f.receiver&&f.params.length===1&&
      f.result.join("")==="Option<"+record.key+">"&&!record.choices.has(f.name)&&!methods.has(f.name),"classifier signature");
    methods.add(f.name);
    const [{name,type}]=f.params,owner=typeName(type[1]),binding=scope.find([owner]);
    ensure(type.join("")==="&"+owner+"<'_>"&&binding?.kind==="enum"&&binding.owner!==scope&&
      formals(binding).params.length===1&&formals(binding).params[0][0]==="'","expected borrowed enum input");
    const routes=m.uses.filter(u=>!u.vis&&(u.glob||u.local===owner)&&sameBinding(scope.find(u.glob?[...u.path,owner]:u.path),binding));
    ensure(routes.length===1,"ambiguous enum input");
    used.add(routes[0].path.join("::"));
    const tags=views.get(owner)??variantMap(ctx,binding);
    views.set(owner,tags);
    const [s,more]=new BodyReader(f.body).read();
    ensure(s?.kind==="expr"&&!s.attrs.length&&!s.semi&&!more&&s.value.kind==="match","expected a single match");
    const x=s.value;
    ensure(x.value.kind==="unary"&&x.value.op==="*"&&path(x.value.value,1)[0]===name,"expected receiver dereference");
    const seen=new Set<string>(),lines:Row=[];
    for(const arm of x.arms){
      ensure(!arm.attrs.length&&!arm.guard,"guarded variant pattern");
      for(const choice of variantPatterns(scope,tags,arm.pattern)){
        ensure(choice.prefix===owner&&!seen.has(choice.name),"repeated or aliased arm");
        seen.add(choice.name);lines.push("case "+owner+"."+choice.name+":");
      }
      lines.push("    return "+result(arm.body,record,units)+";");
    }
    ensure(seen.size===tags.conditions.size,"incomplete classification");
    factory.push(typeName(f.name)+"("+typeName(name)+": "+owner+"<'_'>): Option<"+record.key+"> {\n"+
      "    switch ("+name+".tag) {\n"+indent(indent(lines.join("\n")))+"\n    }\n},");
  }
  ensure(methods.size&&used.size===m.uses.length,"unused classification imports");
  codes.push("",...d.notes,"export const "+record.key+" = {",indent(factory.join("\n")),"} as const;");
  const imports:Row=[];
  for(const [name,tags] of views){
    const spec=moduleSpec(tags.root.owner)+"/"+tags.root.name;
    checkSimilarity(tags.root.owner.id+"::"+tags.root.name,tags.source,tags.ts);
    ctx.provide(tags.root.owner,"variants."+tags.root.name,tags.ts,spec);
    const alias=name===tags.root.name?name:tags.root.name+" as "+name;
    imports.push("import { "+alias+" } from "+JSON.stringify(spec)+";");
  }
  imports.push('import { type Cases, type Option, Some, None } from "@rc2ts/compat";');
  return [...m.header,...imports,...codes,...m.footer,""].join("\n");
}

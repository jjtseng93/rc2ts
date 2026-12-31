// A private declarative macro can define a marker and its blanket impl
// in one expansion. Use the regular matcher, then require identical
// constraints on the public marker and on its implementing receiver.
import {bodyDeclarations,type Item} from "./body-declarations";
import {ensure} from "./body-inputs";
import {sameRow} from "./body-obligations";
import type {BodyPredicate} from "./body-type";
import {ident} from "./body-values";
import {parts} from "./item-syntax";
import {expandImports,importRules} from "./macro-imports";
import type {ProtocolTypes} from "./protocol-types";
import {shape,type Capture} from "./record-repetitions";

function obligation(p:BodyPredicate,name:string){
  ensure(p.kind==="type"&&!p.binders.length&&p.type.row.length===1&&p.type.row[0]===name&&
    p.bounds.length===1&&p.bounds[0].kind==="trait","expected a single marker requirement");
  return p.bounds[0];
}
export function protocolMarker(types:ProtocolTypes,rule:Item,call:Item){
  ensure(rule.kind==="macro"&&rule.name==="macro_rules"&&rule.row[0]==="macro_rules"&&rule.row[1]==="!"&&
    rule.row[3]==="{"&&rule.row.at(-1)==="}"&&call.kind==="macro"&&call.name===rule.row[2]&&
    call.row[0]===call.name&&call.row[1]==="!"&&call.row[2]==="{"&&call.row.at(-1)==="}",
    "expected a private marker expansion");
  const rules=importRules(rule.row.slice(4,-1),true),tokens=call.row.slice(3,-1);
  ensure(rules.length===1&&shape(rules[0].pattern,"$($@id:ident),* $(,)?"),"unsupported marker list");
  const expanded=expandImports(rules,tokens);
  ensure(expanded,"marker expansion failed");
  const items=bodyDeclarations(expanded),[trait,impl]=items;
  ensure(items.length===2&&trait.kind==="trait"&&impl.kind==="impl"&&trait.vis==="pub"&&!trait.attrs.length&&
    !trait.modifiers.length&&!trait.alias&&!trait.items.length&&!impl.items.length&&!impl.vis&&!impl.negative&&
    !impl.attrs.length&&!impl.modifiers.length&&trait.params.length===1&&impl.params.length===2&&
    [...trait.params,...impl.params].every(p=>p.kind==="type"&&!p.default&&!p.bounds.length&&!p.attrs.length)&&
    trait.bounds.length===1&&trait.predicates.length===1&&impl.predicates.length===2,"unexpected marker declaration");
  const [i,j]=impl.params.map(p=>ident(p.name)),context=types.trait.name,name=ident(trait.name);
  const a:Capture={i,j,name};
  ensure(i!==j&&j===trait.params[0].name&&impl.trait&&shape(impl.trait.row,"@name<@j>",a)&&
    shape(impl.self.row,"@i",a)&&!types.inputs.local.has(name)&&
    sameRow(obligation(trait.predicates[0],j).row,[context])&&
    sameRow(obligation(impl.predicates[0],j).row,[context])&&
    sameRow(obligation(impl.predicates[1],i).row,trait.bounds[0].row),"mismatched marker implementation");
  const bound=trait.bounds[0];
  ensure(bound.kind==="trait"&&!bound.binders.length&&!bound.optional&&!bound.negative&&!bound.constant&&!bound.async&&
    !bound.path.call&&!bound.path.qualifier&&sameRow(bound.path.segments,[context]),"wrong marker context");
  const fields=parts(tokens),args=bound.path.args[0];
  ensure(fields.length&&fields.length===args.length,"lost marker arguments");
  let view:string|undefined;
  const unique=new Set<string>();
  for(const [n,arg] of args.entries()){
    ensure(arg.kind==="constraint"&&!arg.args.length&&arg.bounds.length===1&&arg.bounds[0].kind==="trait"&&
      sameRow(fields[n],[arg.name])&&!unique.has(arg.name)&&types.slots.get(arg.name)?.params.length===0,
      "invalid marker projection");
    unique.add(arg.name);
    const req=arg.bounds[0],path=req.path.segments;
    const start=req.row.indexOf("<");
    ensure(path[0]==="crate"&&path.length>1&&sameRow(req.row.slice(0,start).filter(t=>t!=="::"),path),
      "unverified marker path");
    const witness=types.inputs.view(path);
    const pair:Capture={j,field:arg.name};
    ensure(witness.kind==="trait"&&witness.arity===1&&shape(req.row.slice(start),"<@j, @slot=@j::@field>",pair)&&
      witness.slots.includes(pair.slot),"invalid marker witness");
    const projected=types.inputs.project([path.at(-1)!],witness,true);
    const text=projected+"<"+j+", { "+ident(pair.slot)+": "+j+"[K] }>";
    ensure(!view||view===text,"inconsistent marker witness");
    view=text;
  }
  const key=ident(call.name);
  return ["type "+key+" = "+[...unique].map(s=>JSON.stringify(s)).join(" | ")+";",
    "export type "+name+"<"+j+" extends "+context+"<"+j+">, "+i+" extends "+context+"<"+i+">> = "+
      context+"<"+i+"> & {","    readonly [K in "+key+"]: "+i+"[K] & "+view+";","};"].join("\n");
}

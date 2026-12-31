import type {RecordBinding} from "./record-index";
import type {ReceiverGraph} from "./receiver-contract";
import {implementations} from "./receiver-inputs";
import {members,method,resolve,type Type} from "./receiver-types";
import {matchRows} from "./record-repetitions";
import {memberName,type Variant} from "./record-fields";
import {typedIntegerText} from "./package-constants";
import type {Row} from "./item-syntax";
import {metadataAttribute} from "./item-attributes";

import {bind} from "./choice-head";
import {provider} from "./receiver-provider";
import {matchArms} from "./fragment";

// A unit enum with a literal conversion can also select one borrowed
// public field per variant. Keep the source discriminant order and
// expand alternative patterns only after verifying full coverage.
function enumContext(g:ReceiverGraph,b:RecordBinding,cases:Map<string,Variant>,row:Row){
  const q=bind(row,`pub fn @method<@C: @bound>(self,@cx: &@C)->@target{
    use @name::*; let @local=@cx.@read(); match self @@table }`,{name:[b.name]});
  if(!q)return;
  const classes=g.classes.get(b.owner),cls=classes?.get(q.target[0]);
  if(!classes||!cls||![...classes.values()].some(c=>c.providers.has(q.bound[0])))return;
  const context=provider(b.owner,q.bound[0],classes);
  if(context.get.name!==q.read[0])return;
  const local=memberName(q.local[0]),target=memberName(q.target[0]);
  const table=new Map<string,string>();
  for(const {pattern,value} of matchArms(q.table.slice(1,-1))){
    let rhs:string;
    if(value.length===3&&value[1]==="."&&value[0]===local&&context.fields.get(value[2])?.join("")===target)
      rhs=local+"."+memberName(value[2]);
    else if(value.length===3&&value[0]===target&&value[1]==="::"&&
      cls.items.some(i=>i.code&&i.d.row[i.d.start]==="const"&&i.d.row[i.d.start+1]===value[2]))
      rhs=target+"."+memberName(value[2]);
    else return;
    if(pattern.length%2!==1)return;
    for(let i=0;i<pattern.length;i+=2){
      const key=memberName(pattern[i]);
      if(i&&pattern[i-1]!=="|"||!cases.has(key)||table.has(key))return;
      table.set(key,rhs);
    }
  }
  const key=memberName(q.method[0]),generic=memberName(q.C[0]),cx=memberName(q.cx[0]),bound=q.bound[0];
  if(cases.size!==table.size||cases.has(key)||new Set([local,target,generic,cx,b.name,bound,"enumCases"]).size!==7)return;
  const entries=[...cases.keys()].map(k=>"        "+k+": "+table.get(k)+",");
  return {key,text:[
    "export function "+b.name+"_"+key+"<"+generic+" extends "+bound+">(self: "+b.name+", "+cx+": "+generic+"): "+target+" {",
    "    const "+local+" = "+cx+"."+context.get.name+"();",
    "    return enumCases({",...entries,"    })(self);","}",
  ].join("\n")};
}

// An exhaustive unit-enum method can forward each literal to a checked
// numeric newtype constructor. Keep one definition beside the source type.
export function enumFactories(g:ReceiverGraph,b:RecordBinding,cases:Map<string,Variant>,only?:string){
  const methods=new Map<string,Type>(),rs:Row=[],ts:Row=[];
  const classes=g.classes.get(b.owner);
  if(classes)for(const {row,open,trait} of implementations(b)){
    if(trait.length||row[0]!=="impl"||open!==2)continue;
    for(const item of members(row,open)){
      if(item.vis!=="pub"||item.attrs.some(a=>!metadataAttribute(a))||item.row[item.start]!=="fn")continue;
      if(only&&item.row[item.start+1]!==only)continue;
      const attached=ts.length&&enumContext(g,b,cases,item.row);
      if(attached){
        if(methods.has(attached.key))throw SyntaxError("duplicate context method");
        rs.push(item.row.join(" "));
        ts.push(attached.text);
        continue;
      }
      const f=method(item,true,true);
      if(!f?.body||f.receiver!=="value"||f.generics.length||f.params.length||f.predicates.length||f.result.length!==1)continue;
      const key=memberName(f.name),owner=f.result[0],target=classes.get(owner),body=f.body;
      if(!target||body.slice(0,7).join("")!=="use"+b.name+"::*;matchself"||cases.has(f.name))continue;
      const rows=matchRows(body.slice(5),2);
      if(!rows?.length||rows.length!==cases.size)continue;
      const pending=new Set(cases.keys()),arms=new Map<string,string>();
      for(const {pattern,expr} of rows){
        if(pattern.length!==1||!pending.delete(pattern[0])||expr.length!==6||expr[0]!==owner||
          expr[1]!=="::"||expr[3]!=="("||expr[5]!==")")break;
        const op=target.methods.get(expr[2]);
        if(!op||op.instance||op.context||op.fn.decl.vis!=="pub"||op.fn.params.length!==1||
           op.fn.result.join("")!==owner||op.fn.params[0].type.join("")!=="implTryInto<u64>")break;
        const arg=typedIntegerText(expr[4],"u64");
        if(!arg||memberName(pattern[0])==="__proto__"||!target.totalConstructor(expr[2],BigInt(arg.slice(0,-1).replaceAll("_",""))))break;
        arms.set(pattern[0],"    "+memberName(pattern[0])+": "+owner+"."+memberName(expr[2])+"("+arg+"),");
      }
      if(arms.size!==rows.length||pending.size)continue;
      const result=resolve(b.owner,f.result,new Map());
      if(!result.binding||result.binding.owner!==b.owner||result.borrow||methods.has(key))continue;
      methods.set(key,result);
      rs.push(item.row.join(" "));
      g.section(b.owner).compat.add("enumCases");
      // The runtime table follows discriminants, even for reordered arms.
      const ordered=[...cases.keys()].map(key=>arms.get(key)!);
      ts.push("export const "+b.name+"_"+key+" = enumCases<"+b.name+", "+owner+">({\n"+ordered.join("\n")+"\n});");
    }
  }
  return {methods,source:rs.length?"\nimpl "+b.name+" {\n"+rs.join("\n")+"\n}":"",
    ts:ts.length?"\n"+ts.join("\n"):""};
}

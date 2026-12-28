import type {RecordBinding} from "./record-index";
import type {ReceiverGraph} from "./receiver-contract";
import {implementations} from "./receiver-inputs";
import {members,method,resolve,type Type} from "./receiver-types";
import {matchRows} from "./record-repetitions";
import {memberName,type Variant} from "./record-fields";
import {typedIntegerText} from "./package-constants";
import type {Row} from "./item-syntax";

// An exhaustive unit-enum method can forward each literal to a checked
// numeric newtype constructor. Keep one definition beside the source type.
export function enumFactories(g:ReceiverGraph,b:RecordBinding,cases:Map<string,Variant>){
  const methods=new Map<string,Type>(),rs:Row=[],ts:Row=[];
  const classes=g.classes.get(b.owner);
  if(classes)for(const {row,open,trait} of implementations(b)){
    if(trait.length||row[0]!=="impl"||open!==2)continue;
    for(const item of members(row,open)){
      if(item.vis!=="pub"||item.attrs.length||item.row[item.start]!=="fn")continue;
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

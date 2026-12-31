import {top} from "./fragment";
import {rustTokens} from "./rust";
import {variants,typeName} from "./record-fields";
import type {RecordScope} from "./record-index";
import {shape} from "./record-repetitions";
import type {Row} from "./item-syntax";

// Follow find_attr! through the predicate arm, the HasAttrs adapter and
// the final parsed-attribute match. No direct assumptions about the order
// of AttributeKind are needed once the configured enum is available.
export function attributeTag(scope:RecordScope,macro:string,args:Row,cx:string,id:string,name:string){
  return unitAttribute(scope,macro,args,cx+".tcx",id,name);
}

export function unitAttribute(scope:RecordScope,macro:string,args:Row,cx:string,id:string,name:string){
  if(scope.find([name]))throw SyntaxError("shadowed attribute");
  const all=attributePatterns(scope,macro,args,cx,id,name),variant=all.get(typeName(name));
  if(!variant||variant.tuple||variant.fields)throw SyntaxError("expected a parsed unit attribute");
  return [...all.keys()].indexOf(name);
}

export function attributePatterns(scope:RecordScope,macro:string,args:Row,cx:string,id:string,pattern:string,result="()"){
  const def=scope.macro([macro]);
  if(!def||def.owner.id!=="rustc_attr_ir"||def.name!=="find_attr")
    throw SyntaxError("expected attribute lookup");
  const {owner}=def;
  const row=scope.expand([macro],args);
  const check=(input:Row|undefined,pattern:string)=>{
    if(!input||!shape(input,pattern))throw SyntaxError("unexpected attribute expansion");
  };
  if(!row)throw SyntaxError("unresolved attribute helper");
  const returned=result!=="()",root=row[returned?1:0];
  if(!root?.startsWith("$crate:")||scope.macro([root,def.name])?.owner!==owner)
    throw SyntaxError("unresolved attribute helper");
  let next:Row|undefined;
  if(returned){
    if(row[6]!==root)throw SyntaxError("unresolved attribute adapter");
    next=row.map(t=>t===root?"crate":t);
  }else{
    check(row.slice(1),`::find_attr!(${cx},${id},${pattern}=>()).is_some()`);
    next=owner.expand([def.name],row.slice(5,-5));
  }
  if(id==="crate"&&!returned){
    const list=cx+".hir_krate_attrs()";
    check(next,`crate::find_attr!(${list},${pattern}=>${result})`);
    return listCases(owner,owner.expand([def.name],next!.slice(5,-1)),list,pattern,result);
  }
  check(next,`{crate::find_attr!(crate::HasAttrs::get_attrs(${id},&${cx}),${pattern}=>${result})}`);
  const last=owner.expand([def.name],next!.slice(6,-2));
  return listCases(owner,last,`crate::HasAttrs::get_attrs(${id},&${cx})`,pattern,result);
}

export function listedPatterns(scope:RecordScope,macro:string,args:Row,id:string,pattern:string,result:string){
  const def=scope.macro([macro]);
  let last=scope.expand([macro],args);
  const root="$crate:rustc_attr_ir";
  if(!last||!def||def.owner.id!=="rustc_attr_ir"||def.name!=="find_attr"||
    scope.macro([root,def.name])?.owner!==def.owner||last.includes("crate"))throw SyntaxError("attribute list expansion");
  if(result==="()"){
    if(last[1]!==root||!shape(last.map(t=>t===root?"crate":t),"{crate::find_attr!("+id+","+pattern+"=>()).is_some()}"))
      throw SyntaxError("attribute predicate expansion");
    last=def.owner.expand([def.name],last.slice(6,-6));
    if(!last)throw SyntaxError("attribute predicate result");
  }
  return listCases(def.owner,last.map(t=>t===root?"crate":t),id,pattern,result);
}

function listCases(owner:RecordScope,last:Row|undefined,list:string,pattern:string,result:string){
  // find_attr! forwards both pieces but places the guard after Parsed(...).
  const tokens=rustTokens(pattern),at=top(tokens,"if");
  const pat=tokens.slice(0,at).join(" "),guard=tokens.slice(at).join(" ");
  if(!last||!shape(last,`{ 'done: {
    for i in ${list} {
      #[allow(unused_imports)] use crate::AttributeKind::*;
      let i:&crate::Attribute=i;
      match i {
        crate::Attribute::Parsed(${pat}) ${guard}=>{break 'done Some(${result});}
        crate::Attribute::Tool{..} | crate::Attribute::DeriveHelper(..)=>{}
        #[deny(unreachable_patterns)] _=>{}
      }
    } None
  }}`))throw SyntaxError("attribute expansion");
  function cases(id:string){
    const b=owner.find([id]),d=b?.owner.source().items.get(id);
    if(!b||b.name!==id||b.kind!=="enum"||!d||d.vis!=="pub"||d.row[d.start+2]!=="{")
      throw SyntaxError("unverified attribute enum");
    return variants(d.row.slice(d.start+3,-1));
  }
  const attr=cases("Attribute");
  if([...attr.keys()].join()!=="Parsed,Tool,DeriveHelper"||attr.get("Parsed")?.tuple?.flat().join()!=="AttributeKind")
    throw SyntaxError("unexpected attribute variants");
  return cases("AttributeKind");
}

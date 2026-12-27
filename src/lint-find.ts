import {variants,typeName} from "./record-fields";
import type {RecordScope} from "./record-index";
import {shape} from "./record-repetitions";
import type {Row} from "./item-syntax";

// Follow find_attr! through the predicate arm, the HasAttrs adapter and
// the final parsed-attribute match. No direct assumptions about the order
// of AttributeKind are needed once the configured enum is available.
export function attributeTag(scope:RecordScope,macro:string,args:Row,cx:string,id:string,name:string){
  const def=scope.macro([macro]);
  if(!def||def.owner.id!=="rustc_attr_ir"||def.name!=="find_attr"||scope.find([name]))
    throw SyntaxError("expected attribute lookup");
  const {owner}=def;
  const row=scope.expand([macro],args);
  const vars={cx,id,name};
  const check=(input:Row|undefined,pattern:string)=>{
    if(!input||!shape(input,pattern,{...vars}))throw SyntaxError("unexpected attribute expansion");
  };
  if(!row||!row[0].startsWith("$crate:")||scope.macro([row[0],def.name])?.owner!==owner)
    throw SyntaxError("unresolved attribute helper");
  check(row.slice(1),"::find_attr!(@cx.tcx,@id,@name=>()).is_some()");
  const next=owner.expand([def.name],row.slice(5,-5));
  check(next,"{crate::find_attr!(crate::HasAttrs::get_attrs(@id,&@cx.tcx),@name=>())}");
  const last=owner.expand([def.name],next!.slice(6,-2));
  check(last,`{ 'done: {
    for i in crate::HasAttrs::get_attrs(@id,&@cx.tcx) {
      #[allow(unused_imports)] use crate::AttributeKind::*;
      let i:&crate::Attribute=i;
      match i {
        crate::Attribute::Parsed(@name)=>{break 'done Some(());}
        crate::Attribute::Tool{..} | crate::Attribute::DeriveHelper(..)=>{}
        #[deny(unreachable_patterns)] _=>{}
      }
    } None
  }}`);
  function cases(id:string){
    const b=owner.find([id]),d=b?.owner.source().items.get(id);
    if(!b||b.name!==id||b.kind!=="enum"||!d||d.vis!=="pub"||d.row[d.start+2]!=="{")
      throw SyntaxError("unverified attribute enum");
    return variants(d.row.slice(d.start+3,-1));
  }
  const attr=cases("Attribute"),all=cases("AttributeKind"),variant=all.get(typeName(name));
  if([...attr.keys()].join()!=="Parsed,Tool,DeriveHelper"||attr.get("Parsed")?.tuple?.flat().join()!=="AttributeKind"||
    !variant||variant.tuple||variant.fields)throw SyntaxError("expected a parsed unit attribute");
  return [...all.keys()].indexOf(name);
}

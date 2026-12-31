// Context contracts and the executable blanket implementations declared
// alongside them. Reject any member for which no translator claimed the
// original item, including private macros and nested declarations.
import {renderData} from "./body-data";
import {bodyDeclarations,type EnumItem,type ImplItem,type TraitItem} from "./body-declarations";
import {ensure} from "./body-inputs";
import {sameRow} from "./body-obligations";
import {ident} from "./body-values";
import {metadataAttribute} from "./item-attributes";
import type {Row} from "./item-syntax";
import {protocolForward} from "./protocol-forward";
import {ProtocolInputs} from "./protocol-inputs";
import {protocolMarker} from "./protocol-marker";
import {protocolHead} from "./protocol-methods";
import {ProtocolTypes} from "./protocol-types";
import {pullProgram} from "./pull-program";
import type {RecordIndex} from "./record-index";

function unit(d:EnumItem){
  ensure(d.vis==="pub"&&!d.params.length&&!d.predicates.length&&!d.modifiers.length&&d.attrs.every(a=>metadataAttribute(a))&&
    d.cases.length&&d.cases.every(c=>c.form==="unit"&&!c.discriminant&&c.attrs.every(a=>metadataAttribute(a,"member"))),
    "unsupported protocol enum "+d.name);
  return renderData(d,{exported:true,params:"",args:"",methods:[],field(){throw SyntaxError("unexpected enum field");}});
}
export function protocolModule(tokens:Row,get:()=>RecordIndex,strict=false){
  if(!tokens.includes("impl")||!tokens.includes("trait")||!tokens.includes("for")||!tokens.includes("type")||!tokens.includes("fn"))return;
  try{
    const items=bodyDeclarations(tokens);
    const traits=items.filter((d):d is TraitItem=>d.kind==="trait");
    const values=traits.filter(d=>!d.params.length&&d.items.some(m=>m.kind==="type")&&d.items.some(m=>m.kind==="fn"));
    if(values.length!==1||traits.length>2)return;
    const context=values[0],apply=traits.find(d=>d!==context);
    const ctx=get(),scope=ctx.scope;
    ensure(sameRow(scope.source().tokens,tokens.filter(t=>!t.startsWith("//"))),"unindexed protocol source");
    const uses=items.flatMap(d=>{
      if(d.kind!=="use")return [];
      ensure(!d.attrs.length&&!d.modifiers.length,"attributed protocol import");
      return d.uses;
    });
    const inputs=new ProtocolInputs(ctx,uses);
    for(const d of items)if(d.kind==="trait"||d.kind==="enum"){
      const b=scope.find([d.name]);
      ensure(!inputs.local.has(d.name)&&ident(d.name)===d.name&&b?.kind===d.kind&&b.owner===scope,
        "conflicting protocol symbol "+d.name);
      inputs.local.add(d.name);
    }
    const types=new ProtocolTypes(inputs,context,apply),lines:string[]=[],imports:string[]=[];
    const seen=new Set<string>();
    for(let i=0;i<items.length;i++){
      const d=items[i];
      lines.push(...d.notes);
      if(d.kind==="use")continue;
      if(d===context)lines.push(protocolHead(types));
      else if(d===apply){
        const impls=items.slice(i+1,i+3).filter((item):item is ImplItem=>item.kind==="impl");
        lines.push(...impls.flatMap(m=>[...m.notes,...m.items.flatMap(a=>a.notes)]),pullProgram(scope,d,impls));
        i+=2;
      }else if(d.kind==="macro"){
        ensure(!seen.has(d.row[2])&&items[i+1],"duplicate or uncalled marker");
        seen.add(d.row[2]);
        const call=items[++i];
        lines.push(...call.notes,protocolMarker(types,d,call));
      }else if(d.kind==="impl"){
        const key=d.trait?.row.join("::");
        ensure(key&&!seen.has(key),"duplicate protocol implementation");
        seen.add(key);
        lines.push(protocolForward(types,d));
      }else if(d.kind==="enum")lines.push(unit(d));
      else throw SyntaxError("unsupported protocol item "+d.kind);
      lines.push("");
    }
    if(apply){
      imports.push('import { Ok, type Result } from "@rc2ts/compat";',
        'import { Iter, type Cursor } from "@rc2ts/std-iter";',
        'import { into_iter, type Pull as Iterator } from "@rc2ts/std-pull";');
    }else if(types.runtime.has("Iterator"))imports.push('import type { Pull as Iterator } from "@rc2ts/std-pull";');
    const spec=inputs.emit();
    if(spec)imports.push(spec);
    return [...imports,"",...lines].join("\n");
  }catch(e){if(strict||!(e instanceof SyntaxError))throw e;}
}

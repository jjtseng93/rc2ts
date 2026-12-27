// The payloads are supplied by a borrowed input record. Project each
// variant and the operations callable on the values that it carries.
import {parametersAt,type Row} from "./item-syntax";
import type {ReceiverGraph,Portion} from "./receiver-contract";
import type {RecordBinding} from "./record-index";
import {decl,formals,members,method,resolve,scalar,ty} from "./receiver-types";
import {id,implementations,type Input} from "./receiver-inputs";
import {copied,valueType} from "./receiver-enum";
import {variantTypes} from "./variant-map";
import {payloadCases,type PayloadCase} from "./payload-inputs";
import {projectionUses} from "./record-projection";
import {metadataAttribute} from "./item-attributes";
import {memberName} from "./record-fields";
import {indent} from "./record-code";

type Tables=Map<string,Map<string,PayloadCase>>;
type Forward=Portion;
function checkedExports(g:ReceiverGraph,p:Portion,aliases:Map<string,Forward>){
  // Follow original public re-exports when a trait signature imports a
  // type from one of this module's children.
  const types=[...g.api.bounds.values(),...[...g.api.methods.values()].flatMap(s=>s.params)];
  for(const input of g.inputs.shapes.values())for(const f of input.fields.values())
    if(f.type.binding&&g.inputs.shapes.get(id(f.type.binding))?.base)types.push(f.type);
  for(const model of g.factories.models.values())types.push(ty(model.b.name,[],model.b));
  for(const model of g.factories.models.values())for(const field of model.fields.values())
    if(field.binding&&g.factories.enums.tables.get(id(field.binding))?.mode==="named")types.push(field);
  for(const t of types){
    const b=t.binding;
    if(!b||b.owner===p.scope||!["trait","enum","struct"].includes(b.kind)||!b.owner.id.startsWith(p.scope.id+"::"))continue;
    const item=p.scope.find([b.name]);
    if(!item||id(item)!==id(b))continue;
    const local=p.imports.get(b.name);
    if(local&&id(local.binding)!==id(b))throw SyntaxError("conflicting re-export "+b.name);
    const {order}=projectionUses(p.scope,new Map([[b.name,{id:b.name,value:false}]]),use=>use.vis==="pub");
    if(order.length!==1)continue;
    if(b.kind==="enum"&&b.owner.local&&copied(b)&&!g.roots.has(id(b))&&!formals(b).params.length){
      const cases=payloadCases(b);
      if([...cases.values()].every(c=>!c.fields&&(!c.tuple||c.tuple.length===1))){
        const table=g.factories.enums.add(b,true);
        for(const item of table.cases.values())if(item.tuple){
          const nested=valueType(b,item.tuple[0]);
          if(nested.binding&&g.factories.enums.tables.get(id(nested.binding))?.mode==="unit")
            types.push(nested);
        }
        p.valueExports.add(b.name);
      }
    }
    const spec=g.roots.has(id(b))?g.section(b.owner).spec:g.ctx.typeImport(b.owner,[b.name]);
    if(g.factories.enums.tables.get(id(b))?.mode==="unit"||g.factories.models.has(id(b))||[...g.conversions.keys()].some(key=>key.startsWith(id(b)+"::")))p.valueExports.add(b.name);
    p.typeExports.set(b.name,spec);
    const visible=projectionUses(g.ctx.scope,new Map([[b.name,{id:b.name,value:false}]]),
      u=>u.path.slice(0,-1).join("::")===p.scope.id);
    if(visible.order.length===1)aliases.set(id(b),p);
  }
}

export function payloadLayouts(g:ReceiverGraph){
  const keyed=new Set<string>();
  const tables:Tables=new Map(),inputs=new Map<string,Input>(),aliases=new Map<string,Forward>();
  function render(p:Portion,b:RecordBinding,cases:Map<string,PayloadCase>){
    p.compat.add("Cases");
    function text(row:Row):string{
      if(["Box","Option"].includes(row[0])&&b.owner.prelude(row[0])){
        const args=parametersAt(row,1);
        if(args.params.length!==1||args.end!==row.length)throw SyntaxError("unsupported payload type "+row.join(""));
        p.compat.add(row[0]);
        return row[0]+"<"+text(args.params[0])+">";
      }
      const t=valueType(b,row);
      if(t.binding?.kind==="struct")g.publicTuple(t.binding);
      if(t.binding?.kind==="enum"&&t.binding.owner===b.owner&&!g.roots.has(id(t.binding)))
        g.factories.enums.add(t.binding);
      return g.text(p,t);
    }
    return variantTypes(b.name,"Cases",cases,text).join("\n");
  }
  function fieldInput(b:RecordBinding,p:Portion,returned=false){
    if(b.owner!==p.scope||!copied(b)||formals(b).params.length)throw SyntaxError("unsupported enum payload "+b.name);
    if(g.roots.has(id(b)))return;
    const cases=payloadCases(b),ops:Input["ops"]=new Map();
    g.roots.set(id(b),b);
    const rs=[decl(b).row.join(" ")],lines:Row=[];
    const shape=render(p,b,cases);
    if(returned){
      if([...cases.values()].some(c=>!c.tuple||c.name===b.name))throw SyntaxError("unsupported returned input variant");
      tables.set(id(b),cases);
      const constants=[...cases.keys()].map(k=>memberName(k)+": "+JSON.stringify(k));
      lines.push("export const "+b.name+" = { "+constants.join(", ")+" } as const;");
      lines.push(shape.slice(0,-2)+", typeof "+b.name+"> & {");
    }else lines.push(shape.slice(0,-1)+" & {");
    for(const {row,open,trait} of implementations(b)){
      if(trait.length)continue;
      for(const item of members(row,open)){
        if(item.vis!=="pub"||item.attrs.some(a=>!metadataAttribute(a)))continue;
        let fn;
        try{fn=method(item);}catch{continue;}
        if(!fn?.body||fn.receiver!=="shared"&&!(returned&&fn.receiver==="value")||fn.generics.length||fn.predicates.length||
            fn.params.length||fn.result.length!==1||fn.result[0]==="Self")continue;
        const result=resolve(b.owner,fn.result,new Map());
        if(result.binding?!g.roots.has(id(result.binding)):!scalar(result.name))continue;
        if(ops.has(fn.name))throw SyntaxError("duplicate variant operation "+fn.name);
        ops.set(fn.name,{fn,params:[],result,bounds:new Map()});
        rs.push(fn.signature);
        lines.push(indent(memberName(fn.name)+"(this: "+b.name+"): "+g.text(p,result)+";"));
      }
    }
    if(!ops.size)throw SyntaxError("expected a callable enum input");
    inputs.set(id(b),{b,ops,params:[],inherited:false,fields:new Map()});
    p.add(b,rs.join("\n"),[...lines,"};"].join("\n"));
  }
  for(const input of g.inputs.shapes.values())for(const {type} of input.fields.values()){
    if(input.fieldsOnly&&type.name==="Option"&&!type.binding&&type.args[0]?.binding?.kind==="enum"){
      const item=type.args[0].binding;
      if(!g.roots.has(id(item)))g.factories.enums.add(item);
    }
    const b=type.binding;
    if(!b||b.kind!=="enum"||!b.owner.local||type.args.length||g.roots.has(id(b))||
       b.owner!==input.b.owner)continue;
    const {row}=decl(b),{end}=formals(b);
    if(!row.slice(end+1,-1).includes("(")||!row.slice(end+1,-1).includes("{"))continue;
    const variants=payloadCases(b),p=g.section(b.owner);
    for(const v of variants.values())for(const field of v.tuple??[]){
      const nested=valueType(b,field);
      if(nested.binding?.kind==="enum")fieldInput(nested.binding,p);
    }
    g.roots.set(id(b),b);
    tables.set(id(b),variants);
    const name=b.name+"Data";
    if(b.owner.find([name]))throw SyntaxError("conflicting payload name "+name);
    const fields=render(p,b,variants).split("\n").slice(1,-1);
    const values=[...variants.keys()].map(v=>indent(v+","));
    // A one-field tuple uses its payload directly. Wider tuples are
    // arrays. Distinct keys keep these shapes separate under native AOT.
    const widths=new Set([...variants.values()].flatMap(v=>v.tuple?[v.tuple.length]:[]));
    if(widths.size>1){
      if(b.name==="tag"||[...variants.values()].some(v=>v.name===b.name||v.fields?.has(b.name)))
        throw SyntaxError("conflicting payload key "+b.name);
      keyed.add(id(b));
    }
    const key=keyed.has(id(b))?", "+JSON.stringify(b.name):"";
    const lines=["export type "+name+" = Cases<{",...fields,"}, typeof "+b.name+key+">;",
                 "export enum "+b.name+" {",...values,"}"];
    p.add(b,row.join(" "),lines.join("\n"));
  }
  for(const input of g.inputs.shapes.values())for(const {result} of input.ops.values()){
    const b=result.name==="Option"&&!result.binding&&result.args[0]?.binding;
    if(!b||b.kind!=="enum"||!b.owner.local||g.roots.has(id(b)))continue;
    const variants=payloadCases(b);
    if([...variants.values()].every(v=>!v.tuple&&!v.fields))g.factories.enums.add(b);
    else fieldInput(b,g.section(b.owner),true);
  }
  for(const p of g.sections.values())checkedExports(g,p,aliases);
  return {tables,inputs,aliases,keyed};
}

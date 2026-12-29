import {stackOptions} from "./receiver-padding";
// Resolve a generic argument's accessor through the bound in its own
// scope, then follow the real Deref path to any public Option<Enum> field.
import type {Calls} from "./receiver-calls";
import type {Bound,ReceiverGraph} from "./receiver-contract";
import type {Row} from "./item-syntax";
import {structure} from "./record-fields";
import {boundTraits,decl,equal,resolve,ty,type Type} from "./receiver-types";
import {borrowedBase,fieldAt,id} from "./receiver-inputs";
import {provider} from "./receiver-provider";
import {payloadCases} from "./payload-inputs";
import {copied} from "./receiver-enum";
import {RecordCode} from "./record-code";
import {RecordSchema} from "./record-schema";
import {definition} from "./record-projection";
import {variants as fieldVariants} from "./record-fields";

type Accessor={record:Type;name:string;via:string;fields:Map<string,Type>;direct:Map<string,Type>};
export function contextAccessors(g:ReceiverGraph,bounds:Bound){
  const result=new Map<string,Accessor>();
  for(const bound of bounds.values())for(const {binding:b,args} of boundTraits(bound)){
    if(!b||!b.owner.local||args.length||g.roots.has(id(b)))continue;
    const s=b.owner,path:Row=[];
    let context;
    try{context=provider(s,b.name,new Map());}catch(e){if(e instanceof SyntaxError)continue;throw e;}
    const {record,get}=context;
    const base=borrowedBase(record,path),inner=base?.binding;
    if(!inner||inner.owner!==s||inner.kind!=="struct"||path.length!==1)continue;
    const outer=structure(decl(record)),contents=structure(decl(inner)),via=path[0],source=outer?.get(via);
    if(!outer||!contents||source?.vis!=="pub"||source.initial||source.type.join("")!==inner.name||
       decl(inner).vis!=="pub"||!s.prelude("Option")||!s.prelude("None"))continue;
    const fields=new Map<string,Type>(),original:Row=[],items:Row=[],rs:Row=[],ts:Row=[];
    const schema=new RecordSchema(),code=new RecordCode(schema,s,g.ctx.env);
    const initial:Row=[],direct=new Map<string,Type>(),outerRs:Row=[],outerTs:Row=[];
    // Resolve fields on the provider itself before the Deref projection.
    for(const [key,f] of outer){
      if(key===via||f.vis!=="pub"||f.initial||f.type.length!==1)continue;
      if(/^(u8|u16|u32|usize)$/.test(f.type[0])&&s.primitive(f.type[0])){
        const type=ty(f.type[0]);
        direct.set(key,type);
      }else{
        const item=s.find(f.type);
        if(!item?.expanded||item.kind!=="enum"||item.owner!==s||item.name!==f.type[0]||!item.partialEq)continue;
        const cases=fieldVariants(item.expanded);
        if(!cases.size||[...cases.values()].some(v=>v.fields))continue;
        schema.include(item);g.roots.set(id(item),item);
        g.factories.enums.tables.set(id(item),{cases,mode:"ordinal"});
        direct.set(key,resolve(s,f.type,new Map()));
      }
      outerRs.push("pub "+key+": "+f.type[0]+",");
      outerTs.push("    "+key+": "+f.type[0]+";");
    }
    for(const [name,f] of contents){
      if(f.vis==="pub"&&f.type.join("")==="bool"&&s.primitive("bool")&&!outer.has(name)&&
        f.initial?.length===1&&["true","false"].includes(f.initial[0])){
        fields.set(name,ty("bool"));
        rs.push("pub "+name+": bool = "+f.initial[0]+",");
        ts.push("    "+name+": boolean;");initial.push(f.initial[0]);continue;
      }
      if(f.vis==="pub"&&f.type.length===1&&f.initial?.length===3&&f.initial[0]===f.type[0]&&
          f.initial[1]==="::"&&!outer.has(name)){
        const item=s.find(f.type);
        if(item?.expanded&&item.kind==="enum"&&item.owner===s&&item.name===f.type[0]&&item.partialEq){
          const cases=fieldVariants(item.expanded),unit=cases.get(f.initial[2]);
          if(!unit||unit.tuple||unit.fields||![...cases.values()].some(v=>v.tuple))continue;
          const type=resolve(s,f.type,new Map());
          if(!equal(type,fieldAt(ty(record.name,[],record),name,g.ctx.scope)))throw SyntaxError("hidden provider field "+name);
          schema.include(item);
          g.roots.set(id(item),item);
          g.factories.enums.tables.set(id(item),{cases,mode:"ordinal"});
          fields.set(name,type);
          rs.push("pub "+name+": "+item.name+" = "+f.initial.join(" ")+",");
          ts.push("    "+name+": "+item.name+";");
          initial.push(item.name+"."+f.initial[2]);
          continue;
        }
      }
      if(f.type.length!==4||f.type[0]!=="Option"||f.type[1]!=="<"||f.type[3]!==">"||
         f.vis!=="pub"||f.initial&&f.initial.join("")!=="None"||outer.has(name))continue;
      const item=s.find([f.type[2]]);
      if(!item||item.kind!=="enum"||item.owner!==s||item.name!==f.type[2]||!copied(item))continue;
      const variants=payloadCases(item);
      if([...variants.values()].some(v=>v.tuple||v.fields))continue;
      const type=resolve(s,f.type,new Map());
      if(!equal(type,fieldAt(ty(record.name,[],record),name,g.ctx.scope)))throw SyntaxError("hidden provider field "+name);
      if(!g.roots.has(id(item))){
        g.roots.set(id(item),item);
        g.factories.enums.tables.set(id(item),{cases:variants,mode:"unit"});
        original.push(decl(item).row.join(" "));
        items.push("export enum "+item.name+" {\n    "+[...variants.keys()].join(",\n    ")+",\n}");
      }
      fields.set(name,type);
      rs.push("pub "+name+": "+f.type.join(" ")+(f.initial?" = None":"")+",");
      ts.push("    "+name+": Option<"+item.name+">;");
      if(f.initial)initial.push("None");
    }
    if(!fields.size)continue;
    const p=g.section(s);
    for(const t of direct.values())if(!t.binding)p.compat.add(t.name);
    if(schema.modules.size){
      if(schema.modules.size!==1||!schema.modules.has(s))throw SyntaxError("external context variant");
      for(const def of schema.modules.get(s)!.values()){
        const entry=definition(code,def);
        original.push(entry.source);
        items.push(entry.ts);
      }
      for(const [name,v] of code.imports){
        if(v.scope||name!==v.id)throw SyntaxError("unresolved context variant import");
        p.compat.add(name);
      }
    }
    if([...fields.values()].some(f=>f.name==="Option"))p.compat.add("Option");
    for(const item of [b,record,inner])g.roots.set(id(item),item);
    original.push("pub struct "+record.name+" { "+outerRs.join(" ")+" pub "+via+": "+inner.name+", }");
    items.push("export interface "+record.name+" {\n"+outerTs.map(s=>s+"\n").join("")+"    "+via+": "+inner.name+";\n}");
    p.add(record,original.join("\n"),items.join("\n\n"));
    p.add(b,decl(b).row.join(" "),"export interface "+b.name+" {\n    "+get.name+"(this: this): "+record.name+";\n}");
    const defaults=initial.length===ts.length;
    if(defaults&&initial.includes("None"))p.compat.add("None");
    const rows=defaults?ts.map((line,i)=>"    public "+line.trim().slice(0,-1)+" = "+initial[i]+";"):ts;
    p.add(inner,"pub struct "+inner.name+" { "+rs.join(" ")+" }",
      "export "+(defaults?"class ":"interface ")+inner.name+" {\n"+rows.join("\n")+"\n}");
    result.set(id(b),{record:resolve(s,get.result,new Map()),name:get.name,via,fields,direct});
  }
  stackOptions(g);
  return result;
}

export function contextValue(c:Calls,row:Row,expected?:Type){
  if(row.length===5&&row[1]==="."&&row[3]==="("&&row[4]===")"){
    const local=c.locals.get(row[0]),bound=local?.type.borrow&&c.plan.bounds.get(local.type.name);
    if(local&&bound){
      const candidates=boundTraits(bound).flatMap(({binding})=>{
        const item=binding&&c.graph.providers.get(id(binding));
        return item?.get.name===row[2]?[item]:[];
      });
      const borrowed=boundTraits(bound).flatMap(({binding})=>{
        const item=binding&&c.graph.accessors.get(id(binding));
        return item?.name===row[2]?[item]:[];
      });
      if(candidates.length+borrowed.length!==1)throw SyntaxError("unresolved context method "+row[2]);
      if(borrowed.length)return {type:borrowed[0].record,text:local.text+"."+row[2]+"()",provider:true};
      const item=candidates[0],type=resolve(item.trait.owner,item.get.result,new Map());
      return {type,text:local.text+"."+item.get.name+"()",place:local.place,provider:true};
    }
  }
  if(row.length===3&&row[1]==="."){
    const local=c.locals.get(row[0]);
    if(local?.provider||local?.type.borrow)for(const item of c.graph.accessors.values()){
      if(!equal(item.record,local.type))continue;
      const own=item.direct.get(row[2]);
      if(own)return {type:own,text:local.text+"."+row[2]};
      const type=item.fields.get(row[2]);
      if(type)return {type,text:local.text+"."+item.via+"."+row[2]};
    }
  }
  if((row.length===7||row.length===9&&row[7]===".")&&row[1]==="."&&row[3]==="("&&row[4]===")"&&row[5]==="."){
    const local=c.locals.get(row[0]),bound=local?.type.borrow&&c.plan.bounds.get(local.type.name);
    if(!local||!bound)return;
    const candidates=boundTraits(bound).flatMap(({binding})=>{
      const item=binding&&c.graph.accessors.get(id(binding));
      return item?.name===row[2]?[item]:[];
    });
    if(candidates.length!==1)throw SyntaxError("unresolved context accessor "+row[2]);
    const [item]=candidates;
    if(row.length===9&&row[6]!==item.via)throw SyntaxError("unavailable provider record "+row[6]);
    const type=item.fields.get(row.at(-1)!),own=row.length===7&&item.direct.get(row[6]);
    if(own)return {type:own,text:local.text+"."+item.name+"()."+row[6]};
    if(!type)throw SyntaxError("unavailable provider field "+row[6]);
    return {type,text:local.text+"."+item.name+"()."+item.via+"."+row.at(-1)};
  }
  if(expected?.name==="Option"&&!expected.binding&&row[0]==="Some"&&row[1]==="("&&row.at(-1)===")"&&
     !c.locals.has("Some")&&!c.functions.has("Some")&&!c.state?.constants.has("Some")&&c.graph.ctx.scope.prelude("Some")){
    const inner=expected.args[0],value=c.expr(row.slice(2,-1),inner);
    c.match(value.type,inner);
    c.graph.caller.compat.add("Some");
    // A struct literal erases its Rust type name in JS. Keep it as the
    // type argument so TypeScript checks all fields before injection.
    const arg=row[3]==="{"&&inner.binding?"<"+c.graph.text(c.graph.caller,inner)+">":"";
    return {type:expected,text:"Some"+arg+"("+value.text+")"};
  }
}

export function optionComparable(g:ReceiverGraph,t:Type){
  const b=t.name==="Option"&&!t.binding&&t.args[0]?.binding;
  return b&&g.factories.enums.tables.get(id(b))?.mode==="unit";
}

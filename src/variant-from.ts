// Convert external From impls over enum discriminants and borrowed records.
// Only expose the fields actually inspected by patterns in these conversions.
import {basename} from "node:path";
import {implementationItems} from "./associated-impl-syntax";
import {bind,inside,print,read} from "./choice-head";
import {matchArms} from "./fragment";
import {sameBinding} from "./input-shapes";
import type {Row} from "./item-syntax";
import {decl} from "./receiver-types";
import {recordFields,typeName,variants} from "./record-fields";
import type {RecordBinding,RecordIndex} from "./record-index";
import {TraitProjections} from "./trait-projections";
import {need} from "./traversal-model";

function declaration(b:RecordBinding,life:boolean){
  const {row,start,vis}=decl(b);
  need(vis==="pub"&&b.owner.local,"public input declaration");
  const a=read(row.slice(start),b.kind+" "+b.name+(life?"<'@l>":"")+" @@body");
  return inside(a.body);
}
function member(b:RecordBinding,name:string){
  need(b.kind==="struct","record field owner");
  const f=recordFields(declaration(b,true),a=>a[0]==="stable_hash").get(name);
  need(f?.vis==="pub"&&!f.initial,"public member "+name);
  return f.type;
}

export function variantFrom(tokens:Row,get?:()=>RecordIndex){
  if(!get||!tokens.includes("From")||!tokens.includes("match")||!tokens.includes("&"))return;
  const p=implementationItems(tokens,["impl"]);
  const reference="impl From<&@ns::@src<'_>> for @dst @@body";
  if(!p||!p.groups.length||!p.items.some(({d})=>bind(d.row,reference))||
    p.items.some(({d})=>!bind(d.row,reference)&&!bind(d.row,"impl From<@src> for @dst @@body")))return;
  const ctx=get(),{scope}=ctx,g=new TraitProjections(ctx);
  const helpers=new Map<string,string>(),imports=new Set<string>(),left=new Set<string>(),seen=new Set<string>();
  const names:Row=[],ctors:Row=[],inputs:Row=[],out:Row=[];
  for(const u of p.groups.flat()){
    const b=scope.find([u.local]);
    const root=u.path.length===1&&u.path[0]==="crate";
    need(!left.has(u.local)&&b&&(root?b.kind==="mod"&&b.owner.id===scope.id.split("::")[0]:
      b.name===u.local&&sameBinding(scope.find(u.path),b)),"named conversion import");
    left.add(u.local);
  }
  let ns="",dst="",spec="";
  const lead=p.notes(p.items[0].at);
  need(scope.prelude("From"),"prelude conversion trait");
  function tags(b:RecordBinding,life:boolean,local:boolean){
    need(b.kind==="enum","discriminant type");
    const values=variants(declaration(b,life),a=>a[0]==="stable_hash");
    inputs.push("export enum "+typeName(b.name)+" { "+[...values.keys()].join(", ")+" }");
    if(local){
      need(left.delete(b.name)&&sameBinding(scope.find([b.name]),b),"named discriminant import");
      names.push(b.name);
    }else need(ns&&sameBinding(scope.find([ns,b.name]),b),"qualified discriminant");
    return values;
  }
  for(const {d,at} of p.items){
    const borrowed=bind(d.row,reference);
    const a=borrowed??read(d.row,"impl From<@src> for @dst @@body");
    const src=typeName(a.src[0]),dest=typeName(a.dst[0]);
    const b=scope.find(a.dst);
    need(b?.kind==="enum"&&b.name===dest&&(!dst||dst===dest)&&!seen.has(src),"unique external conversion");
    seen.add(src);
    if(!dst){
      dst=dest;imports.add(dst);
      need(left.delete(dst),"imported result");
      const info=g.importedType(scope,b);
      need(info.model?.layout==="tagged","tagged result");
      spec=info.spec;
    }
    if(borrowed){
      if(!ns){ns=typeName(a.ns[0]);need(scope.find([ns])?.kind==="mod"&&left.delete(ns),"input namespace");}
      need(ns===a.ns[0],"shared input namespace");
    }
    const f=read(inside(a.body),"fn from(@x:"+(borrowed?"&@ns::@src<'_>":"@src")+")->@dst @@body2",a);
    const m=read(inside(f.body2),"match @x"+(borrowed?".@field":"")+" @@arms",f);
    const x=typeName(m.x[0]),field=borrowed?typeName(m.field[0]):"",obj=x+(field?"."+field:"");
    const source=scope.find(borrowed?[ns,src]:[src]);
    need(source?.name===src,"conversion source");
    const kind=borrowed?source.owner.find(read(member(source,field),"@kind<'@l>").kind):source;
    need(kind,"conversion operand");
    const arms=matchArms(inside(m.arms));
    const local=arms[0]?.pattern[0]===kind.name;
    const values=tags(kind,!!borrowed,local),pending=new Set(values.keys());
    const key=(local?"":ns+"::")+kind.name,operand=key.replace("::",".");
    const results=g.lookup(b).model!.members;
    let payloadTag="",panic="",payload="",payloadType="",nested="";
    const entries:Row=[],cases:Row=[];
    for(let i=0;i<arms.length;i++){
      const {pattern,value}=arms[i];
      if(pattern.join("")==="_"){
        need(i===arms.length-1&&pending.size&&!scope.macro(["panic"])&&bind(value,"panic!(@@msg)")&&/^"[^"{}\\]*"$/.test(value[3]),"literal panic fallback");
        panic=value[3];continue;
      }
      const h=bind(pattern,key+"::@name @@args")??read(pattern,key+"::@name");
      const name=h.name[0],v=values.get(name),tag=operand+"."+name;
      need(v&&pending.delete(name),"known distinct pattern "+name);
      const args=h.args??[],rhs=value[0]==="{"?inside(value):value;
      const ignored=(!args.length&&!v.fields&&!v.tuple)||(bind(args,"(..)")&&v.tuple)||(bind(args,"{..}")&&(v.tuple||v.fields));
      const result=bind(rhs,dst+"::@id")??read(rhs,dst+"::@id @@data");
      const id=result.id[0],ctor=results.get(id);
      need(ctor,"result constructor "+id);
      let expr=dst+"."+id;
      if(!ctor.args.length){
        need(!result.data&&ignored,"unit conversion");
      }else if(ctor.fields){
        need(local&&!payload&&ctor.fields.length===1&&ctor.args[0].name==="bool","single bool field");
        payload=ctor.fields[0];payloadTag=tag;
        if(v.fields){
          need(!borrowed&&v.fields.size===1&&v.fields.get(payload)?.type.join("")==="bool"&&
            bind(args,"{"+payload+"}")&&bind(result.data,"{"+payload+"}"),"bool binding");
          payloadType="boolean";
          expr+="({ "+payload+": "+obj+"."+payload+" ?? false })";
        }else{
          need(borrowed&&v.tuple?.length===1,"borrowed tuple payload");
          const item=kind.owner.find(read(v.tuple[0],"@record<'@l>").record),pat=read(args,"(@arg)");
          need(item&&item.owner.prelude("Option"),"option member");
          const option=read(member(item,payload),"Option<&'@l @inner<'@l>>");
          need(item.owner.find(option.inner)?.kind==="struct","optional record");
          read(result.data,"{"+payload+":@arg."+payload+".is_some()}",pat);
          payloadType="object | null";
          expr+="({ "+payload+": "+obj+"."+payload+" !== null })";
        }
      }else{
        need(ctor.args.length===1&&borrowed,"unary conversion");
        const data=ctor.args[0],ty=data.binding;imports.add(data.name);
        need(ty&&g.lookup(ty).model?.layout==="object"&&sameBinding(scope.find([data.name]),ty),"payload type");
        const family=g.lookup(ty).model!;
        function inner(row:Row,unit:boolean){
          const t=read(row,"("+data.name+"::@variant"+(unit?"":"{@flag:@lit}")+")");
          const variant=t.variant[0],c=family.members.get(variant);
          need(c,"inner variant");
          const k=data.name+"."+variant;
          need(!helpers.has(data.name)||helpers.get(data.name)===k,"one payload constructor per imported type");
          helpers.set(data.name,k);
          if(unit){
            need(!c.args.length,"unit payload");
            if(left.delete(data.name))ctors.push("export enum "+data.name+" { "+variant+" = "+JSON.stringify(variant)+" }");
            return k;
          }
          const flag=t.flag[0];
          need(c.fields?.length===1&&c.fields[0]===flag&&c.args[0].name==="bool"&&["true","false"].includes(t.lit[0]),"boolean variant");
          if(left.delete(data.name))ctors.push("export const "+data.name+" = { "+variant+": ("+variant+": { "+flag+": boolean }): import("+JSON.stringify(spec)+")."+data.name+" => ({ "+variant+" }) };");
          return k+"({ "+flag+": "+t.lit[0]+" })";
        }
        if(ignored)expr+="("+inner(result.data,true)+")";
        else{
          need(local&&!nested&&v.tuple?.length===2&&i+1<arms.length,"nested pair");
          const nr=read(args,"(_,@ns::@kind::@first(_))",{ns:[ns]});
          const part=kind.owner.find(read(v.tuple[1],"@inner<'@l>").inner);
          need(part&&part.name===nr.kind[0],"nested enum type");
          const sub=tags(part,true,false),next=arms[++i];
          const other=read(next.pattern,key+"::"+name+"(_,@ns::@kind::@second(_))",nr);
          const r=read(next.value[0]==="{"?inside(next.value):next.value,dst+"::"+id+" @@data");
          need(sub.size===2&&nr.first[0]!==other.second[0]&&[nr.first[0],other.second[0]].every(n=>sub.get(n)?.tuple?.length===1),"nested coverage");
          nested=part.name;
          payloadTag=tag;
          expr=obj+".v1 === "+print(nr,"@ns.@kind.@first")+"\n                    ? "+expr+"("+inner(result.data,false)+")\n                    : "+expr+"("+inner(r.data,false)+")";
        }
      }
      entries.push("            ["+tag+", "+expr+"],");
      cases.push("            case "+tag+": return "+expr+";");
    }
    need((!pending.size||panic)&&(!nested||(!payload&&!panic)),"exhaustive variant mapping");
    const param=borrowed?ns+"."+src:src+"Value";
    if(borrowed){
      if(nested){
        inputs.push("export class "+kind.name+"Value {",
          "    readonly tag: "+operand+";",
          "    readonly v1: "+nested+" | null;",
          "    constructor(...args: [tag: Exclude<"+operand+", "+payloadTag+">] | [tag: "+payloadTag+", v1: "+nested+"]) {",
          "        this.tag = args[0];",
          "        this.v1 = args[1] ?? null;",
          "    }","}",
          "export class "+src+" { constructor(readonly "+field+": "+kind.name+"Value) {} }");
      }else if(payload){
        inputs.push("export class "+kind.name+"Value { constructor(readonly tag: "+operand+", readonly "+payload+": "+payloadType+") {} }",
          "export class "+src+" { constructor(readonly "+field+": "+kind.name+"Value) {} }");
      }else inputs.push("export type "+src+" = { "+field+": { tag: "+kind.name+" } };");
    }else{
      need(payload,"owned record discriminant");
      inputs.push("export type "+param+" = { tag: Exclude<"+operand+", "+payloadTag+">; "+payload+": null } | { tag: "+payloadTag+"; "+payload+": boolean };");
      names.push(param);
    }
    out.push(...p.notes(at+d.row.length),"export class From"+src+"For"+dst+" {","    static from("+x+": "+param+"): "+dst+" {",
      ...(nested?["        switch ("+obj+".tag) {",...cases,"        }"]:
        ["        return match("+obj+", [",...entries,"        ]"+(panic?", "+panic:"")+");"]),
      "    }","}","");
  }
  need(!left.size&&ns&&ctors.length,"all imports connected");
  g.publish();
  // Keep the source order, placing a projected payload next to its discriminant.
  const order=p.groups.flat().map(u=>u.local);
  function position(name:string){return order.indexOf(order.includes(name)?name:name.replace(/Value$/,""));}
  names.sort((a,b)=>position(a)-position(b));
  const path="./"+basename(scope.file,".rs")+".";
  ctx.provide(scope,"ctors",['export { '+dst+' } from '+JSON.stringify(spec)+';',...ctors,""].join("\n"));
  ctx.provide(scope,"inputs",[...inputs,""].join("\n"));
  return [...lead,"import { "+order.filter(n=>imports.has(n)).join(", ")+" } from "+JSON.stringify(path+"ctors")+";",
    "import { "+names.join(", ")+" } from "+JSON.stringify(path+"inputs")+";",
    "import * as "+ns+" from "+JSON.stringify(path+"inputs")+";",
    'import { matchEnum as match } from "@rc2ts/compat";',"",...out,...p.notes(Infinity)].join("\n").trimEnd()+"\n";
}

// Keep Rust fields and identically named methods in separate namespaces.
import {implementationItems} from "./associated-impl-syntax";
import {CollectionBuilder} from "./collection-builder";
import {IndexContracts,indexSignature} from "./collection-contract";
import {collections} from "./collection-types";
import {sameBinding} from "./input-shapes";
import {metadataAttribute} from "./item-attributes";
import type {Row} from "./item-syntax";
import {decl,members,method,type Method} from "./receiver-types";
import {indent} from "./record-code";
import {structure,typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {shape} from "./record-repetitions";

function render(tokens:Row,ctx:RecordIndex){
  const plan=implementationItems(tokens,["struct","impl"]);
  if(!plan)return;
  const {scope}=ctx,{items,groups,notes}=plan;
  if(!scope.prelude("Vec")||!scope.prelude("Default")||!scope.primitive("usize"))return;
  let glob:Row|undefined,map="",max="";
  const imports:Row=[];
  for(const u of groups.flat()){
    if(u.glob&&!glob){glob=u.path;continue;}
    const b=scope.find(u.path);
    if(!b||u.selfImport||!sameBinding(scope.find([u.local]),b))return;
    const local=typeName(u.local);
    let id;
    if(!map&&(b.hashMap||b.external==="rustc_hash::FxHashMap")){map=local;id="FxHashMap";}
    else if(!max&&/^(?:std|core)::cmp::max$/.test(b.external??"")){max=local;id="max";}
    else return;
    imports.push(id+(local===id?"":" as "+local));
  }
  if(!glob||!map)return;
  const [first,...impls]=items;
  const {d}=first,fields=structure(d),name=typeName(d.row[d.start+1]),data=name+"Data",binding=scope.find([name]);
  if(!fields||!d.vis||d.attrs.length||binding?.owner!==scope||decl(binding).row.join(" ")!==d.row.join(" ")||
     scope.find([data])||new Set([name,data,"usize","Vec","Iterator",map,max]).size!==7)return;
  const dVisibility=d.vis;
  const builder=new CollectionBuilder(name,map,max),traits=new IndexContracts(scope,glob);
  const head=notes(first.at),lines:Row=[...notes(first.at+d.row.length),"type "+data+" = {"];
  for(const f of fields.values()){
    if(f.vis||f.initial||f.name==="constructor")return;
    lines.push("    "+f.name+": "+builder.field(f.name,f.type)+",");
  }
  if(!builder.buckets.size)return;
  lines.push("}","");
  const methods=new Set(["self","constructor"]),body:Row=["private constructor(private self: "+data+") {}"];
  for(const {d,at,kind} of impls){
    const {row,start}=d,open=row.indexOf("{",start);
    if(kind!=="impl"||d.attrs.length||d.vis||open<0)return;
    const membersOf=[...members(row,open)],header=row.slice(start,open);
    const trait=shape(header,"impl @trait for @type",{type:name});
    body.push(...notes(at+open));
    function unique(f:Method){
      if(methods.has(f.name))throw SyntaxError("duplicate method "+f.name);
      methods.add(f.name);
    }
    if(trait){
      const aliases=new Set(traits.associated);
      const fns=traits.add(trait.trait,membersOf);
      for(const slot of traits.associated)if(!aliases.has(slot)){
        if(methods.has(slot))return;
        methods.add(slot);body.push("declare "+slot+": usize;");
      }
      for(const fn of fns){
        unique(fn);
        const {header,result}=indexSignature(fn,scope,traits.associated);
        body.push(header+" {\n    return "+builder.accessor(fn,result)+";\n}");
      }
    }else{
      if(!shape(header,"impl @type",{type:name}))return;
      for(const member of membersOf){
        const f=method(member);
        if(!f?.body||member.row[member.start]!=="fn"||member.attrs.some(a=>!metadataAttribute(a))||member.vis!==dVisibility||
           f.receiver||f.generics.length||f.predicates.length||f.result.join("")!=="Self")return;
        unique(f);body.push(builder.factory(f));
      }
    }
    body.push(...notes(at+row.length));
  }
  if(!traits.bindings.size||max&&!builder.used.has(max))return;
  const owner=traits.bindings.values().next().value!.owner;
  if([...traits.bindings.values()].some(b=>b.owner!==owner))return;
  const alias=typeName(owner.id.split("::").at(-1)![0]);
  if([map,max,name,data].includes(alias))return;
  const types=[...traits.bindings.keys()].map(t=>alias+"."+t);
  const src='import type {usize,Iterator} from "'+collections+'";\n'+[...traits.interfaces.values()].join("\n")+"\n";
  const spec=ctx.inputs(scope,src);
  head.push('import { '+[...imports,"Vec","usize","Iterator"].join(", ")+' } from "'+collections+'";',
    'import type * as '+alias+' from "'+spec+'";',"");
  lines.push("export class "+name+" implements "+types.join(", ")+" {",indent(body.join("\n")),"}",...notes(Infinity));
  return [...head,...lines,""].join("\n");
}

export function collectionRecord(tokens:Row,get:()=>RecordIndex){
  if(!tokens.includes("struct")||!tokens.includes("impl")||!tokens.includes("entry")||!tokens.includes("or_default"))return;
  try{return render(tokens,get());}
  catch(error){if(!(error instanceof SyntaxError))throw error;}
}

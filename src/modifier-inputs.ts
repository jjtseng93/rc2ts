import {ensure} from "./body-inputs";
import {binding} from "./host-project";
import {sameBinding} from "./input-shapes";
import type {Row} from "./item-syntax";
import {callback} from "./libpath-inputs";
import {members} from "./receiver-types";
import {structure,variants} from "./record-fields";
import {recordDeclarations,type RecordBinding,type RecordIndex} from "./record-index";
import {metadata,shape,type Capture} from "./record-repetitions";
import {readDirective,type Directives} from "./use";

function signature(b:RecordBinding,key:string,pattern:string){
  const source=b.owner.local?b.owner.source():recordDeclarations(b.owner.packageTokens!());
  const rows:Row[]=[];
  for(const d of source.implementations){
    const i=d.row.indexOf("{",d.start);
    if(!shape(d.row.slice(d.start,i),"impl @type",{type:b.name}))continue;
    for(const m of members(d.row,i))if(m.vis==="pub"&&m.row[m.start]==="fn"&&m.row[m.start+1]===key)
      rows.push(m.row.slice(m.start,m.row.indexOf("{",m.start)));
  }
  ensure(rows.length===1&&shape(rows[0],pattern,{key}),"invalid option callback "+key);
}

export function modifierInputs(ctx:RecordIndex,n:Capture){
  const scope=ctx.scope,bindings=new Map<string,RecordBinding>();
  for(const row of scope.source().uses){
    const d:Directives={uses:[],modules:[]};
    ensure(readDirective(row,0,d)===row.length,"invalid modifier import");
    for(const u of d.uses){
      const b=scope.find([u.local]);
      ensure(!u.glob&&!u.vis&&!u.extern&&b&&b.owner.local&&b.name===u.local&&!bindings.has(u.local)&&
        sameBinding(scope.find(u.path),b),"unresolved modifier import");
      bindings.set(u.local,b);
    }
  }
  function lookup(id:string,kind:string){
    const b=bindings.get(id);
    ensure(b&&b.kind===kind&&bindings.delete(id),"missing modifier input "+id);
    return b;
  }
  const {features,nightly,enum:tag,diag,fatal,record,enabled,opts}=n;
  const f=lookup(features,"enum"),k=lookup(tag,"enum"),d=lookup(diag,"struct"),
    o=lookup(opts,"struct"),result=lookup(record,"struct");
  ensure(!bindings.size&&scope.primitive("bool")&&scope.primitive("str")&&
    ["None","Some","Option","Vec","format"].every(x=>scope.prelude(x))&&!scope.macro(["format"]),"shadowed modifier input");
  const m=scope.find(["getopts","Matches"]);
  ensure(m?.name==="Matches"&&m.kind==="struct"&&m.owner.registry==="getopts-0.2.24"&&
    m.owner.id==="getopts"&&m.owner.packageTokens,"invalid getopts dependency");
  signature(m,"opt_strs","fn @key(&self,@name:&str)->Vec<String>");
  signature(f,nightly,"fn @key(&self)->bool");
  ensure(f.owner.primitive("bool"),"expected feature predicate");
  const fs=ctx.contractType(f,"export interface "+features+" { "+nightly+"(): boolean; }\n");
  const ds=callback(ctx,d,fatal,true,true);
  ensure(opts==="UnstableOptions"&&o.expandedRecord&&structure(o.expandedRecord)?.get(enabled)?.type.join("")==="bool"&&
    enabled==="unstable_options"&&o.owner.primitive("bool")&&o.owner.source().calls.some(call=>call.row[3]===opts&&
      call.row.join(" ").includes(enabled+" : bool = ( false , parse_no_value ,")),"invalid unstable flag");
  const enumItem=k.owner.source().items.get(tag),code=ctx.load(k.owner);
  ensure(enumItem&&enumItem.attrs.every(a=>metadata([a])||shape(a,"derive(StableHash,Encodable_NoContext,Decodable_NoContext)"))&&shape(enumItem.row.slice(enumItem.start,enumItem.start+3),"enum @tag {",{tag})&&
    k.owner.primitive("bool")&&k.owner.prelude("Option")&&code&&code.includes("export const "+tag+" = {")&&
    code.includes("export class "+tag+"Value extends Enum<typeof "+tag+">"),"missing variant implementation");
  const tags=variants(enumItem.row.slice(enumItem.start+3,-1));
  // A cached output with the same exported name can still assign different
  // ordinals or fields. Verify every tag and payload before sharing values.
  const entries:Row=[];
  for(const [id,v] of tags){
    const fields:Row=[];
    ensure(!v.tuple,"unexpected positional modifier payload");
    for(const [key,f] of v.fields??[]){
      ensure(key!=="tag"&&!f.initial&&f.type.join("")==="Option<bool>","unexpected modifier type");
      fields.push(binding(key)+":Option<bool>,");
    }
    const i=entries.length;
    entries.push(binding(id)+":"+i+(v.fields?"asTag<"+i+",{"+fields.join("")+"}>":"")+",");
  }
  ensure(code.replace(/\/\/.*$/gm,"").replace(/\s/g,"").includes(
    "exportconst"+tag+"={"+entries.join("")+"}asconst;"),"stale modifier payloads");
  const spec=ctx.link(k.owner),value=tag+"Value";
  const r=result.owner.source().items.get(record);
  ensure(r&&metadata(r.attrs)&&shape(r.row.slice(r.start),`struct @record{
    pub @name:String,pub @alias:Option<String>,pub @kind:@tag,pub @flag:Option<bool>,
  }`,{...n,tag})&&result.owner.prelude("Option")&&result.owner.prelude("String")&&result.owner.primitive("bool")&&
    sameBinding(result.owner.find([tag]),k),"unverified modifier result fields");
  // A declaration-only input uses the structural shape. If methods are
  // present the factory must attach them, with this exact argument order.
  const factory=result.owner.source().implementations.some(d=>shape(
    d.row.slice(d.start,d.row.indexOf("{",d.start)),"impl @record",{record}));
  if(factory)ensure(ctx.recordExport?.(result.owner,record,"export const "+record+" = ("+
    n.name+": String, "+n.alias+": Option<String>, "+n.kind+": "+tag+", "+n.flag+": Option<bool>) => ({"),
    "unverified modifier record constructor");
  const rs=factory?ctx.link(result.owner):ctx.contractType(result,'import type { '+value+' } from "'+spec+'";\nexport interface '+record+' { '+
    n.name+': string; '+n.alias+': string | null; '+n.kind+': '+value+'; '+n.flag+': boolean | null; }\n');
  const imports=[
    'import type { '+features+' } from "'+fs+'";',
    'import { '+tag+', '+value+' } from "'+spec+'";',
    'import type { '+diag+' } from "'+ds+'";',
    'import { UnstableOptions, type getopts, Option, str, Some, None, match, Vec, bool } from "@rc2ts/host";',
    'import '+(factory?'':'type ')+'{ '+record+' } from "'+rs+'";',
  ];
  binding(value);
  return {tags,imports,factory};
}

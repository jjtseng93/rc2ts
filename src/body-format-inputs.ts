// Input shapes for structural Debug implementations. The upstream data
// types stay in their declaring module. Consumers pass the actual fields,
// including the Debug implementations of members defined in other crates.
import {ensure} from "./body-inputs";
import {storageKind} from "./collection-types";
import {parametersAt,type Row} from "./item-syntax";
import {sameBinding} from "./input-shapes";
import {pathAt,recordFields,typeName,variants} from "./record-fields";
import type {RecordBinding,RecordScope} from "./record-index";
import {id,implementations} from "./receiver-inputs";
import {decl,formals,region,types} from "./receiver-types";

export function stdFormat(s:RecordScope,path:Row,name:string){
  return new RegExp("^(?:std|core)::fmt::"+name+"$").test(s.find(path)?.external??"");
}
function debug(b:RecordBinding){
  if(decl(b).attrs.some(a=>a[0]==="derive"&&a.includes("Debug")))return true;
  for(const impl of implementations(b,true)){
    if(!impl.trait.length||impl.trait[0]==="!")continue;
    const p=pathAt(impl.trait);
    if(p.end===impl.trait.length&&stdFormat(b.owner,p.path,"Debug"))return true;
  }
  return false;
}

export type Payload={text:string;binding?:RecordBinding};
type Fields=Map<string,Payload>;
type Choices=Map<string,Payload[]>;
export type DebugInput={
  b:RecordBinding;name:string;params:Row;head:string;className:string;fields:Fields;choices:Choices;
};
export class FormatInputs {
  types=new Map<string,DebugInput>();
  private external=new Map<string,{b:RecordBinding;decl:string}>();
  private thin=false;
  constructor(readonly owner:RecordScope,readonly ns:string){}
  add(b:RecordBinding){
    ensure(b.owner===this.owner&&!this.types.has(b.name)&&["struct","enum"].includes(b.kind),"incompatible Debug inputs");
    const d=decl(b),g=formals(b),name=typeName(b.name);
    ensure(d.vis==="pub"&&d.row[g.end]==="{"&&g.params.every(r=>r.length===(r[0]==="'"?2:1)),"unsupported Debug declaration");
    const params=g.params.map(region);
    ensure(new Set(params).size===params.length,"duplicate parameter");
    const v:DebugInput={b,name,params,head:name+types(params),className:name,fields:new Map(),choices:new Map()};
    this.types.set(name,v);
    return v;
  }
  private field(v:DebugInput,row:Row):Payload{
    if(row.length===1&&v.params.includes(row[0]))return {text:typeName(row[0])};
    const {path,end}=pathAt(row),g=parametersAt(row,end),b=this.owner.find(path);
    ensure(path.length===1&&b&&b.name===path[0]&&g.end===row.length,"unknown Debug member "+row.join(""));
    const args=g.params.map(p=>{
      const key=region(p);
      ensure(p.length===(p[0]==="'"?2:1)&&v.params.includes(key),"unbound format parameter");
      return key;
    });
    const name=typeName(b.name),text=name+types(args);
    if((!b.owner.local||b.external)&&storageKind(b)==="ThinVec"){
      ensure(args.length===1&&!args[0].startsWith("$")&&name==="ThinVec","invalid vector item");
      this.thin=true;
      return {text};
    }
    ensure(b.owner.local&&(b.kind==="struct"||b.kind==="enum"),"unavailable data type");
    const params=formals(b).params;
    ensure(params.length===args.length&&params.every((p,i)=>(p[0]==="'")===args[i].startsWith("$")),"incorrect data parameters");
    const local=this.types.get(name);
    if(local){
      ensure(sameBinding(b,local.b)&&b.kind==="struct","ambiguous nested impl");
      return {text,binding:b};
    }
    const prior=this.external.get(name);
    ensure(prior?sameBinding(prior.b,b):debug(b),"missing Debug for "+id(b));
    this.external.set(name,{b,decl:"type "+name+types(params.map(region))+" = fmt.Debug;"});
    return {text};
  }
  resolve(){
    const labels=new Map<DebugInput,string>();
    for(const v of this.types.values()){
      const d=decl(v.b),row=d.row.slice(formals(v.b).end+1,-1);
      if(v.b.kind==="enum"){
        for(const [tag,variant] of variants(row)){
          ensure(variant.tuple?.length&&!variant.fields&&typeName(tag)!=="kind","expected tuple payload");
          const data=variant.tuple.map(r=>this.field(v,r));
          v.choices.set(tag,data);
          if(data.length===1&&data[0].binding){
            const target=this.types.get(data[0].binding.name)!;
            labels.set(target,labels.has(target)?target.name:tag);
          }
        }
      }else{
        for(const [key,f] of recordFields(row)){
          ensure(!f.initial&&f.vis==="pub","inaccessible Debug field");
          v.fields.set(key,this.field(v,f.type));
        }
      }
      ensure(v.fields.size||v.choices.size,"empty data type");
    }
    // An impl for the sole data record of a variant can use that variant
    // as its short name. Keep the original type in its full signature.
    for(const [v,k] of labels)if(!this.types.has(k))v.className=k;
    const used=new Set(["fmt","write","match",this.ns]);
    for(const v of this.types.values()){
      ensure(!used.has(v.className)&&!used.has(v.name)&&!v.params.some(k=>used.has(k)),"ambiguous formatter binding");
      used.add(v.className);
    }
  }
  // Uniform constructor slots give each payload a stable type at all
  // call sites. The dispatcher only unpacks the tuple and forwards it.
  private table(v:DebugInput){
    const variants=[...v.choices.keys()],result:Row=[],arms:Row=[],cases:Row=[];
    const type=this.ns+"."+v.head;
    result.push("    export type "+v.head+" = fmt.Cases<{");
    for(const [name,data] of v.choices)result.push("        "+name+": ["+data.map(p=>p.text).join(", ")+"],");
    result.push("    }>;","    export namespace "+v.name+" {");
    for(const [key,data] of v.choices){
      const param=data.map((p,i)=>"a"+i+": "+p.text).join(", ");
      const names=data.map((_,i)=>"a"+i),tuple=names.length>1?"["+names.join(", ")+"]":names[0];
      const slots=variants.map(k=>k+": "+(k===key?tuple:"undefined"));
      result.push("        export function "+key+types(v.params)+"("+param+"): "+type+" {",
        "            return { kind: "+JSON.stringify(key)+", "+slots.join(", ")+" };","        }");
      arms.push("    "+key+": ("+data.map((p,i)=>"a"+i+": "+(p.binding?this.ns+".":"")+p.text).join(", ")+") => R;");
      const args=data.map((_,i)=>"value."+key+(data.length===1?"":"["+i+"]")).join(", ");
      cases.push("        case "+JSON.stringify(key)+": return arms."+key+"("+args+");");
    }
    result.push("    }");
    ensure(!v.params.includes("R"),"conflicting match result");
    const helper=["export function match"+types([...v.params,"R"])+"(value: "+type+", arms: {",...arms,
      "}): R {","    switch (value.kind) {",...cases,"    }","}"];
    return {result,helper};
  }
  code(){
    const defs:Row=[],helper:Row=[];
    for(const v of this.types.values()){
      if(v.fields.size){
        defs.push("    export interface "+v.head+" {");
        for(const [k,p] of v.fields)defs.push("        "+k+": "+p.text+";");
        defs.push("    }");
      }else{
        ensure(!helper.length,"overlapping match signatures");
        const t=this.table(v);
        defs.push(...t.result);helper.push(...t.helper);
      }
    }
    const vector=this.thin?", type ThinVec":"";
    return ['import { debug_fmt as fmt'+vector+' } from "@rc2ts/collections";',
      'export { debug_fmt as fmt, write_debug as write } from "@rc2ts/collections";',
      ...[...this.external.values()].map(e=>e.decl),"export namespace "+this.ns+" {",...defs,"}",...helper,""].join("\n");
  }
}

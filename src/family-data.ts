// Project only the operations observed on caller-owned values. An enum
// payload retains the original declaration's argument substitution. Only
// methods in matching inherent impls of that receiver are callable.
import {basename} from "node:path";
import {bodyDeclaration,type Case,type EnumItem,type FnItem,type ImplItem,type StructItem} from "./body-declarations";
import {ensure} from "./body-inputs";
import {sameRow} from "./body-obligations";
import type {BodyType} from "./body-type";
import {FamilyTypes,safe,simple} from "./family-types";
import {sameBinding} from "./input-shapes";
import {metadataAttribute} from "./item-attributes";
import type {Row} from "./item-syntax";
import {typeList,type Env,type Signature} from "./protocol-types";
import {decl} from "./receiver-types";
import {declaration,type RecordBinding,type RecordScope} from "./record-index";

type Data={binding:RecordBinding;args:string[];name:string;d:StructItem|EnumItem;env:Env;
  fields:Map<string,Map<string,string>>;methods:Map<string,string>;layout?:"tagged"|"value"|"indexed"};
export type Variant={name:string;fields:Case["fields"];type:string;form:Case["form"];index?:number};
function local(t:BodyType){return t.row.length===1?t.row[0]:undefined;}
function receiver(s:RecordScope,d:ImplItem,b:RecordBinding){
  return d.self.kind==="path"&&!d.self.path.call&&!d.self.path.qualifier&&
    d.self.path.args.slice(0,-1).every(a=>!a.length)&&sameBinding(s.find(d.self.path.segments),b);
}
export function* implementations(types:FamilyTypes,b:RecordBinding,name:string){
  const seen=new Set<RecordScope>();
  for(const scope of [b.owner,...types.scope.implScopes?.(b)??[]]){
    if(seen.has(scope)||!scope.local)continue;
    seen.add(scope);
    for(const impl of scope.source().implementations){
      const prefix=impl.row.slice(0,impl.row.indexOf("{"));
      if(!prefix.includes(b.name)||prefix.includes("for")||!impl.row.includes(name))continue;
      const d=bodyDeclaration(impl,{signaturesOnly:true,member:m=>m.row[m.start]==="fn"&&m.row[m.start+1]===name});
      if(d.kind!=="impl"||d.trait||!receiver(scope,d,b))continue;
      for(const fn of d.items){
        if(fn.kind!=="fn"||fn.name!==name)continue;
        ensure(!d.negative&&!d.vis&&!d.modifiers.length&&!d.predicates.length&&d.attrs.every(a=>metadataAttribute(a))&&
          fn.vis==="pub"&&fn.row.at(-1)==="}"&&fn.attrs.every(a=>metadataAttribute(a)),
          "unsupported inherent implementation "+name);
        yield {scope,d,fn};
      }
    }
  }
}
export function contextParam(types:FamilyTypes,s:RecordScope,d:ImplItem,n:string){
  const p=d.params.find(q=>q.name===n);
  ensure(p?.kind==="type"&&!p.attrs.length&&!p.default&&p.bounds.length===1&&
    sameBinding(s.find(simple(p.bounds[0]).segments),types.input.context)&&p.bounds[0].row.length===1,
    "mistyped context parameter "+n);
}
function typeArgs(t:BodyType){
  ensure(t.kind==="path","non-nominal receiver");
  return t.path.args.at(-1)!.map(a=>{
    ensure(a.kind==="type","non-type receiver parameter");
    return a.type;
  });
}
export class FamilyData{
  private readonly seen=new Map<string,Data>();
  private readonly names=new Map<string,Set<string>>();
  private readonly payloads=new Map<string,{binding:RecordBinding;alias:string}>();
  constructor(readonly types:FamilyTypes){}
  view(type:string){
    const old=this.seen.get(type);
    if(old)return old;
    const ref=this.types.external.get(type);
    ensure(ref&&ref.binding.owner.local,"unresolved family input "+type);
    const d=bodyDeclaration(decl(ref.binding),{signaturesOnly:true});
    ensure((d.kind==="enum"||d.kind==="struct")&&!d.predicates.length&&d.params.length===ref.args.length,
      "unknown family record "+type);
    const env=this.types.environment(this.types.variable,ref.binding.owner);
    env.vars=new Map([["Self",type]]);
    for(const [i,p] of d.params.entries()){
      ensure(p.kind==="type"&&!p.attrs.length&&!p.default,"non-type family record input");
      if(i===0)ensure(ref.args[i]===this.types.variable&&p.bounds.length===1&&p.bounds[0].row.length===1&&
        sameBinding(env.scope.find(simple(p.bounds[0]).segments),this.types.input.context),"mismatched record context");
      else ensure(!p.bounds.length,"constrained payload parameter");
      env.vars.set(p.name,ref.args[i]);
    }
    const result:Data={...ref,d,env,fields:new Map(),methods:new Map()};
    this.seen.set(type,result);
    return result;
  }
  variants(type:string){
    const {d}=this.view(type);
    ensure(d.kind==="enum"&&d.cases.length&&d.cases.every(c=>!c.discriminant),"invalid family variant");
    return d.cases;
  }
  variant(type:string,path:Row):Variant{
    const {binding}=this.view(type),scope=this.types.scope;
    let v=scope.variant(path);
    // Rust has distinct type and value namespaces. A braced struct can
    // share its name with a tuple variant from a public enum glob.
    if(!v&&path.length===2){
      const prefix=scope.find([path[0]]),other=scope.find(path);
      if(prefix?.kind==="mod"&&prefix.owner.local&&other?.kind==="struct"&&other.owner.local){
        const d=bodyDeclaration(decl(other),{signaturesOnly:true});
        if(d.kind==="struct"&&d.form==="struct"){
          for(const row of prefix.owner.source().uses){
            const m=bodyDeclaration(declaration(row));
            if(m.kind!=="use"||m.vis!=="pub")continue;
            for(const u of m.uses){
              if(!u.glob||prefix.owner.find(u.path)?.kind!=="enum")continue;
              const candidate=prefix.owner.variant([...u.path,path[1]]);
              if(!candidate)continue;
              ensure(!v||v.owner===candidate.owner&&v.name===candidate.name,"ambiguous variant glob");
              v=candidate;
            }
          }
        }
      }
    }
    ensure(v&&v.owner===binding.owner&&v.name===binding.name,"wrong variant "+path.join("::")+" for "+type);
    if(path.length>=2&&this.types.input.uses.some(u=>u.local===path[0]&&!u.selfImport)&&scope.find([path[0]])?.kind==="enum")this.types.input.binding([path[0]]);
    const item=this.variants(type).find(c=>c.name===v.variant);
    ensure(item,"unverified variant "+v.variant);
    const id=type+"::"+item.name,keys=this.names.get(id)??new Set<string>();
    ensure(item.name===path.at(-1),"renamed variant needs an explicit runtime mapping");
    keys.add(JSON.stringify(path.join("::")));
    this.names.set(id,keys);
    const ref=this.view(type);
    ref.layout??=this.layout(ref);
    const index=ref.layout==="indexed"?this.variants(type).indexOf(item):undefined;
    return {name:item.name,fields:item.fields,type,form:item.form,index};
  }
  private layout(r:Data):NonNullable<Data["layout"]>{
    const d=r.d;
    if(d.kind!=="enum"||d.params.length!==1||!d.cases.every(c=>c.form==="tuple"&&c.fields.length===1))return "tagged";
    const provider=this.types.input.ctx.load(r.binding.owner);
    if(!provider)return "tagged";
    const param=d.params[0].name,head=r.binding.name+"<"+param+" extends "+this.types.input.context.name+">";
    const nominal="export type "+head+" =",table="export class "+head+" {";
    if(!provider.includes(nominal)&&!provider.includes(table)){
      ensure(!["type","class"].some(k=>provider.includes("export "+k+" "+r.binding.name+"<")),
        "unsupported exported variant layout "+r.binding.name);
      return "tagged";
    }
    const env={...r.env,self:param,vars:new Map(r.env.vars)};
    env.vars.set(param,param);
    const payloads=d.cases.map(c=>this.types.type(c.fields[0].type,env));
    if(provider.includes(nominal)){
      const rows=d.cases.map((c,i)=>"    |{tag:"+JSON.stringify(c.name)+",value:"+payloads[i]+"}");
      ensure(provider.includes([nominal,...rows,""].join("\n")),"unverified named variant fields");
      return "value";
    }
    // A compact generic constructor table stores a variant number in
    // its sole property name. Check every constructor in source order,
    // including payload signatures and their original imports.
    const names=d.cases.map((_,i)=>"v"+i);
    const spec=JSON.stringify("./"+basename(r.binding.owner.file,".rs")+".imports");
    const line=provider.split("\n").find(s=>s.startsWith("import { ")&&s.endsWith(" } from "+spec+";"));
    const imports=line?.slice(9,line.indexOf(" } from ")).split(", ");
    const rows=d.cases.map((c,i)=>"    "+c.name+" = "+names[i]+"<"+payloads[i]+">;");
    ensure(imports&&names.every(n=>imports.includes(n))&&provider.includes([table,...rows,"}"].join("\n")),
      "unverified ordinal variant constructors");
    for(const [i,c] of d.cases.entries()){
      const type=this.types.type(c.fields[0].type,r.env);
      r.fields.set(c.name,new Map([[names[i],type]]));
      // Preserve the original nominal identity for an imported payload.
      // If the family also needs methods, intersect those signatures below.
      const p=this.types.external.get(type);
      if(!p||p.binding.kind!=="struct"||p.name!==p.binding.name||!sameRow(p.args,[this.types.variable]))continue;
      const name=safe(p.name),b=r.binding.owner.find([name]),prior=this.payloads.get(name);
      ensure(b&&sameBinding(b,p.binding)&&imports.includes(name)&&(!prior||sameBinding(prior.binding,b)),
        "unverified ordinal payload "+name);
      if(!prior){
        const path=this.types.input.ctx.relative(r.binding.owner,"imports");
        const alias="import("+JSON.stringify(path)+")."+name;
        this.payloads.set(name,{binding:b,alias});
      }
    }
    return "indexed";
  }
  field(v:Variant,i:number){
    const ref=this.view(v.type),f=v.fields[i];
    ensure(f&&!f.default,"missing enum field");
    const fields=ref.fields.get(v.name)??new Map<string,string>();
    ref.fields.set(v.name,fields);
    const name=v.form!=="tuple"?safe(f.name):v.index!==undefined?"v"+v.index:ref.layout==="value"?"value":"_"+i;
    const type=this.types.type(f.type,ref.env);
    fields.set(name,type);
    return {type,name};
  }
  record(type:string,path:Row){
    const r=this.view(type),d=r.d;
    ensure(sameBinding(this.types.scope.find(path),r.binding)&&d.kind==="struct"&&d.form==="struct"&&
      d.fields.length&&d.fields.every(f=>f.vis==="pub"&&!f.default),"invalid family record initializer");
    const fields=new Map<string,string>();
    for(const f of d.fields)fields.set(safe(f.name),this.types.type(f.type,r.env));
    r.fields.set("",fields);
    return new Map(fields);
  }
  private find(r:Data,key:string,option=false){
    const rows=[...implementations(this.types,r.binding,key)];
    ensure(rows.length===1,"unknown or overlapping receiver "+r.name+"."+key);
    const {scope,d,fn}=rows[0],args=typeArgs(d.self),env=this.types.environment(this.types.variable,scope);
    env.vars=new Map([["Self",r.name+typeList(r.args)]]);
    ensure(d.params.length===args.length&&r.args.length===args.length&&fn.receiver&&
      !fn.receiver.lifetime&&!fn.receiver.mutable&&!fn.receiver.type&&["shared","owned"].includes(fn.receiver.kind),
      "unsupported family receiver "+key);
    for(const [i,p] of d.params.entries()){
      ensure(p.kind==="type"&&!p.default&&!p.attrs.length,"unsupported family receiver parameter");
      if(i===0)contextParam(this.types,scope,d,p.name);
      else ensure(!p.bounds.length,"unknown family receiver bound");
      let term=args[i];
      if(option&&i===1){
        ensure(scope.prelude("Option")&&term.kind==="path"&&sameRow(term.path.segments,["Option"])&&
          typeArgs(term).length===1,"expected specialized optional receiver");
        term=typeArgs(term)[0];
      }
      ensure(local(term)===p.name,"wrong family receiver argument");
      env.vars.set(p.name,r.args[i]);
    }
    return {fn,env};
  }
  method(type:string,key:string):Signature{
    const r=this.view(type),{fn,env}=this.find(r,key);
    ensure(!fn.params.length&&!fn.predicates.length&&fn.receiver?.kind==="owned"&&
      fn.args.every(a=>a.type.kind==="path")&&fn.result?.kind==="path","unsupported external method "+key);
    const sig=this.types.familyMethod(fn,env);
    const formal=this.formals(r);
    const header=key+"("+sig.labels.map((n,i)=>n+": "+this.formal(r,formal,sig.args[i])).join(", ")+"): "+
      this.formal(r,formal,sig.result)+";";
    r.methods.set(key,header);
    return sig;
  }
  // Validate an option-valued callback followed by a method specialized
  // on Wrapper<C, Option<T>>. Its output must be Option<Wrapper<C, T>>.
  mapping(type:string,key:string,after:string,want:string){
    const r=this.view(type),w=this.types.options.get(want),dest=w&&this.types.external.get(w);
    ensure(dest&&sameBinding(dest.binding,r.binding)&&dest.args.length===2&&r.args.length===2&&
      dest.args[0]===r.args[0],"mismatched mapping result "+want);
    const {fn,env}=this.find(r,key),[f,u]=fn.params,p=fn.predicates[0];
    const [c,t]=[...env.vars].filter(([k])=>k!=="Self").map(([k])=>k);
    ensure(fn.receiver?.kind==="owned"&&!fn.modifiers.length&&!fn.variadic&&fn.args.length===1&&
      fn.params.length===2&&f.kind==="type"&&!f.default&&!f.attrs.length&&!f.bounds.length&&
      u.kind==="type"&&!u.default&&!u.attrs.length&&u.bounds.length===1&&
      sameRow(fn.args[0].type.row,[f.name])&&fn.predicates.length===1&&
      sameRow(p.row,[f.name,":","FnOnce","(",t,")","->",u.name])&&env.scope.prelude("FnOnce")&&
      fn.result&&sameRow(fn.result.row,[r.binding.name,"<",c,",",u.name,">"])&&
      sameBinding(env.scope.find([r.binding.name]),r.binding),"invalid mapping signature "+key);
    const b=simple(u.bounds[0]),bound=env.scope.find(b.segments);
    ensure(bound?.kind==="trait"&&bound.owner.local&&sameRow(b.row,[bound.name,"<",c,">"])&&
      sameBinding(this.types.scope.find([bound.name]),bound),"unknown mapping bound");
    this.optionEvidence(bound,dest.args[1]);
    const tr=this.find(r,after,true);
    ensure(!tr.fn.args.length&&!tr.fn.modifiers.length&&!tr.fn.params.length&&!tr.fn.predicates.length&&
      !tr.fn.variadic&&tr.fn.receiver?.kind==="owned"&&tr.fn.result&&
      sameRow(tr.fn.result.row,["Option","<",r.binding.name,"<",c,",",t,">",">"])&&
      sameBinding(tr.env.scope.find([r.binding.name]),r.binding),"invalid transposition "+after);
    const name=r.name,I=this.types.variable;
    this.types.input.imports.add('import type { Option } from "@rc2ts/std-pull";');
    r.methods.set(key,key+"<U extends "+bound.name+"<"+I+">>(f: (value: T1) => Option<U>): "+name+"<"+I+", Option<U>>;");
    r.methods.set(after,after+"<U>(this: "+name+"<"+I+", Option<U>>): Option<"+name+"<"+I+", U>>;");
    const output="Option<"+dest.args[1]+">";
    this.types.options.set(output,dest.args[1]);
    return {input:r.args[1],output};
  }
  private optionEvidence(bound:RecordBinding,type:string){
    const r=this.types.external.get(type),scope=bound.owner;
    ensure(r?.binding.kind==="struct"&&r.args[0]===this.types.variable&&scope.prelude("Option"),
      "unsupported optional mapping output");
    const derives=decl(r.binding).attrs.filter(a=>a[0]==="derive"&&a.includes(bound.name+"_Generic"));
    const marker=r.binding.owner.find([bound.name+"_Generic"]);
    ensure(derives.length===1&&marker?.kind==="macro"&&marker.owner.local&&
      marker.owner.id===scope.id.split("::")[0]+"_macros","missing visitor derivation for "+type);
    const ok=scope.source().implementations.some(d=>{
      const row=d.row.slice(d.start,d.row.indexOf("{"));
      if(!row.includes("Option")||!row.includes(bound.name))return false;
      const i=row[2],a=row[4],t=row[6];
      return sameBinding(scope.find([a]),this.types.input.context)&&sameRow(row,
        ["impl","<",i,":",a,",",t,":",bound.name,"<",i,">",">",bound.name,"<",i,">","for","Option","<",t,">"]);
    });
    ensure(ok,"missing optional visitor implementation");
    const I=this.types.variable,name=r.name.split(".").at(-1),head=[this.types.input.param,...r.args.slice(1).map((_,i)=>"T"+i)];
    const args=[I,...head.slice(1)];
    this.types.input.definitions.set(r.name,"export type "+name+typeList(head)+" = $Value<"+
      JSON.stringify(r.binding.owner.id+"::"+r.binding.name)+", ["+args.join(", ")+"]> & "+bound.name+"<"+I+">;");
  }
  private formals(r:Data){
    return r.args.map((_,i)=>i===0?this.types.variable:"T"+i);
  }
  private formal(r:Data,formals:string[],type:string){
    const at=r.args.indexOf(type);
    if(at!==-1)return formals[at];
    ensure(!r.args.slice(1).some(v=>type.includes(v)),"dependent input method "+r.name);
    return type;
  }
  private signature(r:Data,formal:string[]){
    return formal.length?"<"+[this.types.input.param,...formal.slice(1)].join(", ")+">":"";
  }
  finish(){
    const records=new Map<string,Data>();
    for(const r of this.seen.values()){
      const old=records.get(r.name);
      if(!old)records.set(r.name,r);
      else{
        ensure(sameBinding(r.binding,old.binding)&&!r.fields.size&&!old.fields.size,"ambiguous family record");
        for(const [name,method] of r.methods){
          ensure(!old.methods.has(name)||old.methods.get(name)===method,"conflicting family method");
          old.methods.set(name,method);
        }
      }
    }
    for(const [name,p] of this.payloads){
      if(records.has(name))continue;
      ensure(!this.types.input.definitions.has(name),"conflicting payload declaration "+name);
      this.types.input.definitions.set(name,"export type "+name+"<T> = "+p.alias+"<T>;");
    }
    for(const [name,r] of records){
      const d=r.d,f=this.formals(r);
      const fields=(key:string)=>[...(r.fields.get(key)??[])].map(([n,t])=>"readonly "+n+": "+t);
      const sections:string[]=[];
      if(d.kind==="enum"){
        if(d.cases.every(c=>c.form==="unit")){
          ensure(!r.methods.size&&d.cases.every(c=>!c.discriminant),"unsupported scalar enum");
          sections.push(d.cases.map((_,i)=>i).join(" | "));
        }else{
          sections.push("("+d.cases.map(c=>{
            const keys=this.names.get(name+typeList(r.args)+"::"+c.name);
            const names=["readonly $case?: "+(keys?[...keys].join(" | "):"never")];
            if(r.layout!=="indexed")names.unshift("readonly tag: "+JSON.stringify(c.name));
            return "{ "+[...names,...fields(c.name)].join("; ")+" }";
          }).join(" | ")+")");
        }
      }else{
        const p=this.payloads.get(name);
        if(p){
          ensure(sameBinding(p.binding,r.binding)&&f.length===1,"mismatched payload declaration "+name);
          sections.push(p.alias+typeList(f));
        }
        if(r.fields.size)sections.push("{ "+fields("").join("; ")+" }");
        if(!sections.length)sections.push("$Value<"+JSON.stringify(r.binding.owner.id+"::"+r.binding.name)+", ["+f.join(", ")+"]>");
      }
      if(r.methods.size)sections.push("{ "+[...r.methods.values()].join(" ")+" }");
      this.types.input.definitions.set(name,"export type "+name.split(".").at(-1)+this.signature(r,f)+" = "+sections.join(" & ")+";");
    }
  }
}

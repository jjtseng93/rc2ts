import {choiceFamily} from "./choice-data";
import {shape} from "./record-repetitions";
import {basename} from "node:path";
import {constantRecord,type RecordProjection} from "./trait-record";
import {functionHeader,parameter,parts,type Row} from "./item-syntax";
import {indent,RecordCode,type Imports} from "./record-code";
import {recordFields,typeName} from "./record-fields";
import {attributes,type RecordBinding,type RecordIndex,type RecordScope} from "./record-index";
import {definition,projectionUses,type Projection} from "./record-projection";
import {RecordSchema} from "./record-schema";
import {checkSimilarity} from "./similarity";
import {readDirective,type Directives,type Use} from "./use";
import {unitEnum} from "./unit-enum";
import {associatedType,thinVector,type AssociatedType,type Contract} from "./trait-constants";
import {choices,objectChoice,taggedChoice,type Choices} from "./trait-variants";

type Part={source:string;ts:string};
type Plan={globs:Map<string,string>;owner:RecordScope;key:string;spec:string;uses:Map<string,Use>;imports:Map<string,string>;
  callback?:{name:string;context:string;span:string};parts:Map<string,Part>;associated?:string;tagged:boolean;opaqueAliases:Set<string>;borrowed:Set<string>;optional?:boolean};
type Link={spec:string;conversion?:AssociatedType;model?:Choices;record?:RecordProjection};

function uses(scope:RecordScope){
  const result=new Map<string,Use>();
  for(const row of scope.source().uses){
    const d:Directives={uses:[],modules:[]};
    if(readDirective(row,0,d)!==row.length)continue;
    for(const u of d.uses)if(!u.glob)result.set(u.local,u);
  }
  return result;
}

function route(owner:RecordScope,u:Use){
  const path=[...u.path];
  if(path[0]==="crate")path[0]=owner.id.split("::")[0];
  else if(["self","super"].includes(path[0])){
    const parent=owner.id.split("::");
    while(path[0]==="super"){parent.pop();path.shift();}
    if(path[0]==="self")path.shift();
    path.unshift(...parent);
  }
  return path.join("::");
}

type TypedProjection=Projection&{inputs?:string;inputKey?:string;declarations?:string};
function projection(g:Plan):TypedProjection{
  const refs:Imports=new Map();
  for(const id of g.imports.keys())refs.set(id,{id,value:false});
  const {lines,order}=projectionUses(g.owner,refs,undefined,u=>
    [...g.globs].filter(([,path])=>path===u.path.join("::")).map(([id])=>id));
  const imports:string[]=[],groups=new Map<string,string[]>();
  for(const id of order){
    const spec=g.imports.get(id)!,u=g.uses.get(id)!;
    if(g.globs.has(id)){imports.push("import type { "+id+" } from "+JSON.stringify(spec)+";");continue;}
    const name=u.path.at(-1)!;
    if(g.opaqueAliases.has(id)||u.vis){
      imports.push((u.vis?"export ":"")+"type "+id+" = import("+JSON.stringify(spec)+")."+name+";");
      continue;
    }
    const ids=groups.get(spec)??[];
    ids.push(id===name?id:name+" as "+id);
    groups.set(spec,ids);
  }
  for(const [spec,ids] of groups)imports.push("import { "+ids.join(", ")+" } from "+JSON.stringify(spec)+";");
  if(g.tagged){
    const pair=[...g.parts.values()].some(p=>p.ts.includes(": taggedPair("));
    const record=[...g.parts.values()].some(p=>p.ts.includes(": recordFields("));
    const fields=[...g.parts.values()].some(p=>p.ts.includes(": fields("));
    imports.push('import { '+(fields||record||pair?"variant":"single")+' as tag, '+(record?"recordFields, ":"")+(fields?"fields, ":"")+(pair?"taggedPair, ":"")+'type Variant } from "@rc2ts/compat";');
  }
  const body=[...g.owner.source().items.keys()].flatMap(id=>g.parts.get(id)??[]);
  const source=[...lines,...body.map(d=>d.source)].join("\n");
  const ts=[...imports,"",...body.map(d=>d.ts+"\n")].join("\n");
  const result={scope:g.owner,key:g.key,spec:g.spec,ts,source,reexports:new Set<string>()};
  if(g.borrowed.size&&g.optional&&imports.length===groups.size&&!g.tagged){
    const header:string[]=[],exports:string[]=[],names:string[]=[];
    let at=-1;
    for(const [spec,items] of groups){
      if(!items.every(item=>g.borrowed.has(item))){
        header.push("import { "+items.join(", ")+" } from "+JSON.stringify(spec)+";");
        continue;
      }
      if(at<0)at=header.length;
      names.push(...items);
      if(g.callback&&items.includes(g.callback.name)){
        const {name,context,span}=g.callback;
        if(items.length!==1||!g.imports.has(context)||!g.imports.has(span))throw SyntaxError("invalid callback imports");
        const ref=(key:string)=>"import("+JSON.stringify(g.imports.get(key))+")."+key;
        exports.push("export type "+name+"<F = unknown> = (cx: "+ref(context)+" & F, span: "+ref(span)+") => void;");
      }else exports.push("export type { "+items.join(", ")+" } from "+JSON.stringify(spec)+";");
    }
    if(at<0||order.includes("Option"))throw SyntaxError("invalid optional input group");
    const file=basename(g.owner.file,".rs"),inputKey=g.callback?"callbacks":undefined;
    const path=inputKey?file+"."+inputKey:"@"+file;
    header.splice(at,0,'import type { '+[...names,"Option"].join(", ")+' } from "./'+path+'";');
    exports.push("export type Option<T> = T | null;");
    const compact=[...header,"",...body.map(d=>d.ts+"\n")].join("\n");
    return {...result,ts:compact,inputKey,inputs:exports.join("\n")+"\n"};
  }
  return result;
}

export class TraitProjections{
  readonly data=new Map<string,Projection>();
  readonly groups=new Map<RecordScope,Plan>();
  readonly links=new Map<string,Link>();
  constructor(readonly ctx:RecordIndex){}
  group(b:Pick<RecordBinding,"owner"|"name">,spec:string){
    const current=this.groups.get(b.owner);
    if(current)return current;
    const group:Plan={globs:new Map(),owner:b.owner,key:b.name,spec,uses:uses(b.owner),imports:new Map(),
      parts:new Map(),tagged:false,opaqueAliases:new Set(),borrowed:new Set()};
    this.groups.set(b.owner,group);
    return group;
  }
  // A table outside a trait can use exactly the same enum payloads.
  // Resolve its named imports in the caller, but emit only dependencies.
  importedEnum(owner:RecordBinding,binding:RecordBinding,payload?:RecordBinding){
    if(this.groups.has(owner.owner)||owner.owner===binding.owner)
      throw SyntaxError("expected an external enum");
    this.type(this.group(owner,this.id(owner)),associatedType(owner.owner,[binding.name]),payload);
    this.groups.delete(owner.owner);
    return this.lookup(binding);
  }
  // An external impl can own no named declaration. Use the original
  // source module to resolve its imports without inventing a local type.
  importedType(owner:RecordScope,binding:RecordBinding){
    if(this.groups.has(owner)||owner===binding.owner)throw SyntaxError("expected an imported type");
    this.type(this.group({owner,name:binding.name},owner.id),associatedType(owner,[binding.name]));
    this.groups.delete(owner);
    return this.lookup(binding);
  }
  result():TypedProjection[]{
    return [...this.data.values(),...[...this.groups.values()].map(projection),...[...this.links.values()].flatMap(l=>l.record??[])];
  }
  publish(){
    const result=this.result();
    for(const p of result)checkSimilarity(p.spec,p.source,p.ts);
    for(const p of result){
      if(p.inputs&&p.inputKey)this.ctx.provide(p.scope,p.inputKey,p.inputs);
      else if(p.inputs)this.ctx.inputs(p.scope,p.inputs);
      if(p.declarations)this.ctx.inputs(p.scope,p.declarations);
      this.ctx.provide(p.scope,p.key,p.ts,p.spec);
    }
  }
  id(b:RecordBinding){return b.owner.id+"::"+b.name;}
  lookup(b:RecordBinding){
    const result=this.links.get(this.id(b));
    if(!result)throw SyntaxError("unprojected type "+this.id(b));
    return result;
  }
  // Preserve the named import in the defining module, including through a
  // public reexport. A crate-relative path is rooted in that crate.
  dependency(g:Plan,t:AssociatedType,payload?:RecordBinding,constant=false){
    const b=t.binding!,name=typeName(t.name),same=g.owner===b.owner;
    const u=g.uses.get(name);
    if(!same&&(!u||u.local!==b.name))throw SyntaxError("missing named dependency "+name);
    const id=this.id(b);
    let link=this.links.get(id);
    if(!link){
      const spec=same?id:route(g.owner,u!);
      if(b.kind==="struct"){
        if(same)throw SyntaxError("local opaque dependency "+id);
        const record=constant?constantRecord(this.ctx,b,spec.replace(/::([^:]+)$/,"::@$1")):undefined;
        link=record?{spec:record.spec,record}:{spec:this.ctx.typeImport(g.owner,u!.path)};
        this.links.set(id,link);
      }else{
        const model=choices(b,payload);
        if(!same&&model.layout==="unit"){
          link={spec:this.ctx.typeImport(g.owner,u!.path),model};
          this.links.set(id,link);
        }else{
          const full=!same&&!payload&&this.ctx.load(b.owner);
          if(full){
            // The named-field constructor below passes arguments in Rust
            // declaration order. Require that exact provider representation.
            const code=new RecordCode(new RecordSchema(true),b.owner,this.ctx.env);
            const emitted=definition(code,code.schema.include(b));
            if(!full.includes(emitted.ts))throw SyntaxError("unexpected enum representation "+id);
            model.layout="external";
            link={spec:this.ctx.link(b.owner,spec),model};
            this.links.set(id,link);
          }else{
            const other=this.group(b,spec);
            link={spec:other.spec,model};
            this.links.set(id,link);
            this.emitEnum(other,model);
          }
        }
      }
    }
    if(!same)g.imports.set(name,link.spec);
    return name;
  }
  type(g:Plan,t:AssociatedType,payload?:RecordBinding):string{
    if(t.binding){
      if(t.args.length)throw SyntaxError("unsupported parameterized enum "+t.name);
      return this.dependency(g,t,payload);
    }
    if(t.name==="ThinVec"&&t.args.length===1){
      const item=t.args[0],b=item.binding,d=g.owner.source().items.get(item.name);
      if(b?.symbolType||b?.kind==="struct"&&b.owner!==g.owner&&g.uses.has(b.name)||b?.kind==="enum"&&b.owner===g.owner||item.name==="tuple"&&item.args.length===2){
        g.imports.set("ThinVec","@rc2ts/collections");
        return "ThinVec<"+this.type(g,item)+">";
      }
      if(!b||b.owner!==g.owner||b.kind!=="struct"||!d||d.row[d.start+2]!=="{")throw SyntaxError("expected vector element");
      g.imports.set("ThinVec","@rc2ts/collections");
      const fields=recordFields(d.row.slice(d.start+3,-1)),entries:string[]=[];
      for(const [id,field] of fields){
        if(field.vis!=="pub"||field.initial)throw SyntaxError("private vector field");
        entries.push(id+": "+this.type(g,associatedType(g.owner,field.type))+",");
      }
      g.parts.set(item.name,{source:d.row.join(" "),ts:"export interface "+item.name+" {\n"+indent(entries.join("\n"))+"\n}"});
      this.links.set(this.id(b),{spec:g.spec});
      return "ThinVec<"+item.name+">";
    }
    if(t.name==="tuple"&&t.args.length===2)return "["+t.args.map(a=>this.type(g,a)).join(", ")+"]";
    if(t.name==="&[]")return "readonly "+this.type(g,t.args[0])+"[]";
    if(t.name==="bool")return "boolean";
    if(/^[iu](8|16|32)$/.test(t.name))return "number";
    if(t.name==="&str")return "string";
    if(t.name==="Box"&&t.args.length===1&&t.args[0].binding){
      const b=t.args[0].binding;
      if(b.owner===g.owner&&b.kind==="struct"&&b.name===t.args[0].name)return "import("+JSON.stringify(this.ctx.typeImport(b.owner,[b.name]))+")."+b.name;
      if(g.uses.has(b.name)||t.args[0].name!==b.name||b.owner===g.owner)throw SyntaxError("unverified boxed record");
      const glob=g.owner.source().uses.flatMap(row=>{
        const d:Directives={uses:[],modules:[]};
        if(readDirective(row,0,d)!==row.length)return [];
        return d.uses.filter(u=>u.glob&&g.owner.find([...u.path,b.name])?.owner===b.owner);
      });
      if(glob.length!==1)throw SyntaxError("expected one data glob");
      const key=this.id(b);
      if(!this.data.has(key))this.data.set(key,choiceFamily(this.ctx,b));
      g.globs.set(b.name,glob[0].path.join("::"));
      g.imports.set(b.name,this.data.get(key)!.spec);
      return b.name;
    }
    if(t.name==="Option"&&t.args[0].name!=="Option")return this.type(g,t.args[0])+" | null";
    if(t.name==="fn"&&t.args.length===2&&t.args[0].binding?.kind==="struct"){
      const input=t.args[0],result=this.type(g,t.args[1],input.binding);
      return "("+typeName(input.param??input.name.toLowerCase())+": "+this.type(g,input)+") => "+result;
    }
    throw SyntaxError("unresolved projected type "+t.name);
  }
  private emitEnum(g:Plan,model:Choices){
    const {binding,source,layout}=model,{name}=binding,values=[...model.members.values()];
    const type=(t:AssociatedType)=>this.type(g,t);
    let ts:string;
    if(layout==="unit")ts=unitEnum(name,values.map(v=>({name:v.name,docs:[]})));
    else if(layout==="object"){
      const entries=values.map(v=>objectChoice(v,type));
      ts="export type "+name+" =\n"+entries.map(s=>"    | "+s).join("\n")+";";
      // A union of tuple constructors can refer to other types solely in
      // type position, via a TS import type query.
      if(values.every(v=>!v.fields))for(const v of values)for(const arg of v.args)
        if(arg.binding?.owner!==g.owner&&arg.binding)g.opaqueAliases.add(arg.name);
    }else{
      g.tagged=true;
      // A mutable choice between a unit and a vector keeps a fixed object
      // layout so Bun can devirtualize vector methods after the state changes.
      const unit=values.find(v=>!v.args.length),vec=values.find(v=>!v.fields&&v.args.length===1&&v.args[0].name==="ThinVec");
      // Keep a record among unit variants separate from tuples and the
      // multi-payload constructors that also carry scalar positions.
      const record=unit&&values.filter(v=>v.args.length).length===1;
      if(values.length===2&&unit&&vec){
        const klass=name+"Case";
        if(g.owner.source().items.has(klass)||g.imports.has(klass))throw SyntaxError("choice helper collision");
        ts=["class "+klass+"<N extends number, T> {",
          "    constructor(readonly tag: N, readonly v0: T) {}","}",
          "export const "+name+" = {",...values.map(v=>indent(v===unit?
            v.name+": new "+klass+"("+v.tag+", null),":
            v.name+": (values: "+type(v.args[0])+") => new "+klass+"("+v.tag+", values),")),
          "} as const;","export type "+name+" = Variant<typeof "+name+">;"].join("\n");
      }else ts=["export const "+name+" = {",...values.map(c=>{
        const ctor=c.fields&&c.args.length>1?(record?"recordFields":"fields"):
          c.args.length===1&&c.args[0].name==="ThinVec"?"fields":"tag";
        return indent(taggedChoice(c,type,ctor));
      }),
        "} as const;","export type "+name+" = Variant<typeof "+name+">;"].join("\n");
    }
    g.parts.set(name,{source,ts});
  }
  trait(trait:Contract){
    const {binding}=trait;
    const g=this.group(binding,this.id(binding));
    const name=binding.name,lines:string[]=[];
    if(g.parts.has(name))return g;
    if(trait.types.size){
      if(g.associated&&g.associated!==name)throw SyntaxError("multiple associated type families");
      g.associated=name;
    }
    if(g.key!==name){
      g.key=g.associated?"traits."+g.associated:"traits";
      g.spec=g.owner.id+"::@"+g.key;
    }
    this.links.set(this.id(binding),{spec:g.spec});
    const [item]=trait.types.keys();
    if(trait.types.size>1||item&&trait.types.get(item)!.length)throw SyntaxError("unsupported associated types "+name);
    const generic=item?"<"+typeName(item)+">":"";
    for(const c of trait.constants.values()){
      if(item&&c.type.binding?.kind==="type"&&c.type.args.length===1&&c.type.args[0].name==="Self::"+item){
        const b=c.type.binding,d=g.owner.source().items.get(b.name);
        const p=d&&shape(d.row.slice(d.start),"type @name<@e> = fn(ThinVec<@e>, @span) -> @out;");
        if(!d||!p||p.name!==b.name||b.owner!==g.owner||!thinVector(g.owner.find(["ThinVec"])))
          throw SyntaxError("expected associated vector conversion");
        const span=associatedType(g.owner,[p.span]),out=associatedType(g.owner,[p.out]);
        if(span.binding?.kind!=="struct"||out.binding?.kind!=="enum")throw SyntaxError("invalid conversion arguments");
        g.imports.set("ThinVec","@rc2ts/collections");
        const code="export type "+b.name+"<"+p.e+"> = (items: ThinVec<"+p.e+">, span: "+this.type(g,span)+") => "+this.type(g,out,span.binding)+";";
        g.parts.set(b.name,{source:d.row.join(" "),ts:code});
        this.links.set(this.id(b),{spec:g.spec,conversion:out});
        lines.push("abstract readonly "+c.name+": "+b.name+generic+";");
        continue;
      }
      const type=c.type.binding?.kind==="struct"&&!c.type.args.length?
        this.dependency(g,c.type,undefined,true):this.type(g,c.type);
      let value="";
      if(c.value){
        if(c.value.length!==3||c.value[1]!=="::"||!c.type.binding)throw SyntaxError("expected a unit enum default");
        const v=g.owner.variant([c.value[0],c.value[2]]),b=c.type.binding;
        const model=this.lookup(b).model;
        if(!v||v.owner!==b.owner||v.name!==b.name||model?.members.get(v.variant)?.args.length!==0)
          throw SyntaxError("invalid default "+c.name);
        value=" = "+(model.layout==="object"?JSON.stringify(v.variant):b.name+"."+v.variant);
      }
      lines.push((value?"":"abstract ")+"readonly "+c.name+": "+type+value+";");
    }
    for(const row of trait.methods.values()){
      const fn=functionHeader(row,attributes(row).end);
      const required=fn&&row[fn.body]===";";
      if(!fn||fn.generics.length||fn.predicates.length||!required&&(fn.result.length||row.slice(fn.body).join("")!=="{}"))
        throw SyntaxError("expected an empty default hook");
      const params=fn.params.map(tokens=>{
        const p=parameter(tokens);
        if(!p||p.mutable)throw SyntaxError("unsupported default hook input");
        let type=p.type;
        if(type[0]==="&")type=type.slice(type[1]==="mut"?2:1);
        if(type[1]==="<"&&type.at(-1)===">"&&parts(type.slice(2,-1)).every(r=>r.join("")==="'_"))
          type=type.slice(0,1);
        const t=associatedType(g.owner,type);
        if(t.binding&&p.type[0]==="&")g.borrowed.add(t.name);
        if(t.binding?.kind==="enum"&&required){
          const b=t.binding,route=g.uses.get(t.name)!;
          const spec=this.ctx.typeImport(g.owner,route.path);
          this.links.set(this.id(b),{spec});
          g.imports.set(t.name,spec);
        }
        return typeName(p.name)+": "+this.type(g,t);
      });
      const signature=typeName(fn.name)+"("+params.join(", ")+")";
      if(required){
        if(item&&shape(fn.result,"impl IntoIterator<Item = Self::@item>",{item})&&g.owner.prelude("IntoIterator")){
          lines.push("abstract "+signature+": Iterable"+generic+";");continue;
        }
        const result=associatedType(g.owner,fn.result);
        if(result.name!=="Option"||result.args[0].binding?.kind!=="enum")throw SyntaxError("expected optional enum");
        const refs=new Set<RecordBinding>();
        for(const method of trait.methods.values()){
          const decl=functionHeader(method,attributes(method).end)!;
          for(const p of decl.params){
            const r=parameter(p)?.type;
            if(r?.length!==1)continue;
            const b=g.owner.find(r);
            if(b?.kind==="struct")refs.add(b);
          }
        }
        if(refs.size!==1)throw SyntaxError("ambiguous result payload");
        const output=this.type(g,result.args[0],[...refs][0]);
        g.optional=true;
        lines.push("abstract "+signature+": Option<"+output+">;");
      }else lines.push(signature+" {}");
    }
    const source=g.owner.source().items.get(name)!.row.join(" ");
    g.parts.set(name,{source,ts:["export abstract class "+name+generic+" {",...lines.map(indent),"}"].join("\n")});
    return g;
  }
}

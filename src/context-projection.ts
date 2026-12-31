// Type-only input surface for a coherent projection of a source module.
// The actual operations remain in its executable sibling.
import {basename,dirname,relative} from "node:path";
import {bodyDeclaration} from "./body-declarations";
import {ident,parameterId,variables,type Term} from "./body-values";
import {ensure} from "./body-inputs";
import {sameBinding} from "./input-shapes";
import type {ContextDefaults} from "./context-defaults";
import type {RecordBinding,RecordScope} from "./record-index";
import type {Row} from "./item-syntax";
import {declaration} from "./record-index";
import {derefTrait} from "./body-deref";
import {metadataAttribute} from "./item-attributes";

export class ProjectionTypes{
  readonly names=new Set<string>();
  readonly methods=new Set<string>();
  private dereferenced=false;
  private readonly aliases=new Map<string,string>();
  private readonly used=new Map<string,RecordBinding>();
  private readonly context:string;
  constructor(private readonly outer:ContextDefaults,readonly scope:RecordScope){
    const origin=outer.scope.file;
    const path=relative(dirname(scope.file),dirname(origin));
    this.context=(!path?".":path.startsWith(".")?path:"./"+path)+"/@"+basename(origin,".rs");
  }
  private use(name:string,b:RecordBinding){
    const prev=this.used.get(name);
    ensure(!prev||sameBinding(prev,b),"different projected type "+name);
    this.used.set(name,b);
  }
  bind(b:RecordBinding){
    if(b.owner===this.scope)return;
    const name=ident(b.name);
    this.use(name,b);
    const spec=this.outer.spec.context.record?.(b);
    ensure(spec,"unavailable projection type "+name);
    this.names.add(name);
    const params=this.outer.catalog.infer.catalog.declaration(b);
    if(!params.params.length)this.aliases.set(name,"export type "+name+" = import("+JSON.stringify(spec)+")."+name+";");
    else{
      ensure(params.params.length===1&&params.params[0].kind==="lifetime","unsupported context input "+name);
      this.aliases.set(name,"export type "+name+"<R> = import("+JSON.stringify(spec)+")."+name+"<R>;");
    }
  }
  view(t:Term){
    const s=this.outer.views.shape(t);
    this.use(t.binding!.name,t.binding!);
    this.names.add(s.alias);
    this.aliases.set(s.alias,"export type "+s.alias+"<R, S extends Types> = import("+JSON.stringify(this.context)+")."+s.alias+"<R, S>;");
    return s.alias;
  }
  private field(t:Term):string{
    if(t.parameter||t.region)return t.name;
    if(!t.binding){
      ensure(t.name==="Option"&&t.args.length===1&&t.args[0].parameter&&!t.args[0].region,"invalid projected option");
      return this.field(t.args[0])+" | null";
    }
    this.bind(t.binding);
    return ident(t.binding.name)+(t.args.length?"<"+t.args.map(a=>this.field(a)).join(", ")+">":"");
  }
  record(t:Term,index:number){
    const b=t.binding,d=t.def;
    ensure(b?.owner===this.scope&&d?.kind==="struct"&&d.form==="struct"&&d.vis==="pub"&&
      !d.predicates.length&&d.attrs.every(a=>a[0]==="derive"||metadataAttribute(a))&&
      d.params.every(p=>!p.attrs.length&&(p.kind==="lifetime"||p.kind==="type"&&!p.default)&&!p.bounds.length),
      "invalid projected record declaration");
    const vars=variables(d);
    const fields=d.fields.map(f=>{
      ensure(f.vis==="pub"&&!f.default&&!f.attrs.length,"private projected field");
      const t=this.outer.catalog.infer.resolve(f.type,vars,this.scope);
      return ident(f.name)+": "+this.field(t)+";";
    });
    const name=ident(b.name),args="<"+d.params.map(parameterId).join(", ")+">";
    const path=this.outer.spec.context.record?.(b);
    ensure(path,"missing nominal type "+b.name);
    const base="Base"+index;
    this.names.add(base);
    this.aliases.set(base,"export type { "+name+" as "+base+" } from "+JSON.stringify(path)+";");
    return {source:d.row.join(" "),code:"type "+name+args+" = "+base+args+" & { "+fields.join(" ")+" };"};
  }
  private input(t:Term):string{
    if(t.parameter)return t.name.replace(/^Self\b/,"S");
    if(t.args.length===1&&t.args[0].region)return this.view(t)+"<"+t.args[0].name+", S>";
    return this.field(t);
  }
  render(){
    const {catalog:cat,scope:caller}=this.outer;
    const args:Row=cat.def.params.map(parameterId);
    const name=ident(cat.def.name);
    this.names.add(name);
    this.use(name,cat.trait);
    const functions:Row=[];
    for(const key of this.methods){
      const fn=cat.members.get(key);
      ensure(fn&&!fn.params.length&&!fn.predicates.length,"invalid context member "+key);
      const params=fn.args.map((a,i)=>"arg"+i+": "+this.input(cat.infer.resolve(a.type,cat.vars,caller)));
      const result=this.input(cat.infer.resolve(fn.result,cat.vars,caller));
      functions.push("    "+ident(key)+"("+params.join(", ")+"): "+result+";");
    }
    ensure(functions.length,"empty projected context");
    return ["import type { Types } from "+JSON.stringify(this.context)+";",...this.aliases.values(),
      "export type "+name+"<"+[...args,"S extends Types"].join(", ")+"> = Types & {",...functions,"};",""].join("\n");
  }
  deref(){
    const hit=this.scope.source().uses.some(row=>{
      if(!row.includes("Deref"))return false;
      const d=bodyDeclaration(declaration(row));
      return d.kind==="use"&&d.uses.some(u=>{
        const b=!u.glob&&u.path.at(-1)==="Deref"&&this.scope.find(u.path);
        return b&&derefTrait(false)(b);
      });
    });
    this.dereferenced||=hit;
    return hit;
  }
  sourceImports(){
    const lines:Row=[];
    const clauses=this.scope.source().uses.map(row=>{
      const d=bodyDeclaration(declaration(row));
      ensure(d.kind==="use","invalid source import");
      return d;
    });
    const explicit=new Set(clauses.flatMap(d=>d.uses.filter(u=>!u.glob).map(u=>u.local)));
    for(const d of clauses){
      const row=d.row;
      const entries=d.uses.filter(u=>{
        if(u.glob)return [...this.used].some(([name,b])=>!explicit.has(name)&&sameBinding(this.scope.find([name]),b)&&
          sameBinding(this.scope.find([...u.path,b.name]),b));
        if(this.dereferenced&&u.path.at(-1)==="Deref"){
          const b=this.scope.find(u.path);
          return b&&derefTrait(false)(b);
        }
        const b=this.used.get(u.local);
        return b&&sameBinding(this.scope.find(u.path),b);
      });
      if(!entries.length)continue;
      if(entries.length===d.uses.length){lines.push(row.join(" "));continue;}
      for(const u of entries){
        const name=u.glob?"::*":u.local===u.path.at(-1)?"":" as "+u.local;
        lines.push("use "+u.path.join("::")+name+";");
      }
    }
    return lines;
  }
}

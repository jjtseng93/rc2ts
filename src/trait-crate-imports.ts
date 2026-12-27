// Keep crate:: paths distinct from globals. A caller-local import module
// exposes just this caller's named imports, since its borrowed types can
// require a different set of members from those of another caller.
import type {Use} from "./use";
import type {Values} from "./trait-values";
import {typeName} from "./record-fields";

export class CrateImports {
  private names=new Set<string>();
  readonly adapterTypes=new Set<string>();
  private namespaces=new Map<string,Map<string,string>>();
  private exports=new Map<string,Map<string,string>>();
  constructor(readonly uses:Use[]){
    if(uses.some(u=>u.glob||u.local!==u.path.at(-1)))return;
    for(const u of uses)if(u.path[0]==="crate")this.names.add(u.local);
  }
  has(name:string){return this.names.has(name);}
  private define(groups:Map<string,Map<string,string>>,name:string,key:string,value:string){
    const entries=groups.get(name)??new Map<string,string>();
    if(entries.has(key)&&entries.get(key)!==value)throw SyntaxError("conflicting crate import "+name+"."+key);
    entries.set(key,value);
    groups.set(name,entries);
  }
  // These are the actual expanded initializers, never a global table
  // keyed by the spelling of a macro or one of its arms.
  factory(name:string,arm:string,type:string,record:string){
    this.define(this.exports,name,typeName(arm),"(): "+type+" => ("+record+")");
    return name+"."+arm+"()";
  }
  discriminant(name:string,key:string,tag:string){
    this.define(this.exports,name,typeName(key),JSON.stringify(tag));
    return name+"."+key;
  }
  diagnostic(path:string[],text:string){
    if(path.length!==3||path[0]!=="crate"||!this.names.size)return;
    this.define(this.namespaces,typeName(path[1]),typeName(path[2]),text);
    return path.join(".");
  }
  render(v:Values,groups:Map<string,string[]>,local:string){
    if(!this.namespaces.size&&!this.exports.size)return;
    const body:string[]=[],lines:string[]=[],names=new Set<string>();
    for(const [spec,ids] of groups){
      const keep:string[]=[];
      for(const id of ids){
        if(!this.has(id)){keep.push(id);continue;}
        names.add(id);
        if(spec===local)body.push("export type "+id+" = import("+JSON.stringify(spec)+")."+id+";");
        else body.push("export { "+id+" } from "+JSON.stringify(spec)+";");
      }
      if(keep.length)lines.push("import "+(spec===local?"type ":"")+"{ "+keep.join(", ")+" } from "+JSON.stringify(spec)+";");
    }
    for(const id of this.adapterTypes){
      if(names.has(id))continue;
      const entry=v.imports.get(id);
      if(!entry)throw SyntaxError("missing constructor input "+id);
      body.push("type "+id+" = import("+JSON.stringify(entry.spec)+")."+entry.id+";");
    }
    const literal=(fields:Map<string,string>)=>"{ "+[...fields].map(([id,value])=>id+": "+value).join(", ")+" }";
    for(const [id,fn] of v.functions){
      if(!this.has(id)||names.has(id))throw SyntaxError("ambiguous crate constructor "+id);
      names.add(id);
      body.push("export const "+id+" = "+fn+";");
    }
    for(const [id,methods] of v.constructors){
      if(!names.has(id)||this.exports.has(id))throw SyntaxError("ambiguous constructor import "+id);
      body.push("export const "+id+" = "+literal(methods)+";");
    }
    for(const [id,methods] of this.exports){
      if(!this.has(id)||v.imports.get(id)?.value)throw SyntaxError("ambiguous crate item "+id);
      names.add(id);
      body.push("export const "+id+" = "+literal(methods)+" as const;");
    }
    const ordered=this.uses.filter(u=>names.has(u.local)).map(u=>u.local);
    if(ordered.length!==names.size)throw SyntaxError("missing crate imports");
    if(this.namespaces.size){
      if(v.imports.has("crate"))throw SyntaxError("shadowed crate root");
      body.push("export const crate = "+literal(new Map([...this.namespaces].map(([id,fields])=>[id,literal(fields)])))+" as const;");
      ordered.push("crate");
    }
    const key="imports";
    lines.push("import { "+ordered.join(", ")+" } from "+JSON.stringify(v.ctx.relative(v.ctx.scope,key))+";");
    return {lines,publish(){v.ctx.provide(v.ctx.scope,key,body.join("\n")+"\n");}};
  }
}

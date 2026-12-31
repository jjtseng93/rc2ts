import type {RecordMethodRef} from "./use";
import {ensure} from "./body-inputs";
// A method may be the only external dependency, or be part of a larger
// callable graph requested by a later default. Publish each import once.
export class ContextReferences{
  private readonly refs=new Map<string,RecordMethodRef>();
  private readonly groups=new Map<string,string>();
  has(key:string){return this.groups.has(key)||this.refs.has(key);}
  declare(key:string,ref:RecordMethodRef){
    const prior=this.refs.get(key);
    ensure(!prior||prior.spec===ref.spec,"conflicting record method "+key);
    this.refs.set(key,ref);
  }
  group(key:string,source:string){
    const prior=this.groups.get(key);
    ensure(!prior||prior===source,"conflicting context provider "+key);
    this.groups.set(key,source);
  }
  finish(prelude:Set<string>){
    const sources=new Map<string,Set<string>>();
    for(const [key,ref] of this.refs){
      if(this.groups.has(key))continue;
      ref.emit();
      this.group(key,ref.spec);
    }
    for(const [key,spec] of this.groups){
      ensure(![...prelude].some(s=>s.startsWith("import { "+key+" } from ")&&!s.endsWith(JSON.stringify(spec)+";")),
        "conflicting record import "+key);
      const names=sources.get(spec)??new Set<string>();
      names.add(key);
      sources.set(spec,names);
    }
    for(const [spec,names] of sources)prelude.add("import { "+[...names].join(", ")+" } from "+JSON.stringify(spec)+";");
  }
}

import {ensure} from "./body-inputs";
import {sameBinding} from "./input-shapes";
import {ident,type Value} from "./body-values";
import type {RecordEnum} from "./body-record-enums";
import type {StandardBindings} from "./body-standard-bindings";

export class EnumDisplay{
  private readonly calls=new Map<RecordEnum,{name:string;local:string}>();
  constructor(private readonly space:StandardBindings){}
  projected(v:Value){
    const {type:t}=v;
    const active=this.space.recordCases(t);
    if(active)return !!active.mixed;
    if(!t.binding?.expanded||t.def?.kind!=="enum"||t.qualifiedName||t.pointee)return false;
    const binding=t.binding,{scope}=this.space.ctx;
    const name=[t.name,...this.space.sources.keys()].find(k=>sameBinding(scope.find([k]),binding));
    const layout=name&&this.space.records.layout(t,ident(name));
    if(!name||!layout||!layout.mixed||!layout.definition.description)return false;
    this.space.inputVariant(t,[name,layout.mixed.payload]);
    return !!this.space.recordCases(t)?.mixed;
  }
  call(v:Value,locals:ReadonlyMap<string,Value>){
    const layout=this.space.recordCases(v.type);
    ensure(layout?.mixed&&!v.type.pointee&&v.type.borrow!=="mut","unsupported enum display");
    let entry=this.calls.get(layout);
    if(!entry){
      const code=layout.definition.description;
      ensure(code,"unverified borrowed enum display "+layout.definition.name);
      let local=ident(layout.local+"_"+code.method);
      while(this.space.used.has(local)||this.space.helpers.has(local)||locals.has(local))local="$"+local;
      this.space.used.add(local);
      this.calls.set(layout,entry={...code,local});
    }
    ensure(!locals.has(entry.local),"shadowed enum method");
    return entry.local+"("+v.ts+")";
  }
  publish(){
    return [...this.calls].map(([{spec},{name,local}])=>{
      return "import { "+name+(name===local?"":" as "+local)+" } from "+JSON.stringify(spec)+";";
    });
  }
}

import {sameProjectedType} from "./body-obligations";
import {ensure} from "./body-inputs";
import {ident,show,type Term} from "./body-values";
import type {RecordIndex,RecordBinding} from "./record-index";
import type {ResolveUse,Use} from "./use";
import type {Row} from "./item-syntax";
export type ContextIndex=ReturnType<NonNullable<ResolveUse["contextTrait"]>>;
export type ContextSpec={
  record:RecordIndex;context:ContextIndex;resolve:ResolveUse;uses:Use[];name:string;
  consumed:Set<string>;prelude:Set<string>;imports:Set<string>;views:Map<string,string>;
  records:import("./context-references").ContextReferences;
  dereferenced:Set<string>;taken:(key:string)=>boolean;
  pending:{callee:string;mutable:boolean;args:string[];result:string}[];
};
type Call={args:Term[];result:Term};
type Shape={type:Term;alias:string;contracts:Set<string>;fields:Map<string,Term>;calls:Map<string,Call>};
const qualified=(spec:string,key:string)=>"import("+JSON.stringify(spec)+")."+ident(key);
export class ContextViews{
  readonly managed=new Set<string>();
  private readonly shapes=new Map<string,Shape>();
  private readonly accessors=new Map<string,Term>();
  private readonly supplied=new Map<string,string>();
  private readonly locals=new Map<string,string>();
  constructor(readonly spec:ContextSpec){}
  shape(t:Term){
    const key=show(t),prior=this.shapes.get(key);
    if(prior){
      ensure(sameProjectedType(t,prior.type),"ambiguous contextual view "+key);
      return prior;
    }
    ensure(t.binding&&!t.borrow,"unverified contextual type "+key);
    const alias=t.binding.name+"View";
    const shape:Shape={type:t,alias,contracts:new Set(),fields:new Map(),calls:new Map()};
    this.shapes.set(key,shape);
    return shape;
  }
  accessor(key:string,t:Term){
    const p=this.accessors.get(key);
    ensure(!p||sameProjectedType(t,p),"incompatible context accessor "+key);
    this.accessors.set(key,t);
    this.shape(t);
  }
  member(on:Term,key:string,args:Term[],result:Term){
    const shape=this.shape(on),p=shape.calls.get(key);
    ensure(!p||p.args.length===args.length&&sameProjectedType(result,p.result)&&
      args.every((a,i)=>sameProjectedType(a,p.args[i])),"different method types "+key);
    shape.calls.set(key,{args,result});
  }
  runtime(b:RecordBinding,spec:string,local:string){
    const k=b.owner.id+"::"+b.name;
    const prev=this.supplied.get(k);
    ensure(!prev||prev===spec&&this.locals.get(k)===local,"inconsistent context provider "+local);
    if(prev)return;
    this.supplied.set(k,spec);
    this.locals.set(k,local);
    const {consumed,prelude}=this.spec;
    ensure(!consumed.has(local),"shadowed context import "+local);
    consumed.add(local);
    this.managed.add(local);
    prelude.add("import { "+ident(b.name)+(b.name===local?"":" as "+ident(local))+" } from "+JSON.stringify(spec)+";");
  }
  ref(t:Term,base=false):string{
    if(t.region){
      ensure(t.name==="$"+this.spec.context.region,"unrelated context region "+t.name);
      return "R";
    }
    if(t.parameter){
      ensure(/^Self(?:\["\w+"\])?$/.test(t.name),"unverified context parameter");
      return "S"+t.name.slice(4);
    }
    const shape=!base&&this.shapes.get(show(t));
    if(shape)return shape.alias+"<R, S>";
    let name:string;
    if(t.binding){
      const b=t.binding,key=b.owner.id+"::"+b.name;
      const spec=this.supplied.get(key)??this.spec.context.record?.(b);
      ensure(spec,"missing projected record "+key);
      name=qualified(spec,b.name);
    }else{
      ensure(!t.def&&!t.borrow&&/^(?:[ui](?:8|16|32|64|128|size)|bool|\(\))$/.test(t.name),
        "unsupported context member type "+t.name);
      name=t.name==="bool"?"boolean":t.name==="()"?"void":qualified(this.spec.resolve.compatPath??"@rc2ts/compat",t.name);
    }
    return name+(t.args.length?"<"+t.args.map(a=>this.ref(a)).join(", ")+">":"");
  }
  finish(defaults:Row){
    const {context,views}=this.spec;
    const region="$"+context.region;
    for(const s of this.shapes.values()){
      const previous=views.get(s.alias);
      const header="export type "+s.alias+"<R, S extends Types> = ";
      ensure(!previous||previous.startsWith(header+this.ref(s.type,true)+" & ")&&previous.endsWith(";"),
        "conflicting context view "+s.alias);
      const fields=[...s.fields].map(([key,t])=>"readonly "+ident(key)+": "+this.ref(t)+";");
      for(const [key,m] of s.calls){
        const params=m.args.map((a,i)=>"arg"+i+": "+this.ref(a));
        fields.push(ident(key)+"("+params.join(", ")+"): "+this.ref(m.result)+";");
      }
      const parts=[previous?previous.slice(header.length,-1):this.ref(s.type,true),...s.contracts];
      if(fields.length)parts.push("{ "+fields.join(" ")+" }");
      views.set(s.alias,header+parts.join(" & ")+";");
    }
    for(const [k,t] of this.accessors){
      const shape=this.shapes.get(show(t))!;
      defaults.push("    abstract "+ident(k)+"(this: Self): "+shape.alias+"<"+region+", Self>;");
    }
    // All direct callers of a default receive the same strengthened
    // arguments. An opaque input alone cannot satisfy these requirements.
    for(const [i,line] of defaults.entries()){
      if(!/^    (?:abstract )?\w+\(this:/.test(line))continue;
      for(const s of this.shapes.values()){
        if(s.type.args.length!==1||!s.type.args[0].region)continue;
        const key=": "+show(s.type);
        defaults[i]=defaults[i].replaceAll(key,()=>": "+s.alias+"<"+region+", Self>");
      }
    }
  }
}

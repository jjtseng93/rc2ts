import {contextMethod} from "./context-method";
import {ContextStatics} from "./context-statics";
import {BodyReader} from "./body-syntax";
import {freeFunction,providerMethod,structuralRecord} from "./body-providers";
import {basename} from "node:path";
import {ContextCatalog,original} from "./context-catalog";
import {ContextExpression,type ContextOperations,type Operand} from "./context-expression";
import {ContextViews,type ContextSpec} from "./context-views";
import {ensure} from "./body-inputs";
import {sameProjectedType} from "./body-obligations";
import {ident,show,term,type Term} from "./body-values";
import {memberName} from "./record-fields";
import {parseBodyType} from "./body-type";
import {sameBinding} from "./input-shapes";
import type {RecordBinding} from "./record-index";
import type {Pattern} from "./body-pattern";
import type {Row} from "./item-syntax";

const argumentsList=(args:Operand[])=>"("+args.map(a=>a.ts).join(", ")+")";
export class ContextDefaults implements ContextOperations{
  readonly scope;
  readonly catalog:ContextCatalog;
  readonly views:ContextViews;
  constructor(readonly spec:ContextSpec){
    this.scope=spec.record.scope;
    this.catalog=new ContextCatalog(this.scope,spec.name,spec.context.fields);
    this.views=new ContextViews(spec);
  }
  render(name:string,types:ReadonlyMap<string,string>,mutable:boolean,tokens:Row){
    const locals=this.catalog.locals(name,types,mutable);
    const input:Row=[],notes=new Map<number,Row>();
    for(const t of tokens){
      if(!t.startsWith("//")){input.push(t);continue;}
      const lines=notes.get(input.length)??[];
      lines.push(t.replace(/[\r\u2028\u2029]/g,"$&//"));
      notes.set(input.length,lines);
    }
    const list=new BodyReader(input).read();
    return new ContextExpression(this,locals,notes).render(list).ts;
  }
  assertion(){this.spec.imports.add("assert");return "assert";}
  reserved(name:string){return this.spec.records.has(name)||this.views.managed.has(name)||this.spec.uses.some(u=>u.local===name);}
  spell(t:Term){return show(t);}
  private source(local:string,b:RecordBinding){
    const {uses,record}=this.spec;
    const u=uses.filter(v=>!v.vis&&!v.glob&&v.local===local);
    ensure(u.length===1&&sameBinding(this.scope.find(u[0].path),b)&&sameBinding(this.scope.find([local]),b)&&
      b.owner.local&&b.owner!==this.scope&&record.verifyValueExport,"unverified context import "+local);
    record.verifyValueExport(u[0].path,b);
    const code=record.load(b.owner);
    ensure(code,"missing context provider "+local);
    return {code,spec:record.link(b.owner)};
  }
  private fn(local:string,b:RecordBinding,args:Operand[]){
    const {code,spec}=this.source(local,b),m=this.catalog.infer.function(b);
    freeFunction(code,m.fn,{args:m.args.map(show),result:show(m.result)});
    ensure(!m.fn.predicates.length&&m.fn.params.length<=1&&
      m.fn.params.every(p=>p.kind==="lifetime"&&!p.bounds.length&&!p.attrs.length)&&
      m.args.length===args.length&&m.args.every((t,i)=>sameProjectedType(t,args[i].type)),
      "invalid context function signature "+local);
    this.views.runtime(b,spec,local);
    for(const [i,arg] of args.entries()){
      const contract="Parameters<typeof import("+JSON.stringify(spec)+")."+ident(b.name)+(m.fn.params.length?"<R>":"")+">["+i+"]";
      this.views.shape(arg.type).contracts.add(contract);
    }
    return {ts:ident(local)+argumentsList(args),type:m.result};
  }
  path(p:Row):Operand{
    throw SyntaxError("unresolved context path "+p.join("::"));
  }
  call(path:Row,args:Operand[]):Operand{
    const [name,key]=path;
    if(path.length===1&&name==="Some"&&this.scope.prelude("Some")&&this.scope.prelude("Option")){
      ensure(args.length===1&&args[0].type.binding&&args[0].type.def?.kind==="struct",
        "ambiguous context option");
      return {ts:args[0].ts,type:term("Option",args[0].type)};
    }
    const b=this.scope.find([name]);
    ensure(b,"unresolved context target "+name);
    if(path.length===1&&b.kind==="fn")return this.fn(name,b,args);
    ensure(path.length===2&&b.kind==="struct","unsupported context path "+path.join("::"));
    if(!this.spec.record.load(b.owner)){
      const imported=this.spec.uses.find(u=>!u.vis&&!u.glob&&u.local===name);
      ensure(imported&&sameBinding(this.scope.find(imported.path),b),"unverified projection source "+name);
      ensure(!this.spec.taken(ident(key)),"conflicting projection import "+key);
      this.views.managed.add(name);
      return new ContextStatics(this).project(b,key,args);
    }
    const infer=this.catalog.infer,ty=infer.resolve(parseBodyType([name]),this.catalog.vars);
    const {code,spec}=this.source(name,b);
    const m=infer.method(ty,key,{static:true});
    ensure(m&&m.args.length===args.length&&m.args.every((a,i)=>sameProjectedType(a,args[i].type)),
      "invalid static method arguments "+key);
    const fn=original(m);
    ensure(!fn.receiver&&!fn.params.length&&!fn.predicates.length,"unverified static method "+key);
    this.catalog.obligations.checkContext({...m,fn},m.vars,this.catalog.self,this.catalog.parents);
    providerMethod(ty,code,key,args.length,"static","./"+basename(b.owner.file,".rs")+".derive");
    this.views.runtime(b,spec,name);
    return {ts:ident(name)+"."+memberName(key)+argumentsList(args),type:m.result};
  }
  method(on:Operand,key:string,args:Operand[],extra?:Map<string,import("./use").RecordMethodRef>):Operand{
    const cat=this.catalog,spec=this.spec;
    const expr=on.ts+"."+ident(key)+argumentsList(args);
    if(on.type===cat.self){
      const direct=cat.direct(key,args,!!on.mutable);
      if(direct){
        spec.pending.push({callee:key,mutable:!!on.mutable,args:args.map(a=>show(a.type)),
          result:direct.name==="()"?"void":show(direct)});
        return {ts:expr,type:direct};
      }
      const inherited=cat.inherited(key);
      if(inherited){
        ensure(!args.length,"incorrect parent call "+key);
        this.views.accessor(key,inherited);
        return {ts:expr,type:inherited};
      }
      const result=spec.context.contextCall(key,args.map(a=>show(a.type)),true);
      spec.dereferenced.add(key);
      const type=Array.from(cat.vars.values()).find(t=>t.parameter&&show(t)===result);
      ensure(type,"unverified context method type "+result);
      return {ts:on.ts+".deref()."+ident(key)+argumentsList(args),type};
    }
    const ty=on.type,b=ty.binding;
    ensure(b,"unknown receiver "+show(ty));
    const provider=spec.record.load(b.owner),derive="./"+basename(b.owner.file,".rs")+".derive";
    if(provider&&key==="clone"&&!args.length&&ty.def?.kind==="struct"&&b.owner.prelude("Clone")&&
      ty.def.attrs.some(a=>a[0]==="derive"&&a[1]==="("&&a.includes("Clone"))&&
      spec.record.verifyTypeExport?.(b.owner,b.name)){
      ensure(!cat.infer.method(ty,key),"shadowed clone on context input");
      providerMethod(ty,provider,key,args.length,"derived",derive);
      return {ts:expr,type:ty};
    }
    if(args.length===1&&ty.args.length===1&&ty.args[0].parameter&&!ty.args[0].region&&args[0].type.binding){
      const arg=args[0].type;
      const source=spec.uses.find(v=>!v.vis&&!v.glob&&sameBinding(this.scope.find(v.path),b));
      const argument=spec.uses.find(v=>!v.vis&&!v.glob&&sameBinding(this.scope.find(v.path),arg.binding!));
      const ref=source&&argument&&spec.resolve.recordMethod?.(source,key,argument,spec.uses);
      if(ref){
        const m=cat.infer.method(ty,key);
        ensure(m&&m.args.length===1&&sameProjectedType(m.args[0],arg)&&m.result.binding&&
          sameBinding(this.scope.find([ref.result]),m.result.binding),"inconsistent record method "+key);
        spec.records.declare(ident(key),ref);
        extra?.set(key,ref);
        return {ts:ident(key)+argumentsList([on,...args]),type:m.result};
      }
    }
    if(ty.args.some(t=>t.parameter&&!t.region)&&args.some(v=>v.type===cat.self)){
      const m=contextMethod(cat,b,key,this.scope,args,false,ty);
      this.views.member(ty,key,m.args,m.result);
      return {ts:expr,type:m.result};
    }
    const type=cat.method(ty,key,args);
    if(provider)providerMethod(ty,provider,key,args.length,"instance",derive);
    else this.views.member(ty,key,args.map(a=>a.type),type);
    return {ts:expr,type};
  }
  field(on:Operand,key:string):Operand{
    const field=this.catalog.deref.field(on.type,key);
    ensure(field,"unresolved context field "+key);
    const type=field.value.type;
    if(!on.type.args.some(t=>t.parameter&&!t.region)||type.def?.kind==="enum")this.views.shape(on.type).fields.set(key,type);
    return {ts:on.ts+"."+ident(key),type};
  }
  record(path:Row,fields:Map<string,Operand>):Operand{
    const ty=this.catalog.infer.resolve(parseBodyType(path),this.catalog.vars);
    const d=ty.def;
    ensure(path.length===1&&d?.kind==="struct"&&d.form==="struct"&&d.fields.length===fields.size&&ty.binding,
      "invalid contextual record "+path.join("::"));
    const {code}=this.source(path[0],ty.binding);
    this.views.managed.add(path[0]);
    structuralRecord(code,ident(ty.binding.name),new Map([...fields].map(([k,v])=>[ident(k),show(v.type)])));
    const entries:Row=[];
    for(const [k,v] of fields){
      const f=this.catalog.infer.field(ty,k);
      ensure(f&&sameProjectedType(f.type,v.type),"invalid record argument "+k);
      const id=ident(k);
      entries.push(v.ts===id?id:id+": "+v.ts);
    }
    return {ts:"{ "+entries.join(", ")+" }",type:ty};
  }
  variant(ty:Term,p:Pattern){
    ensure(ty.binding&&ty.def?.kind==="enum"&&p.kind==="ctor"&&!p.path.qualifier&&
      p.path.args.every(a=>!a.length)&&p.items.length===1&&p.items[0].kind==="rest",
      "unsupported variant pattern");
    const v=this.scope.variant(p.path.segments);
    ensure(v&&v.owner===ty.binding.owner&&v.name===ty.binding.name&&
      ty.def.cases.some(c=>c.name===v.variant&&c.form==="tuple"),"incorrect context pattern owner");
    const [id]=p.path.segments;
    ensure(p.path.segments.length===2&&sameBinding(this.scope.find([id]),ty.binding)&&
      this.spec.uses.some(u=>!u.vis&&!u.glob&&u.local===id&&sameBinding(this.scope.find(u.path),ty.binding!)),
      "unverified context pattern path");
    this.views.managed.add(id);
    this.spec.consumed.add(id);
    this.views.shape(ty).contracts.add("{ readonly tag: "+ty.def.cases.map(c=>JSON.stringify(c.name)).join(" | ")+" }");
    return v.variant;
  }
  finish(defaults:Row){this.views.finish(defaults);}
}

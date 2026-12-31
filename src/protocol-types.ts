// A context trait names its implementor's associated types throughout the
// signature. Keep Self explicit, including inside nested generic arguments.
// A one-argument family is applied by refining its type-level input field.
import type {FnItem,Generics,TraitItem,TypeItem} from "./body-declarations";
import {ensure} from "./body-inputs";
import type {BodyArgument,BodyBound,BodyPath,BodyType} from "./body-type";
import {ident,parameterId} from "./body-values";
import {sameBinding} from "./input-shapes";
import {metadataAttribute} from "./item-attributes";
import type {RecordScope} from "./record-index";
import {ProtocolInputs} from "./protocol-inputs";

export type Env={explicitReferences?:boolean;scope:RecordScope;self:string;vars:Map<string,string>;regions:Set<string>;projections:Map<string,string>};
export type Signature={name:string;params:string[];args:string[];labels:string[];result:string;receiver:string};
export function typeList(items:string[]){
  return items.length?"<"+items.join(", ")+">":"";
}
function safe(s:string){
  ensure(ident(s)===s,"unsupported protocol name "+s);
  return s;
}
function clean(m:FnItem|TypeItem){
  ensure(!m.vis&&!m.modifiers.length&&m.attrs.every(a=>metadataAttribute(a,"member")),"unsupported member "+m.name);
  safe(m.name);
}
const prim=new Map([["bool","boolean"],["usize","number"],["u32","number"]]);

export class ProtocolTypes{
  readonly slots=new Map<string,TypeItem>();
  readonly methods=new Map<string,FnItem>();
  readonly names=new Set<string>();
  readonly scope:RecordScope;
  readonly runtime=new Set<string>();
  constructor(readonly inputs:ProtocolInputs,readonly trait:TraitItem,readonly apply?:TraitItem){
    this.scope=inputs.scope;
    for(const m of trait.items){
      ensure(m.kind==="type"||m.kind==="fn","unsupported context member");
      ensure(!this.names.has(m.name),"duplicate context member "+m.name);
      this.names.add(m.name);
      clean(m);
      if(m.kind==="type"){
        ensure(!m.target&&m.params.length<=1,"unsupported associated type "+m.name);
        this.slots.set(m.name,m);
      }else this.methods.set(m.name,m);
    }
  }
  environment(self="Self",scope=this.scope):Env{
    return {scope,self,vars:new Map([["Self",self],[self,self]]),regions:new Set(),projections:new Map()};
  }
  private region(name:string,e:Env){
    ensure(e.regions.has(name),"unbound protocol lifetime "+name);
    return name==="static"?'"static"':"$"+name;
  }
  protected arg(a:BodyArgument,e:Env){
    if(a.kind==="type")return this.type(a.type,e);
    if(a.kind==="lifetime")return this.region(a.name,e);
    throw SyntaxError("unexpected protocol argument "+a.row.join(""));
  }
  protected native(name:string,e:Env){
    ensure(e.scope.prelude(name),"shadowed protocol input "+name);
  }
  private slot(root:string,name:string,args:BodyArgument[],e:Env):string{
    if(e.projections.has(root+"::"+name)){
      ensure(!args.length,"unexpected associated arguments");
      return e.projections.get(root+"::"+name)!;
    }
    const m=this.slots.get(name);
    ensure(root===e.self&&m&&args.length===m.params.length,"invalid projection "+root+"::"+name);
    if(!args.length)return root+"["+JSON.stringify(name)+"]";
    ensure(args[0].kind===m.params[0].kind,"associated argument kind mismatch");
    return name+typeList([root,this.arg(args[0],e)]);
  }
  protected path(p:BodyPath,e:Env,bound:boolean):string{
    const path=p.segments,id=path.join("::"),args=p.args.at(-1)!;
    ensure(path.length&&p.args.slice(0,-1).every(a=>!a.length),"unsupported generic qualifier "+id);
    if(p.qualifier){
      const q=p.qualifier,trait=q.trait,local=this.scope.find([this.trait.name]);
      ensure(!bound&&!p.call&&path.length===1&&trait&&!trait.qualifier&&!trait.call&&trait.args.every(a=>!a.length)&&
        local&&sameBinding(e.scope.find(trait.segments),local),"invalid protocol qualification");
      return this.slot(this.type(q.type,e),path[0],args,e);
    }
    if(p.call){
      ensure(bound&&["FnOnce","FnMut","Fn"].includes(id)&&!args.length,"invalid protocol callback "+id);
      this.native(id,e);
      return "("+p.call.params.map((t,i)=>"arg"+i+": "+this.type(t,e)).join(", ")+") => "+
        (p.call.result?this.type(p.call.result,e):"void");
    }
    const variable=e.vars.get(path[0]);
    if(variable){
      ensure(!bound,"parameter cannot be a bound");
      if(path.length===2)return this.slot(variable,path[1],args,e);
      ensure(path.length===1&&!args.length,"invalid parameter use "+id);
      return variable;
    }
    if(id===this.apply?.name){
      ensure(bound&&args.length===2&&args.every(a=>a.kind==="type"),"invalid iterator obligation");
      return id+typeList(args.map(a=>this.arg(a,e)));
    }
    if(!bound&&this.inputs.local.has(id)){
      ensure(!args.length&&id!==this.trait.name&&e.scope===this.scope,"invalid local protocol type "+id);
      return safe(id);
    }
    const scalar=prim.get(id);
    if(scalar){
      ensure(!bound&&!args.length&&e.scope.primitive(id),"invalid primitive "+id);
      return this.inputs.type(id,"",scalar);
    }
    if(id==="Option"){
      this.native(id,e);
      ensure(!bound&&args.length===1&&args[0].kind==="type","invalid option");
      // Unconstrained generic arguments may themselves use null.
      return this.inputs.type(id,"<T>","{ readonly some: true; readonly value: T } | { readonly some: false }")+
        typeList([this.arg(args[0],e)]);
    }
    if(id==="Iterator"||id==="IntoIterator"){
      this.native(id,e);
      const a=args[0];
      ensure(bound&&args.length===1&&a.kind==="binding"&&!a.args.length&&a.name==="Item","invalid iterator bound");
      if(id==="Iterator")this.runtime.add("Iterator");
      else this.inputs.type(id,"<T>","Iterable<T>");
      return id+typeList([this.type(a.type,e)]);
    }
    const v=this.inputs.view(path,e.scope);
    ensure(bound===(v.kind==="trait"),"expected "+(bound?"trait ":"data type ")+id);
    const printed=e.scope!==this.scope?this.inputs.route(v.identity)??path:path;
    if(e.scope!==this.scope){
      const local=this.scope.find(printed);
      ensure(local&&sameBinding(e.scope.find(path),local)||printed.join("::")===id&&this.scope.prelude(id)&&v.identity.startsWith("prelude::"),
        "different protocol scope "+id);
    }
    const actual:string[]=[],slots:string[]=[],seen=new Set<string>();
    for(const a of args){
      if(a.kind==="type"||a.kind==="lifetime"){
        ensure(!slots.length&&actual.length<v.arity&&(v.params[actual.length]?.kind??"type")===a.kind,"extra type argument "+id);
        actual.push(this.arg(a,e));
      }else{
        ensure((a.kind==="binding"||a.kind==="constraint")&&!a.args.length&&!seen.has(a.name)&&v.slots.includes(a.name),
          "unresolved associated constraint "+a.row.join(""));
        seen.add(a.name);
        slots.push(safe(a.name)+": "+(a.kind==="binding"?this.type(a.type,e):this.bounds(a.bounds,e)));
      }
    }
    while(actual.length<v.arity){
      const i=actual.length,param=v.params[i];
      ensure(v.owner&&param?.kind==="type"&&param.default,"missing argument for "+id);
      const local=this.environment(e.self,v.owner);
      for(let j=0;j<i;j++)local.vars.set(v.params[j].name,actual[j]);
      actual.push(this.type(param.default,local));
    }
    if(slots.length)actual.push("{ "+slots.join("; ")+" }");
    return this.inputs.project(printed,v,!!slots.length)+typeList(actual);
  }
  bounds(bs:BodyBound[],e:Env):string{
    return bs.map(b=>{
      ensure(b.kind==="trait"&&!b.binders.length&&!b.optional&&!b.negative&&!b.constant&&!b.async,
        "unsupported protocol bound "+b.row.join(""));
      const name=this.path(b.path,e,true);
      return b.path.call&&bs.length>1?"("+name+")":name;
    }).join(" & ");
  }
  type(t:BodyType,e:Env):string{
    if(t.kind==="path")return this.path(t.path,e,false);
    if(t.kind==="reference"){
      const target=this.type(t.target,e);
      ensure(!t.mutable||!t.lifetime,"unsupported mutable region");
      if(e.explicitReferences)return "&"+(t.mutable?"mut ":"")+(t.lifetime?this.region(t.lifetime,e):"")+target;
      if(t.mutable)return this.inputs.type("mut","<T>","T")+typeList([target]);
      if(t.lifetime)return this.inputs.type("Ref","<R, T>","T & { readonly [$lifetime]?: R }")+
        typeList([this.region(t.lifetime,e),target]);
      return target;
    }
    if(t.kind==="slice")return "readonly "+this.type(t.element,e)+"[]";
    if(t.kind==="tuple")return t.items.length?"["+t.items.map(a=>this.type(a,e)).join(", ")+"]":"void";
    if(t.kind==="impl"&&t.bounds.length)return this.bounds(t.bounds,e);
    throw SyntaxError("unsupported protocol type "+t.row.join(""));
  }
  generics(d:Generics,e:Env){
    const sets=new Map<string,BodyBound[]>();
    for(const p of d.params){
      const key=parameterId(p);
      ensure(!p.attrs.length&&p.kind!=="const"&&(p.kind==="lifetime"||!p.default)&&!sets.has(key)&&
        !e.vars.has(key)&&!this.inputs.local.has(key),"unsupported protocol parameter "+key);
      if(p.kind==="lifetime"){
        ensure(!p.bounds.length,"unsupported lifetime constraints");
        e.regions.add(p.name);
      }else e.vars.set(safe(p.name),key);
      sets.set(key,p.bounds.slice());
    }
    for(const pred of d.predicates){
      ensure(pred.kind==="type"&&!pred.binders.length&&pred.type.row.length===1,"unsupported predicate");
      const key=pred.type.row[0],list=sets.get(key);
      ensure(list,"unknown where parameter "+key);
      list.push(...pred.bounds);
    }
    for(const [k,list] of sets)for(const b of list){
      if(b.kind==="trait"&&b.path.segments.join("::")===this.apply?.name){
        const actual=b.path.args[0].map(a=>this.arg(a,e));
        for(const m of this.apply.items)if(m.kind==="type"){
          const name=k+"::"+m.name;
          ensure(!e.projections.has(name),"ambiguous iterator output");
          e.projections.set(name,"OutputOf"+typeList([k,...actual]));
        }
      }
    }
    return [...sets].map(([key,list])=>key+(list.length?" extends "+this.bounds(list,e):""));
  }
  method(m:FnItem,self="Self",scope=this.scope,explicitReferences=false):Signature{
    clean(m);
    ensure(m.receiver&&!m.receiver.type&&!m.receiver.lifetime&&!m.receiver.mutable&&!m.variadic&&
      m.receiver.kind!=="mut","unverified context receiver "+m.name);
    const e=this.environment(self,scope),params=this.generics(m,e);
    e.explicitReferences=explicitReferences;
    const labels:string[]=[],args:string[]=[];
    for(const a of m.args){
      const p=a.pattern;
      ensure(!a.attrs.length&&p.kind==="binding"&&!p.mutable&&!p.byRef&&!p.pinned&&!p.sub&&!labels.includes(ident(p.name)),
        "invalid protocol parameter");
      labels.push(ident(p.name));
      args.push(this.type(a.type,e));
    }
    return {name:m.name,params,labels,args,receiver:m.receiver.kind,result:m.result?this.type(m.result,e):"void"};
  }
  associated(m:TypeItem){
    const e=this.environment(),name=safe(m.name),p=m.params[0];
    if(m.predicates.length){
      const pred=m.predicates[0];
      ensure(m.predicates.length===1&&p?.kind==="lifetime"&&pred.kind==="type"&&!pred.binders.length&&
        pred.type.row.join("")==="Self"&&pred.bounds.length===1&&pred.bounds[0].kind==="lifetime"&&
        pred.bounds[0].name===p.name,"invalid type family predicate");
    }
    const params=this.generics({params:m.params,predicates:[]},e);
    const value=this.bounds(m.bounds,e)||"unknown";
    if(!p)return {field:"readonly "+name+": "+value+";"};
    ensure(!m.bounds.some(b=>b.row.includes(p.name)),"dependent family bound");
    const family="{ readonly Arg: unknown; readonly Type: "+value+" }";
    return {field:"readonly "+name+": "+family+";",
      alias:"export type "+name+"<Self extends "+this.trait.name+"<Self>, "+params[0]+"> = (Self["+JSON.stringify(name)+
        "] & { readonly Arg: "+parameterId(p)+" })[\"Type\"];"};
  }
}

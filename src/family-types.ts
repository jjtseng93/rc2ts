// A family of traits can use different associated slots of the same
// external context. Keep that context and each method's Self distinct.
import {bodyDeclaration,type FnItem,type TraitItem,type TypeItem} from "./body-declarations";
import {ensure} from "./body-inputs";
import {sameRow} from "./body-obligations";
import type {BodyBound,BodyPath} from "./body-type";
import {ident} from "./body-values";
import {sameBinding} from "./input-shapes";
import {metadataAttribute} from "./item-attributes";
import {ProtocolEvidence} from "./protocol-evidence";
import {ProtocolInputs} from "./protocol-inputs";
import {ProtocolTypes,type Env,typeList,type Signature} from "./protocol-types";
import {decl} from "./receiver-types";
import type {RecordBinding,RecordIndex} from "./record-index";
import type {Use} from "./use";

export function simple(b:BodyBound){
  ensure(b.kind==="trait"&&!b.binders.length&&!b.optional&&!b.negative&&!b.constant&&!b.async&&
    !b.path.call&&!b.path.qualifier&&b.path.segments.length===1,"unsupported family requirement "+b.row.join(""));
  return b.path;
}
export function traitSource(b:RecordBinding){
  const item=bodyDeclaration(decl(b),{signaturesOnly:true});
  ensure(b.owner.local&&item.kind==="trait"&&!item.alias&&!item.modifiers.length,"unresolved family trait "+b.name);
  return item;
}
export function safe(n:string){
  ensure(ident(n)===n&&!n.startsWith("$"),"unsafe family name "+n);
  return n;
}
function slot(name:string,key:string){return name+"["+JSON.stringify(key)+"]";}
export function associated(t:TraitItem){
  return t.items.filter((m):m is TypeItem=>m.kind==="type");
}

export class FamilyInputs extends ProtocolInputs{
  readonly definitions=new Map<string,string>();
  readonly imports=new Set<string>();
  readonly extras=new Map<string,string>();
  readonly base:string;
  readonly param:string;
  constructor(ctx:RecordIndex,uses:Use[],private readonly first:RecordBinding,
    readonly context:RecordBinding,readonly variable:string){
    super(ctx,uses,true);
    const name=safe(context.name);
    const code=ctx.load(context.owner);
    ensure(code?.includes("export type "+name+"<Self extends "+name+"<Self>> = "),"unavailable context "+name);
    this.base="import type { "+name+" as $Base } from "+JSON.stringify(ctx.relative(context.owner))+";";
    this.param=variable+" extends "+name+"<"+variable+">";
    this.type(name,"<"+this.param+">","$Base<"+variable+"> & $Methods<"+variable+">");
  }
  override declaration(group:string,name:string,body:string){
    const replacement=this.definitions.get(group?group+"."+name:name);
    return replacement??body;
  }
  override write(lines:string[]){
    const prefix=[this.base,...this.imports];
    const end=["type $Methods<"+this.param+"> = {",...[...this.extras.values()].map(s=>"    "+s),"};"];
    return this.ctx.contractType(this.first,[...prefix,...lines,...end,""].join("\n"));
  }
}

export type Family={
  trait:TraitItem;params:string[];args:string[];env:Env;self:string;slot?:string;
  bindings:Map<string,string>;methods:Map<string,Signature>;parents:string[];
};
export class FamilyTypes extends ProtocolTypes{
  readonly units=new Map<string,Family>();
  readonly external=new Map<string,{binding:RecordBinding;args:string[];name:string}>();
  readonly options=new Map<string,string>();
  readonly imports=new Set<string>();
  readonly variable:string;
  constructor(readonly input:FamilyInputs,readonly locals:Map<string,TraitItem>,apply?:TraitItem){
    super(input,traitSource(input.context),apply);
    this.variable=input.variable;
  }
  private localTrait(p:BodyPath,t:TraitItem,e:Env){
    const local=this.scope.find([t.name]);
    ensure(local&&sameBinding(e.scope.find(p.segments),local),"wrong local trait "+t.name);
    const a=p.args[0],items=associated(t);
    const params=t.params.map((q,i)=>{
      const v=a[i];
      ensure(q.kind==="type"&&v?.kind==="type","missing trait argument "+t.name);
      return this.type(v.type,e);
    });
    const extra=a.slice(t.params.length);
    ensure(extra.length<=items.length,"unexpected associated argument "+t.name);
    for(const [i,b] of extra.entries()){
      ensure(b.kind==="binding"&&!b.args.length&&items[i].name===b.name,"bad associated type "+t.name);
      const type=this.type(b.type,e);
      if(items[i].bounds.length===1&&sameRow(items[i].bounds[0].row,["Copy"])&&this.external.has(type)){
        new ProtocolEvidence(this,this.variable,this.input.context).associated(b.type,items[i].bounds,this.scope);
        params.push(type+" & Copy");
      }else params.push(type);
    }
    ensure(!items.length||extra.length,"missing associated binding "+t.name);
    return t.name+typeList(params);
  }
  protected override path(p:BodyPath,e:Env,bound:boolean):string{
    const id=p.segments.join("::"),args=p.args.at(-1)!;
    if(p.qualifier||p.call||p.args.slice(0,-1).some(a=>a.length))return super.path(p,e,bound);
    if(id==="std::fmt::Debug"){
      const b=e.scope.find(["Debug"]);
      ensure(b?.external==="core::fmt::Debug"&&e.scope.find(p.segments)?.external===b.external,
        "unresolved formatting trait");
      return this.path({...p,segments:["Debug"],args:[args]},e,bound);
    }
    if(this.locals.has(id)){
      ensure(bound,"trait in value type "+id);
      return this.localTrait(p,this.locals.get(id)!,e);
    }
    if(id==="Vec"||id==="From"||id==="Into"){
      this.native(id,e);
      ensure(bound===(id!=="Vec")&&args.length===1&&args[0].kind==="type","invalid collection or conversion bound");
      const a=this.type(args[0].type,e);
      this.input.type(id,"<T>",id==="Vec"?"T[]":'$Bound<"prelude::'+id+'", [T]>');
      return id+typeList([a]);
    }
    if(id==="IntoIterator"&&args.length===1&&args[0].kind==="constraint"){
      const a=args[0];
      this.native(id,e);
      ensure(bound&&a.name==="Item"&&!a.args.length&&a.bounds.length===1,"unsupported iterator item bound");
      const c=simple(a.bounds[0]);
      ensure(c.segments[0]==="Into","unsupported iterator conversion");
      const v=this.path(c,e,true);
      const type=this.input.type("IntoIterator","<T>","Iterable<T>")+"<"+v+">";
      this.input.definitions.set("Into","export type Into<T> = $Bound<\"prelude::Into\", [T]> & { into(): T };");
      return type;
    }
    if(id==="str"||id==="u64"||id==="u128"){
      ensure(!bound&&!args.length&&e.scope.primitive(id),"invalid family primitive");
      return this.input.type(id,"",id==="str"?"string":"bigint");
    }
    if(id==="Option"){
      this.native(id,e);
      ensure(!bound&&args.length===1&&args[0].kind==="type","invalid option");
      const v=this.arg(args[0],e),type="Option<"+v+">";
      this.imports.add("type Option");
      this.options.set(type,v);
      return type;
    }
    if(bound&&id===this.apply?.name){
      const source=this.input.context.owner.find([id]);
      ensure(source&&sameBinding(this.input.binding(p.segments),source),"incorrect iterator requirement");
      this.imports.add("type "+id+"@context");
      this.imports.add("type OutputOf@context");
    }
    if(!bound&&p.segments.length===1&&e.vars.has(id))return super.path(p,e,false);
    if(!bound&&e.scope!==this.scope&&!e.vars.has(p.segments[0])){
      const b=e.scope.find(p.segments);
      if(b&&b.owner.local){
        const route=this.input.route(b.owner.id+"::"+b.name)??[b.name];
        const names=[route,...this.input.uses.filter(u=>!u.glob).map(u=>[u.local,b.name])];
        const choice=names.find(r=>sameBinding(this.scope.find(r),b));
        if(choice)return this.path({...p,segments:choice,args:choice.map((_,i)=>i===choice.length-1?args:[])},
          {...e,scope:this.scope},false);
      }
    }
    const result=super.path(p,e,bound);
    if(!bound&&!e.vars.has(p.segments[0])){
      const b=e.scope.find(p.segments);
      if(b?.owner.local)this.external.set(result,{binding:b,args:args.map(a=>this.arg(a,e)),name:result.split("<")[0]});
    }
    return result;
  }
  private selected(trait:TraitItem,b:BodyPath):string|undefined{
    ensure(sameBinding(this.input.binding(b.segments),this.input.context),"unknown context parameter");
    if(!b.args[0].length)return;
    const a=b.args[0][0];
    ensure(b.args[0].length===1&&a.kind==="binding"&&!a.args.length&&sameRow(a.type.row,["Self"]),
      "invalid self projection");
    const m=this.slots.get(a.name),local=this.scope.find([trait.name]);
    ensure(m&&!m.params.length&&local&&m.bounds.some(q=>q.kind==="trait"&&
      sameBinding(this.input.context.owner.find(q.path.segments),local)&&q.path.args.at(-1)?.length===1&&
      sameRow(q.path.args.at(-1)![0].row,["Self"])),"unproven family member "+a.name);
    return a.name;
  }
  declare(t:TraitItem):Family{
    const name=safe(t.name),root=this.variable,e=this.environment(root);
    ensure(t.vis==="pub"&&!t.alias&&!t.modifiers.length&&!t.predicates.length&&
      t.attrs.every(a=>metadataAttribute(a)||sameRow(a,["rust_analyzer","::","prefer_underscore_import"])),
      "invalid family trait "+name);
    e.regions.add("static");
    const params:string[]=[],args:string[]=[],bindings=new Map<string,string>();
    let selected:string|undefined;
    if(t.params.length){
      const first=t.params[0];
      ensure(first.kind==="type"&&!first.attrs.length&&!first.default&&first.bounds.length===1,
        "missing family context");
      e.vars.set(first.name,root);
      selected=this.selected(t,simple(first.bounds[0]));
      params.push(this.input.param);
      args.push(root);
      for(const p of t.params.slice(1)){
        ensure(p.kind==="type"&&!p.attrs.length&&!p.bounds.length&&!e.vars.has(p.name),"invalid family parameter");
        const label=safe(p.name);
        params.push(label+(p.default?" = "+this.type(p.default,e):""));
        args.push(label);
        e.vars.set(label,label);
      }
    }else e.vars.delete(root);
    const self=selected?slot(root,selected):"Self";
    e.vars.set("Self",self);
    for(const m of associated(t)){
      ensure(!m.params.length&&!m.target&&!m.modifiers.length&&!m.attrs.length&&!m.predicates.length&&!m.vis,
        "invalid associated type "+m.name);
      const b=safe(m.name);
      ensure(!bindings.has(m.name)&&!args.includes(b),"duplicate associated type "+b);
      e.projections.set(self+"::"+m.name,b);
      bindings.set(m.name,b);
      params.push(b+(m.bounds.length?" extends "+this.bounds(m.bounds,e):""));
      args.push(b);
    }
    const parents=t.bounds.map(b=>this.bounds([b],e));
    const methods=new Map<string,Signature>();
    for(const m of t.items){
      if(m.kind!=="fn")continue;
      ensure(!methods.has(m.name),"duplicate family method "+m.name);
      methods.set(m.name,this.familyMethod(m,e));
    }
    const family={trait:t,env:e,params,args,self,slot:selected,bindings,methods,parents};
    this.units.set(name,family);
    return family;
  }
  familyMethod(m:FnItem,base:Env):Signature{
    const e={...base,vars:new Map(base.vars),regions:new Set(base.regions),projections:new Map(base.projections)};
    const params=this.generics(m,e);
    ensure(!m.modifiers.length&&!m.variadic&&!m.receiver?.type&&!m.receiver?.mutable&&m.receiver?.kind!=="mut"&&
      m.attrs.every(a=>metadataAttribute(a)),"invalid family method "+m.name);
    if(m.receiver?.lifetime)ensure(e.regions.has(m.receiver.lifetime),"unverified receiver region");
    const labels:string[]=[],args:string[]=[];
    for(const a of m.args){
      const p=a.pattern;
      ensure(!a.attrs.length&&p.kind==="binding"&&!p.mutable&&!p.byRef&&!p.pinned&&!p.sub&&!labels.includes(ident(p.name)),
        "invalid family parameter");
      labels.push(ident(p.name));
      args.push(this.type(a.type,e));
    }
    ensure(!["__proto__","constructor","prototype"].includes(m.name),"invalid family method name");
    return {name:m.name,params,args,labels,receiver:m.receiver?.kind??"",
      result:m.result?this.type(m.result,e):"void"};
  }
}

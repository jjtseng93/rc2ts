// Project just the declarations a generic body uses from a separate
// trait definition. A method still belongs to the runtime receiver. Type
// members only appear in indexed accesses such as I["Ty"] in type position.
import type {StandardBindings} from "./body-standard-bindings";
import type {RecordBinding} from "./record-index";
import type {FnItem,TraitItem} from "./body-declarations";
import {ParentMembers,equalArguments,type Qualified} from "./body-parameter-parents";
import {sameProjectedType} from "./body-obligations";
import {sameBinding} from "./input-shapes";
import {localName} from "./body-trait-input";
import {derefTrait} from "./body-deref";
import {ensure} from "./body-inputs";
import {metadataAttribute} from "./item-attributes";
import {ident,parameterId,term,variables,substitute,type Signature,type Term,type Variables} from "./body-values";

type Input=ReturnType<StandardBindings["parameterInput"]>;
export class ParameterInput{
  readonly evidence={};
  private readonly view:Input;
  readonly head:string;
  private readonly members:ParentMembers;
  constructor(private readonly space:StandardBindings,readonly trait:RecordBinding,
      readonly def:TraitItem,readonly args:Term[],path:string[],on:Term,readonly targets:ReadonlyMap<string,Term>){
    ensure(trait.owner!==space.ctx.scope&&!def.alias&&!def.modifiers.length&&
      def.params.every(p=>p.kind!=="const"&&!p.attrs.length),"unverified input trait "+trait.name);
    this.members=new ParentMembers(space,{trait,def},args);
    this.view=space.parameterInput(trait,path,args,on);
    this.head=this.view.head;
    if(targets.size){
      const fields:string[]=[];
      for(const [name,value] of targets){
        const bound=this.associated(on,name);
        ensure(sameProjectedType(bound,value),"inconsistent associated binding "+name);
        fields.push("readonly "+ident(name)+": "+space.spelling(value));
      }
      this.head+=" & { "+fields.join("; ")+" }";
    }
  }
  associated(on:Term,name:string,qualified?:Qualified):Term{
    const found=this.members.find(name,qualified);
    const hits=found?.def.items.filter(i=>"name" in i&&i.name===name),slot=hits?.[0];
    ensure(found&&hits?.length===1&&slot?.kind==="type"&&!slot.params.length&&!slot.predicates.length&&!slot.vis&&
      !slot.modifiers.length&&slot.attrs.every(a=>metadataAttribute(a)),"unknown or generic type member "+name);
    const {target}=on.name==="this"?found.formal:found.actual(on);
    if(qualified?.path&&!sameBinding(qualified.trait,this.trait)&&this.space.sources.has(qualified.path[0])){
      this.space.parameterInput(qualified.trait,qualified.path,qualified.args).associated(ident(name));
    }
    if(target)return target;
    const field=ident(name);
    this.view.associated(field);
    const selected=this.targets.get(name);
    if(on.name!=="this"&&on.name!=="$Owner"&&selected)return selected;
    return {...term(on.name+"["+JSON.stringify(field)+"]"),parameter:true,projection:{owner:on.name,field,source:on,input:this.evidence}};
  }
  // An associated input can itself carry the required bound. Resolve it
  // where the slot was declared and check the caller's instantiation
  // before publishing the corresponding constraint on the outer argument.
  proveProjection(t:Term,required:ParameterInput,args:Term[],concrete:Variables){
    const p=t.projection,on=p?.source;
    ensure(p&&on?.traitKey&&on.parameter&&!on.borrow&&p.owner===on.name&&!t.borrow,
      "invalid projected input "+t.name);
    const source=this.members.find(p.field);
    const slot=source?.def.items.find(a=>a.kind==="type"&&a.name===p.field);
    ensure(source&&slot?.kind==="type"&&!slot.params.length&&!slot.predicates.length,
      "unverified projected member "+p.field);
    const scope=source.trait.owner;
    const hits=slot.bounds.flatMap(b=>{
      if(b.kind!=="trait"||b.negative||b.optional||b.async||b.constant||b.binders.length)return [];
      const path=b.path;
      if(path.call||path.qualifier||path.args.slice(0,-1).some(a=>a.length))return [];
      return sameBinding(scope.find(path.segments),required.trait)?[path.args.at(-1)!]:[];
    });
    ensure(hits.length===1,"missing or ambiguous projection bound "+required.trait.name);
    const params=hits[0].slice(0,args.length),bindings=hits[0].slice(args.length);
    ensure(params.length===args.length&&params.every((a,i)=>a.kind===required.def.params[i].kind),
      "invalid projection arguments "+required.trait.name);
    const instantiate=(self:Term,values:Term[])=>{
      const vars:Variables=new Map([["Self",self]]);
      source.def.params.forEach((v,i)=>vars.set(parameterId(v),values[i]));
      const targets=new Map<string,Term>();
      for(const a of bindings){
        ensure(a.kind==="binding"&&!a.args.length&&!targets.has(a.name)&&required.members.find(a.name)?.def.items
          .some(item=>item.kind==="type"&&item.name===a.name&&!item.params.length),"invalid projected binding");
        targets.set(a.name,this.space.resolve(a.type,vars,scope));
      }
      return {args:params.map(a=>this.space.argument(a,vars,scope)),targets};
    };
    const actual=instantiate(on,source.actual(on).args);
    ensure(equalArguments(actual.args,args),"different projected trait argument "+required.trait.name);
    for(const [name,value] of required.targets){
      const target=actual.targets.get(name);
      ensure(target&&sameProjectedType(target,substitute(value,concrete)),"different projection binding "+name);
    }
    const owner={...term("$Owner"),parameter:true,traitKey:on.traitKey};
    const formal=instantiate(owner,source.formal.args);
    this.view.requires(p.field,required.trait,formal.args,formal.targets);
  }
  projected(t:Term,name:string):Signature|undefined{
    const p=t.projection,on=p?.source;
    if(!on?.traitKey||!p)return;
    const using=this.space.ctx.scope.methodTraits?.(name);
    if(!using?.length)return;
    const slot=this.members.find(p.field);
    const item=slot?.def.items.find(i=>i.kind==="type"&&i.name===p.field);
    if(!slot||item?.kind!=="type"||!item.bounds.length)return;
    // Within a type member's bounds Self is the enclosing implementor.
    // Following the first edge it becomes the projected receiver instead.
    const root={trait:slot.trait,def:{...slot.def,bounds:item.bounds,items:[]}};
    const args=slot.actual(on).args,formal=slot.formal.args;
    const line=new ParentMembers(this.space,root,args),entry=line.find(name,undefined,using);
    if(!entry)return;
    const method=entry.def.items.find(i=>i.kind==="fn"&&i.name===name);
    ensure(method?.kind==="fn"&&entry.trait.owner!==this.space.ctx.scope,"unverified associated method "+name);
    const receiver={...t,borrow:undefined};
    const owner={...term("$Owner"),parameter:true,traitKey:on.traitKey};
    const generic={...term("this"),parameter:true};
    const {args:actual}=entry.apply(receiver,args,on),params=entry.apply(generic,formal,owner).args;
    const defining=new ParentMembers(this.space,entry,actual);
    const targets=new Map<string,Term>(),bindings=new Map<string,Term>();
    for(const ty of [method.result,...method.args.map(a=>a.type)]){
      const row=ty?.row??[];
      for(let i=0;i<row.length-2;i++){
        if(row[i]!=="Self"||row[i+1]!=="::")continue;
        const key=row[i+2],member=line.find(key),slot=defining.find(key);
        ensure(member&&slot&&sameBinding(member.trait,slot.trait),"unverified method type member "+key);
        const value=member.apply(receiver,args,on).target;
        const bound=member.apply(generic,formal,owner).target;
        ensure(value&&bound,"missing associated result "+key);
        targets.set(key,value);
        bindings.set(key,bound);
      }
    }
    const route=[localName(this.space,entry.trait)];
    const nested=new ParameterInput(this.space,entry.trait,entry.def,actual,route,receiver,targets);
    const result=nested.method(t,name);
    ensure(result,"unavailable projected method "+name);
    this.view.requires(p.field,entry.trait,params,bindings);
    return result;
  }
  private autoderef(t:Term,name:string):Signature|undefined{
    // Rust follows a Deref edge for method lookup. A similarly named
    // inherent accessor, even one returning the same type, is not a proof.
    if(!t.traitKey||name==="deref"||!this.space.ctx.scope.methodTraits?.(name).length)return;
    const match=derefTrait(false);
    let slot:string|undefined;
    for(const b of this.def.bounds){
      if(b.kind!=="trait"||b.optional||b.negative||b.constant||b.async||b.binders.length)continue;
      const p=b.path;
      if(p.call||p.qualifier||p.args.slice(0,-1).some(a=>a.length))continue;
      const trait=this.trait.owner.find(p.segments);
      if(!trait||!match(trait))continue;
      const args=p.args.at(-1)!,a=args[0];
      if(args.length!==1||a.kind!=="binding"||a.name!=="Target"||a.args.length)return;
      const row=a.type.row;
      if(row.length!==3||row[0]!=="Self"||row[1]!=="::")return;
      ensure(!slot,"ambiguous generic Deref");
      slot=row[2];
    }
    if(!slot)return;
    const target=this.associated({...t,borrow:undefined},slot);
    if(!target.projection||target.borrow)return;
    const sig=this.projected({...target,borrow:"shared"},name);
    if(!sig)return;
    ensure(sig.fn.receiver?.kind==="shared"&&!this.members.find("deref"),"conflicting generic Deref");
    this.view.deref(ident(slot));
    return {...sig,path:".deref()"};
  }
  method(t:Term,name:string):Signature|undefined{
    const found=this.members.find(name);
    if(!found)return this.autoderef(t,name);
    const hits=found.def.items.filter(i=>"name" in i&&i.name===name),fn=hits[0];
    ensure(hits.length===1&&fn.kind==="fn","unknown or ambiguous method "+name);
    ensure(fn.receiver&&!fn.receiver.type&&!fn.vis&&!fn.modifiers.length&&!fn.variadic&&!fn.predicates.length&&
      fn.params.every(p=>p.kind!=="const"&&!p.attrs.length&&!p.bounds.length&&(p.kind==="lifetime"||!p.default))&&
      fn.attrs.every(a=>metadataAttribute(a))&&fn.args.every(a=>a.attrs.every(b=>metadataAttribute(b,"member"))),
      "unsupported bound method "+name);
    ensure(!t.borrow||fn.receiver.kind!=="owned","E0507 cannot consume a borrowed parameter");
    ensure(t.borrow!=="shared"||fn.receiver.kind!=="mut","E0596 expected mutable receiver");
    const signature=(on:Term,params:Term[])=>{
      const env:Variables=new Map([["Self",on]]);
      found.def.params.forEach((p,i)=>env.set(parameterId(p),params[i]));
      const vars=variables(fn,env);
      const read=(ty:FnItem["result"])=>{
        const row=ty?.row??[];
        for(let i=0;i+2<row.length;i++)if(row[i]==="Self"&&row[i+1]==="::")
          vars.set("Self::"+row[i+2],this.associated(on,row[i+2]));
        return this.space.resolve(ty,vars,found.trait.owner);
      };
      return {fn,vars,args:fn.args.map(a=>read(a.type)),result:read(fn.result)};
    };
    const formal=signature({...term("this"),parameter:true},found.formal.args);
    this.view.method(formal);
    const receiver={...t,borrow:undefined};
    return signature(receiver,found.actual(receiver).args);
  }
}

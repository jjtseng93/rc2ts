// Project just the declarations a generic body uses from a separate
// trait definition. A method still belongs to the runtime receiver. Type
// members only appear in indexed accesses such as I["Ty"] in type position.
import type {StandardBindings} from "./body-standard-bindings";
import type {RecordBinding} from "./record-index";
import type {FnItem,TraitItem} from "./body-declarations";
import {ParentMembers,type Qualified} from "./body-parameter-parents";
import {sameProjectedType} from "./body-obligations";
import {sameBinding} from "./input-shapes";
import {ensure} from "./body-inputs";
import {metadataAttribute} from "./item-attributes";
import {ident,parameterId,term,variables,type Signature,type Term,type Variables} from "./body-values";

type Input=ReturnType<StandardBindings["parameterInput"]>;
export class ParameterInput{
  private readonly view:Input;
  readonly head:string;
  private readonly members:ParentMembers;
  constructor(private readonly space:StandardBindings,readonly trait:RecordBinding,
      readonly def:TraitItem,readonly args:Term[],path:string[],on:Term,readonly targets:ReadonlyMap<string,Term>){
    ensure(trait.owner!==space.ctx.scope&&!def.alias&&!def.modifiers.length&&
      def.params.every(p=>p.kind!=="const"&&!p.attrs.length),"unverified input trait "+trait.name);
    this.members=new ParentMembers(space,{trait,def},args);
    this.view=space.parameterInput(trait,path,args);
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
    if(on.name!=="this"&&selected)return selected;
    return {...term(on.name+"["+JSON.stringify(field)+"]"),parameter:true,projection:{owner:on.name,field}};
  }
  method(t:Term,name:string):Signature|undefined{
    const found=this.members.find(name);
    if(!found)return;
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

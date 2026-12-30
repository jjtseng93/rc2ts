// Project just the declarations a generic body uses from a separate
// trait definition. A method still belongs to the runtime receiver. Type
// members only appear in indexed accesses such as I["Ty"] in type position.
import type {StandardBindings} from "./body-standard-bindings";
import type {RecordBinding} from "./record-index";
import type {FnItem,TraitItem,TypeItem} from "./body-declarations";
import {ensure} from "./body-inputs";
import {metadataAttribute} from "./item-attributes";
import {ident,parameterId,term,variables,type Signature,type Term,type Variables} from "./body-values";

type Input=ReturnType<StandardBindings["parameterInput"]>;
export class ParameterInput{
  private readonly view:Input;
  readonly head:string;
  private readonly methods=new Map<string,FnItem>();
  private readonly slots=new Map<string,TypeItem>();
  constructor(private readonly space:StandardBindings,readonly trait:RecordBinding,
      readonly def:TraitItem,readonly args:Term[],path:string[]){
    ensure(trait.owner!==space.ctx.scope&&!def.alias&&!def.modifiers.length&&
      def.params.every(p=>p.kind!=="const"&&!p.attrs.length),"unverified input trait "+trait.name);
    for(const item of def.items){
      if(item.kind==="type"){
        ensure(!this.slots.has(item.name),"duplicate associated type "+item.name);
        this.slots.set(item.name,item);
      }else if(item.kind==="fn"){
        ensure(!this.methods.has(item.name),"duplicate method "+item.name);
        this.methods.set(item.name,item);
      }
    }
    this.view=space.parameterInput(trait,path,args);
    this.head=this.view.head;
  }
  associated(on:Term,name:string){
    const slot=this.slots.get(name);
    ensure(slot&&!slot.params.length&&!slot.predicates.length&&!slot.vis&&!slot.modifiers.length&&
      !this.methods.has(name)&&slot.attrs.every(a=>metadataAttribute(a)),"unknown or generic type member "+name);
    const field=ident(name);
    this.view.associated(field);
    return {...term(on.name+"["+JSON.stringify(field)+"]"),parameter:true,projection:{owner:on.name,field}};
  }
  method(t:Term,name:string):Signature|undefined{
    const fn=this.methods.get(name);
    if(!fn)return;
    ensure(fn.receiver&&!fn.receiver.type&&!fn.vis&&!fn.modifiers.length&&!fn.variadic&&!fn.predicates.length&&
      fn.params.every(p=>p.kind!=="const"&&!p.attrs.length&&!p.bounds.length&&(p.kind==="lifetime"||!p.default))&&
      fn.attrs.every(a=>metadataAttribute(a))&&fn.args.every(a=>a.attrs.every(b=>metadataAttribute(b,"member"))),
      "unsupported bound method "+name);
    ensure(!t.borrow||fn.receiver.kind!=="owned","E0507 cannot consume a borrowed parameter");
    ensure(t.borrow!=="shared"||fn.receiver.kind!=="mut","E0596 expected mutable receiver");
    const signature=(on:Term,params:Term[])=>{
      const env:Variables=new Map([["Self",on]]);
      this.def.params.forEach((p,i)=>env.set(parameterId(p),params[i]));
      const vars=variables(fn,env);
      const read=(ty:FnItem["result"])=>{
        const row=ty?.row??[];
        for(let i=0;i+2<row.length;i++)if(row[i]==="Self"&&row[i+1]==="::")
          vars.set("Self::"+row[i+2],this.associated(on,row[i+2]));
        return this.space.resolve(ty,vars,this.trait.owner);
      };
      return {fn,vars,args:fn.args.map(a=>read(a.type)),result:read(fn.result)};
    };
    const formal=signature({...term("this"),parameter:true},[...variables(this.def).values()]);
    this.view.method(formal);
    return signature({...t,borrow:undefined},this.args);
  }
}

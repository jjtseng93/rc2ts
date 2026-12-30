// Keep an out-of-line inherent impl in its defining Rust module. Each
// method has a typed TS 'this' parameter. No prototype is modified and a
// caller can include the methods when it constructs the receiver.
import {ensure} from "./body-inputs";
import {id,ident,parameterId,same,show,term,type Signature,type Term,type Variables} from "./body-values";
import type {BodyBindings} from "./body-bindings";
import type {ImplItem} from "./body-declarations";
import type {RecordScope} from "./record-index";
import type {Row} from "./item-syntax";

type Group={name:string;keys:Set<string>};
type Extension={params:Row;on:Term;name:string;methods:Signature[]};

// An anonymous lifetime in an impl head ranges over its own declaration
// slot. Keep it distinct from every other slot and from a method's binders.
// In a local class the slot already has its declaration name. Only an
// out-of-line method needs to introduce a new type parameter.
export function receiverParameters(d:ImplItem,on:Term,params:Row,vars:Variables):Row{
  const definition=on.def?.params,extension=!!on.binding;
  const why=extension?"specialized out-of-line receiver "+on.name:"specialized receiver "+show(on);
  ensure(definition&&definition.length===on.args.length,why);
  const names:Row=[];
  let index=0;
  for(const [i,slot] of definition.entries()){
    const a=on.args[i],local=parameterId(slot);
    const anonymous=slot.kind==="lifetime"&&a.region&&!a.parameter&&a.name==="$_";
    if(anonymous&&extension){
      let name="$impl"+i;
      while(vars.has(name)||d.row.includes(name.slice(1)))name+="_";
      on.args[i]={...term(name),region:true,parameter:true};
      names.push(name);
      continue;
    }
    const key=anonymous?undefined:params[index++];
    if(!anonymous)ensure(key&&!a.borrow&&slot.kind===d.params[index-1]?.kind&&same(a,vars.get(key)!),why);
    if(!extension&&local!==key){
      ensure(slot.kind==="lifetime"&&!d.items.some(m=>"params" in m&&m.params.some(p=>parameterId(p)===local)),why);
      on.args[i]={...term(local),region:true,parameter:true};
      if(key)vars.set(key,on.args[i]);
    }
    names.push(extension?key!:local);
  }
  ensure(index===params.length,why);
  return names;
}
function crate(scope:RecordScope){
  let parent=scope.parent?.();
  while(parent){scope=parent;parent=scope.parent?.();}
  return scope;
}
export class BodyExtensions{
  private readonly groups=new Map<string,Group>();
  readonly definitions=new Map<ImplItem,Extension>();
  collect(space:BodyBindings,d:ImplItem,on:Term,params:Row,vars:Variables){
    const {scope}=space.ctx,{binding,def}=on;
    ensure(binding?.owner.local&&binding.owner!==scope&&!on.borrow&&!d.trait&&
      crate(binding.owner)===crate(scope)&&(def?.kind==="struct"||def?.kind==="enum"),
      "invalid out-of-line impl for "+on.name);
    params=receiverParameters(d,on,params,vars);
    ensure(d.items.length,"empty out-of-line impl");
    vars.set("Self",on);
    const key=id(binding);
    let group=this.groups.get(key);
    if(!group){
      const name="impl"+ident(on.name);
      ensure(!space.used.has(name),"conflicting impl binding "+name);
      space.used.add(name);
      this.groups.set(key,group={name,keys:new Set()});
    }
    const methods:Signature[]=[];
    for(const method of d.items){
      ensure(method.kind==="fn"&&method.receiver&&!method.receiver.type&&method.name!=="__proto__"&&
        !group.keys.has(method.name),"expected distinct out-of-line method");
      // Do not silently attach an unrelated method with a similar signature.
      const indexed=space.infer.method(on,method.name);
      ensure(indexed?.owner===scope&&!indexed.trait&&indexed.impl.row.length===d.row.length&&
        d.row.every((t,i)=>t===indexed.impl.row[i]),"unverified impl for "+method.name);
      group.keys.add(method.name);
      methods.push(space.signature(method,vars));
    }
    this.definitions.set(d,{params,on,name:group.name,methods});
  }
}

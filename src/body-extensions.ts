// Keep an out-of-line inherent impl in its defining Rust module. Each
// method has a typed TS 'this' parameter. No prototype is modified and a
// caller can include the methods when it constructs the receiver.
import {ensure} from "./body-inputs";
import {id,ident,same,type Signature,type Term,type Variables} from "./body-values";
import type {BodyBindings} from "./body-bindings";
import type {ImplItem} from "./body-declarations";
import type {RecordScope} from "./record-index";
import type {Row} from "./item-syntax";

type Group={name:string;keys:Set<string>};
type Extension={params:Row;on:Term;name:string;methods:Signature[]};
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
    ensure(def.params.length===params.length&&params.every((k,i)=>same(on.args[i],vars.get(k)!)&&
      def.params[i].kind===d.params[i].kind),"specialized out-of-line receiver "+on.name);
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

// Keep an out-of-line impl in its defining Rust module. Each
// method has a typed TS 'this' parameter. No prototype is modified and a
// caller can include the methods when it constructs the receiver.
import {ensure} from "./body-inputs";
import {id,ident,parameterId,same,show,term,type Signature,type Term,type Variables} from "./body-values";
import type {BodyBindings} from "./body-bindings";
import type {ImplItem,Item} from "./body-declarations";
import type {RecordBinding,RecordScope} from "./record-index";
import type {Row} from "./item-syntax";

type Group={name:string;keys:Set<string>};
type Extension={params:Row;on:Term;name:string;methods:Signature[];head?:string};
type Trait={binding:RecordBinding;head:string;members:Item[]};

// In impl<'x> Visit<'x> for Unit the region is bound by the trait, not
// the receiver. Keep it local to each method, including its this type.
export function traitRegions(d:ImplItem,on:Term,vars?:Variables):Row{
  if(d.trait?.kind!=="path")return [];
  const args=d.trait.path.args.at(-1)!;
  const declared=new Set<string>();
  function collect(t:Term){
    if(t.region&&t.parameter)declared.add(t.name);
    t.args.forEach(collect);
  }
  collect(on);
  return d.params.filter(p=>p.kind==="lifetime"&&!p.bounds.length&&
    args.some(a=>a.kind==="lifetime"&&a.name===p.name))
    .map(p=>vars?.get(parameterId(p))?.name??parameterId(p)).filter(n=>!declared.has(n));
}

// An extension owns a separate generic method, so its 'this' type can
// retain the exact receiver, e.g. Pair<U, i32> or Pair<T, T>. Bind the
// variables declared by the impl once, in declaration order. A projection
// alone is not injective and cannot establish a parameter's identity.
function extensionParameters(d:ImplItem,on:Term,params:Row,vars:Variables,why:string){
  const names=params.slice(),bound=new Set<string>();
  function inspect(a:Term){
    ensure(!a.borrow,why);
    if(a.parameter){
      ensure(!a.projection&&params.includes(a.name)&&same(a,vars.get(a.name)!)&&
        !!a.region===!!vars.get(a.name)?.region,why);
      bound.add(a.name);
    }else if(!a.region)for(const t of a.args)inspect(t);
  }
  for(const [i,p] of on.def!.params.entries()){
    const a=on.args[i];
    ensure(p.kind!=="const"&&!!a.region===(p.kind==="lifetime"),why);
    if(a.region&&!a.parameter&&a.name==="$_"){
      let name="$impl"+i;
      while(vars.has(name)||d.row.includes(name.slice(1)))name+="_";
      on.args[i]={...term(name),region:true,parameter:true};
      names.splice(Math.min(names.length,i),0,name);
    }else{
      // Top-level regions are erased in borrowed input projections. Keep
      // each slot independent until the caller can prove its lifetime.
      ensure(!a.region||a.parameter&&!bound.has(a.name),why);
      inspect(a);
    }
  }
  const regions=traitRegions(d,on);
  ensure(params.every(k=>bound.has(k)||regions.includes(k)),why);
  return names;
}

// An anonymous lifetime in an impl head ranges over its own declaration
// slot. Keep it distinct from every other slot and from a method's binders.
// In a local class the slot already has its declaration name. Only an
// out-of-line method needs to introduce a new type parameter.
export function receiverParameters(d:ImplItem,on:Term,params:Row,vars:Variables):Row{
  const definition=on.def?.params,extension=!!on.binding;
  const why=extension?"specialized out-of-line receiver "+on.name:"specialized receiver "+show(on);
  ensure(definition&&definition.length===on.args.length,why);
  if(extension)return extensionParameters(d,on,params,vars,why);
  const regions=traitRegions(d,on);
  if(regions.length){
    // Rust declares the impl and the data in separate scopes. In the TS
    // method both names are visible at once. Keep the receiver's slot
    // unchanged and rename only a colliding, method-local region.
    const names=new Set([...definition.map(parameterId),...vars.keys(),
      ...d.items.flatMap(m=>"params" in m?m.params.map(parameterId):[])]);
    for(const key of regions){
      if(!definition.some(p=>parameterId(p)===key))continue;
      let local="$impl"+key;
      while(names.has(local))local+="_";
      names.add(local);
      vars.set(key,{...term(local),region:true,parameter:true});
    }
    params=params.filter(p=>!regions.includes(p));
    d={...d,params:d.params.filter(p=>!regions.includes(parameterId(p)))};
  }
  const names:Row=[];
  let index=0;
  for(const [i,slot] of definition.entries()){
    const a=on.args[i],local=parameterId(slot);
    const anonymous=slot.kind==="lifetime"&&a.region&&!a.parameter&&a.name==="$_";
    const key=anonymous?undefined:params[index++];
    if(!anonymous)ensure(key&&!a.borrow&&slot.kind===d.params[index-1]?.kind&&same(a,vars.get(key)!),why);
    if(local!==key){
      ensure(slot.kind==="lifetime"&&!d.items.some(m=>"params" in m&&m.params.some(p=>parameterId(p)===local)),why);
      on.args[i]={...term(local),region:true,parameter:true};
      if(key)vars.set(key,on.args[i]);
    }
    names.push(local);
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
  private readonly specializations=new Map<string,number>();
  readonly definitions=new Map<ImplItem,Extension>();
  collect(space:BodyBindings,d:ImplItem,on:Term,params:Row,vars:Variables,select?:()=>Trait,bounds?:Map<string,string>){
    const {scope}=space.ctx,{binding,def}=on;
    ensure(binding?.owner.local&&binding.owner!==scope&&!on.borrow&&!!d.trait===!!select&&
      (def?.kind==="struct"||def?.kind==="enum"),
      "invalid out-of-line impl for "+on.name);
    params=receiverParameters(d,on,params,vars);
    if(bounds?.size)params=params.map(k=>bounds.has(k)?k+" extends "+bounds.get(k):k);
    ensure(d.items.length,"empty out-of-line impl");
    vars.set("Self",on);
    // Trait selection verifies the original impl row, associated types and
    // signatures in the declaration's scope before any method is emitted.
    const trait=select?.();
    ensure(crate(binding.owner)===crate(scope)||trait&&crate(trait.binding.owner)===crate(scope),
      "non-local impl for "+on.name);
    const base=id(binding)+(trait?" as "+id(trait.binding):"");
    // A method for Pair<T, i32> does not exist on Pair<T, string>. Keep
    // such impls separate so a caller can attach only applicable methods.
    const specialized=on.args.some(a=>!a.parameter)||new Set(on.args.map(a=>a.name)).size!==on.args.length;
    const ordinal=(this.specializations.get(base)??0)+1;
    const suffix=specialized?"$"+ordinal:"";
    if(specialized)this.specializations.set(base,ordinal);
    const key=base+suffix;
    let group=this.groups.get(key);
    if(!group){
      const name="impl"+(trait?ident(trait.binding.name)+"For":"")+ident(on.name)+suffix;
      ensure(!space.used.has(name),"conflicting impl binding "+name);
      space.used.add(name);
      this.groups.set(key,group={name,keys:new Set()});
    }
    const methods:Signature[]=[];
    for(const method of trait?.members??d.items){
      ensure(method.kind==="fn"&&method.receiver&&!method.receiver.type&&method.name!=="__proto__"&&
        !group.keys.has(method.name),"expected distinct out-of-line method");
      // Do not silently attach an unrelated method with a similar signature.
      if(!trait){
        const indexed=space.infer.method(on,method.name);
        ensure(indexed?.owner===scope&&!indexed.trait&&indexed.impl.row.length===d.row.length&&
          d.row.every((t,i)=>t===indexed.impl.row[i]),"unverified impl for "+method.name);
      }
      group.keys.add(method.name);
      methods.push(space.signature(method,vars));
    }
    ensure(methods.length,"empty method set for "+on.name);
    this.definitions.set(d,{params,on,name:group.name,methods,head:trait?.head});
  }
}

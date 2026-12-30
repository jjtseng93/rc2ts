// Look up members through the declaring module's *own* supertrait paths.
// Instantiation is lazy. A second path to the same definition in a diamond
// is equivalent only if the trait arguments agree at both declarations.
import type {StandardBindings} from "./body-standard-bindings";
import type {RecordBinding,RecordScope} from "./record-index";
import type {TraitItem} from "./body-declarations";
import type {BodyArgument,BodyType} from "./body-type";
import {sameBinding} from "./input-shapes";
import {ensure} from "./body-inputs";
import {sameProjectedType} from "./body-obligations";
import {parameterId,term,variables,type Term,type Variables} from "./body-values";

type Member={trait:RecordBinding;def:TraitItem};
type Edge=Member&{source:RecordScope;args:BodyArgument[]};
type Route=Member&{steps:Edge[]};
type Applied={args:Term[];target?:Term};
export type Qualified={trait:RecordBinding;args:Term[];path?:string[]};
export const equalArguments=(a:Term[],b:Term[])=>a.length===b.length&&a.every((t,i)=>sameProjectedType(t,b[i]));

export class ParentMembers{
  private readonly cache=new Map<TraitItem,Edge[]>();
  constructor(private readonly space:StandardBindings,private readonly root:Member,private readonly args:Term[]){}
  private parents({def,trait}:Member){
    let edges=this.cache.get(def);
    if(edges)return edges;
    edges=[];
    const source=trait.owner;
    for(const b of def.bounds){
      if(b.kind!=="trait"||b.optional||b.negative)continue;
      const path=b.path;
      if(path.qualifier||path.call||path.args.slice(0,-1).some(a=>a.length))continue;
      const base=source.find(path.segments);
      if(base?.kind!=="trait"||!base.owner.local)continue;
      const parent=this.space.infer.catalog.declaration(base,source);
      ensure(parent.kind==="trait"&&(!parent.alias||!parent.items.length&&!parent.predicates.length)&&!parent.modifiers.length&&
        !b.binders.length&&!b.constant&&!b.async,"unsupported inherited bound "+base.name);
      edges.push({trait:base,def:parent,source,args:path.args.at(-1)!});
    }
    this.cache.set(def,edges);
    return edges;
  }
  private apply(route:Route,name:string,on:Term,args:Term[],outer?:Term):Applied{
    let parent=this.root.def;
    let binding:{type:BodyType;vars:Variables;source:RecordScope}|undefined;
    for(const step of route.steps){
      const vars:Variables=new Map([["Self",outer??on]]);
      outer=undefined;
      parent.params.forEach((p,i)=>vars.set(parameterId(p),args[i]));
      const {source,def}=step;
      const params=step.args.slice(0,def.params.length);
      ensure(params.length===def.params.length&&params.every((p,i)=>p.kind===def.params[i].kind&&
        p.kind!=="const"&&!def.params[i].attrs.length),"incorrect supertrait arguments "+def.name);
      args=params.map(a=>this.space.argument(a,vars,source));
      for(const a of step.args.slice(params.length)){
        if(a.kind==="binding"&&a.name===name){
          ensure(!binding&&!a.args.length,"duplicate bound for "+name);
          binding={type:a.type,vars,source};
        }else ensure(a.kind==="binding"||a.kind==="constraint","extra argument for "+def.name);
      }
      parent=def;
    }
    return {args,target:binding&&this.space.resolve(binding.type,binding.vars,binding.source)};
  }
  find(name:string,qualified?:Qualified,visible?:readonly RecordBinding[]){
    const hits:Route[]=[],stack=new Set<TraitItem>();
    const visit=(current:Member,steps:Edge[])=>{
      const {def,trait}=current;
      ensure(!stack.has(def),"cyclic supertrait "+trait.name);
      if((!visible||visible.some(b=>sameBinding(b,trait)))&&def.items.some(i=>"name" in i&&i.name===name))
        hits.push({trait,def,steps});
      stack.add(def);
      for(const edge of this.parents(current))visit(edge,[...steps,edge]);
      stack.delete(def);
    };
    visit(this.root,[]);
    if(!hits.length)return;
    const hit=hits[0];
    const get=(on:Term,args:Term[],outer?:Term)=>{
      const first=this.apply(hit,name,on,args,outer);
      for(const other of hits.slice(1)){
        ensure(sameBinding(hit.trait,other.trait),"ambiguous inherited member "+name);
        const next=this.apply(other,name,on,args,outer);
        ensure(equalArguments(first.args,next.args)&&(!first.target||!next.target||
          sameProjectedType(first.target,next.target)),"inconsistent supertrait "+name);
        first.target??=next.target;
      }
      return first;
    };
    const {def}=this.root;
    return {trait:hit.trait,def:hit.def,apply:get,
      get formal(){return get({...term("this"),parameter:true},[...variables(def).values()]);},
      actual:(on:Term)=>{
        const actual=get(on,this.args);
        if(qualified)ensure(sameBinding(qualified.trait,hit.trait)&&equalArguments(actual.args,qualified.args),
          "incorrect qualified trait for "+name);
        return actual;
      }};
  }
}

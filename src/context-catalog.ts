// Trait context methods may refer to their own Self in a concrete
// receiver's inherent method constraints. Build these facts from the
// original supertrait paths, including their actual lifetime arguments.
import {BodyInference,type InferredMethod} from "./body-inference";
import {BodyDeref} from "./body-deref";
import {BodyObligations,sameProjectedType,sameRow} from "./body-obligations";
import {bodyDeclaration,type FnItem,type TraitItem} from "./body-declarations";
import {ident,parameterId,plain,show,substitute,term,variables,type Term,type Variables} from "./body-values";
import {metadataAttribute} from "./item-attributes";
import {ensure} from "./body-inputs";
import {sameBinding} from "./input-shapes";
import type {RecordBinding,RecordScope} from "./record-index";
import type {Operand} from "./context-expression";
import type {Row} from "./item-syntax";

type Parent={trait:RecordBinding;def:TraitItem;args:Term[];vars:Variables};
export function original(m:InferredMethod){
  // Substituted types can have the same identifier as an impl binder.
  // Re-read the uninstantiated row to evaluate its where predicates
  // against the substitutions just once, in the impl's original scope.
  ensure(!m.trait&&m.signatureOwner===m.owner,"expected an inherent method");
  const impl=bodyDeclaration(m.impl,{signaturesOnly:true,member:d=>sameRow(d.row,m.fn.row)});
  ensure(impl.kind==="impl"&&impl.items.length===1&&!impl.negative&&!impl.vis&&!impl.modifiers.length&&
    impl.attrs.every(a=>metadataAttribute(a))&&!impl.trait,"invalid method projection");
  const fn=impl.items[0];
  ensure(fn.kind==="fn"&&!fn.variadic&&!fn.modifiers.length&&fn.attrs.every(a=>metadataAttribute(a))&&
    fn.args.every(a=>!a.attrs.length)&&fn.row.at(-1)==="}","unsupported projected method");
  return fn;
}
export class ContextCatalog{
  readonly infer:BodyInference;
  readonly obligations:BodyObligations;
  readonly deref:BodyDeref;
  readonly self:Term={...term("Self"),parameter:true};
  readonly members=new Map<string,FnItem>();
  readonly parents:Parent[]=[];
  readonly trait:RecordBinding;
  readonly def:TraitItem;
  readonly vars:Variables;
  constructor(readonly scope:RecordScope,name:string,fields:Iterable<string>){
    const infer=this.infer=new BodyInference(scope);
    this.obligations=new BodyObligations(infer);
    this.deref=new BodyDeref(infer,this.obligations);
    const trait=scope.find([name]);
    ensure(trait&&trait.owner===scope&&trait.kind==="trait","missing local context trait");
    const def=infer.catalog.declaration(trait);
    ensure(def.kind==="trait"&&!def.alias&&!def.predicates.length&&
      def.params.every(p=>p.kind==="lifetime"&&!p.attrs.length&&!p.bounds.length),"unsupported context parameters");
    this.trait=trait;
    this.def=def;
    this.vars=variables(def);
    this.vars.set("Self",this.self);
    for(const field of fields){
      const key="Self::"+field;
      this.vars.set(key,{...term("Self["+JSON.stringify(ident(field))+"]"),parameter:true});
    }
    for(const m of def.items)if(m.kind==="fn"){
      ensure(!this.members.has(m.name),"duplicate context method "+m.name);
      this.members.set(m.name,m);
    }
    this.extend({trait,def,args:def.params.map(p=>this.vars.get(parameterId(p))!),vars:this.vars});
  }
  private extend(p:Parent){
    const prior=this.parents.find(a=>sameBinding(a.trait,p.trait));
    if(prior){
      ensure(prior.args.length===p.args.length&&prior.args.every((a,i)=>sameProjectedType(a,p.args[i])),
        "conflicting context parent "+p.trait.name);
      return;
    }
    this.parents.push(p);
    for(const bound of p.def.bounds){
      if(bound.kind!=="trait"||bound.negative||bound.optional||bound.constant||bound.async||bound.binders.length)continue;
      const q=bound.path;
      if(q.call||q.qualifier||q.args.slice(0,-1).some(a=>a.length))continue;
      const source=p.trait.owner,b=source.find(q.segments);
      if(!b?.owner.local||b.kind!=="trait")continue;
      const raw=q.args.at(-1)!;
      if(!raw.every(a=>a.kind==="lifetime"||a.kind==="binding"&&!a.args.length))continue;
      const def=this.infer.catalog.declaration(b,source);
      if(def.kind!=="trait"||def.alias||def.predicates.length||
         !def.params.every(a=>a.kind==="lifetime"&&!a.attrs.length&&!a.bounds.length))continue;
      const args=raw.flatMap(a=>a.kind==="lifetime"?[p.vars.get("$"+a.name)!]:[]);
      ensure(args.length===def.params.length&&args.every(a=>a?.region),"missing parent lifetime "+b.name);
      const vars:Variables=new Map([["Self",this.self]]);
      def.params.forEach((v,i)=>vars.set(parameterId(v),args[i]));
      this.extend({trait:b,def,args,vars});
    }
  }
  inherited(name:string){
    const hits=this.parents.slice(1).flatMap(p=>p.def.items.flatMap(fn=>
      fn.kind==="fn"&&fn.name===name?[{fn,p}]:[]));
    if(!hits.length)return;
    const {fn,p}=hits[0];
    ensure(hits.length===1&&!fn.vis&&fn.receiver?.kind==="shared"&&!fn.receiver.type&&!fn.receiver.lifetime&&
      !fn.params.length&&!fn.predicates.length&&!fn.args.length&&!fn.modifiers.length&&!fn.variadic&&
      fn.attrs.every(a=>metadataAttribute(a))&&fn.result,"unsupported inherited context method "+name);
    return this.infer.resolve(fn.result,p.vars,p.trait.owner);
  }
  direct(name:string,args:Operand[],mutable:boolean){
    const fn=this.members.get(name);
    if(!fn)return;
    ensure(!fn.vis&&fn.receiver&&!fn.receiver.type&&!fn.receiver.lifetime&&!fn.params.length&&!fn.predicates.length&&
      (fn.receiver.kind==="shared"||mutable&&fn.receiver.kind==="mut")&&
      !fn.modifiers.length&&!fn.variadic&&fn.args.length===args.length&&
      fn.args.every((a,i)=>sameProjectedType(args[i].type,this.infer.resolve(a.type,this.vars))),
      "incorrect context call "+name);
    return this.infer.resolve(fn.result,this.vars);
  }
  locals(name:string,types:ReadonlyMap<string,string>,mutable:boolean){
    const fn=this.members.get(name);
    ensure(fn&&fn.receiver?.kind===(mutable?"mut":"shared")&&fn.args.length===types.size,
      "incorrect context inputs "+name);
    const locals=new Map<string,Operand>([["self",{ts:"this",type:this.self,mutable}]]);
    for(const a of fn.args){
      const p=a.pattern;
      ensure(p.kind==="binding"&&!p.byRef&&!p.sub&&!p.pinned,"context parameter pattern");
      const type=this.infer.resolve(a.type,this.vars);
      ensure(types.get(ident(p.name))===show(type),"different context argument "+p.name);
      locals.set(p.name,{type,ts:ident(p.name),mutable:p.mutable});
    }
    return locals;
  }
  method(on:Term,name:string,args:Operand[]){
    const rep=this.infer.representation(on);
    const hit=this.deref.method(rep,name,false);
    ensure(hit&&!hit.value.trait,"missing context receiver method "+show(on)+"."+name);
    const m=hit.value,fn=original(m),vars:Variables=new Map(m.vars);
    ensure(fn.receiver&&fn.receiver.kind!=="mut"&&!fn.receiver.type&&!fn.receiver.lifetime&&
      args.length===m.args.length&&fn.params.every(p=>p.kind==="type"&&!p.attrs.length&&!p.default),
      "unsupported context receiver "+name);
    const params=new Set(fn.params.map(parameterId));
    for(const [i,arg] of args.entries()){
      const t=m.args[i],v=plain(t);
      if(v.parameter&&params.delete(v.name))vars.set(v.name,arg.type);
      ensure(t.borrow!=="mut"&&sameProjectedType(substitute(v,vars),arg.type),"incorrect method argument "+name);
    }
    ensure(!params.size,"unbound context method parameter");
    this.obligations.checkContext({...m,fn},vars,this.self,this.parents);
    const result=substitute(m.result,vars);
    return sameProjectedType(result,rep)?on:result;
  }
}

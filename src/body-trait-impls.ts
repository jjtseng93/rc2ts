// Lower a trait method only after checking the trait's identity, receiver,
// argument and result types. Bodies still go through the ordinary expression
// emitter. Associated types are local to the selected impl, just like Self.
import type {FnItem,ImplItem,Item,StructItem} from "./body-declarations";
import type {Expr} from "./body-syntax";
import type {StandardBindings} from "./body-standard-bindings";
import {StandardExpressions} from "./body-standard-expressions";
import {ensure} from "./body-inputs";
import {ident,variables,integer,same,term,type BodyValues,type Term,type Variables} from "./body-values";
import {metadataAttribute} from "./item-attributes";
import {parts,type Row} from "./item-syntax";
import type {RecordScope} from "./record-index";

function resolved(scope:RecordScope,path:Row){
  const b=scope.find(path);
  if(b?.kind==="trait"&&b.external)return b.external.replace(/^std::/,"core::");
  if(path.length===1&&!b&&scope.prelude(path[0])){
    const prelude=new Map([["Clone","clone"],["Default","default"],["AsRef","convert"],
      ["From","convert"],["Into","convert"],["PartialEq","cmp"]]);
    const name=path[0],ns=prelude.get(name);
    if(ns)return "core::"+ns+"::"+name;
  }
}
function equal(a:Term,b:Term):boolean{
  return a.borrow===b.borrow&&same(a,b)&&a.args.every((v,i)=>equal(v,b.args[i]))&&
    (a.pointee?!!b.pointee&&equal(a.pointee,b.pointee):!b.pointee);
}
export function traitMethods(space:BodyValues,d:ImplItem,on:Term,vars:Variables):FnItem[]{
  const trait=d.trait,scope=space.ctx.scope;
  ensure(trait?.kind==="path"&&!d.negative&&!d.vis,"expected trait path");
  const p=trait.path;
  ensure(!p.qualifier&&!p.call&&p.args.slice(0,-1).every(g=>!g.length),"qualified trait");
  const key=resolved(scope,p.segments),args=p.args.at(-1)!.map(a=>space.argument(a,vars));
  const deref=key==="core::ops::deref::Deref";
  const methods:FnItem[]=[];
  for(const i of d.items){
    ensure(!i.vis&&!i.modifiers.length,"trait member visibility or modifier");
    if(deref&&i.kind==="type"&&i.name==="Target"){
      ensure(!vars.has("Self::Target")&&i.target&&!i.bounds.length&&!i.params.length&&!i.predicates.length&&
        i.attrs.every(a=>metadataAttribute(a)),"invalid Deref target");
      vars.set("Self::Target",space.resolve(i.target,vars));
    }else{
      ensure(i.kind==="fn"&&i.body&&!i.variadic&&!i.params.length&&!i.predicates.length&&
        i.attrs.every(a=>metadataAttribute(a)),"unsupported trait member");
      methods.push(i);
    }
  }
  ensure(methods.length===1,"expected one trait method");
  const fn=methods[0],sig=space.signature(fn,vars);
  const check=(arity:number,name:string,receiver:string|undefined,params:Term[],out:Term)=>{
    ensure(args.length===arity&&fn.name===name&&fn.receiver?.kind===receiver&&!fn.receiver?.type&&
      sig.args.length===params.length&&params.every((x,i)=>equal(x,sig.args[i]))&&equal(sig.result,out),
      "incorrect signature for "+key+"::"+name);
  };
  switch(key){
    case "core::default::Default":check(0,"default",undefined,[],on);break;
    case "core::clone::Clone":check(0,"clone","shared",[],on);break;
    case "core::convert::From":check(1,"from",undefined,args,on);break;
    case "core::convert::Into":check(1,"into","owned",[],args[0]);break;
    case "core::convert::AsRef":
    case "core::borrow::Borrow":{
      ensure(args.length===1&&!args[0].borrow,"borrow target");
      check(1,key.endsWith("AsRef")?"as_ref":"borrow","shared",[],{...args[0],borrow:"shared"});
      break;
    }
    case "core::ops::deref::Deref":{
      const target=vars.get("Self::Target");
      ensure(target&&!target.borrow,"Deref requires Target");
      check(0,"deref","shared",[],{...target,borrow:"shared"});
      break;
    }
    case "core::cmp::PartialEq":{
      ensure(args.length<=1,"PartialEq arity");
      check(args.length,"eq","shared",[{...(args[0]??on),borrow:"shared"}],term("bool"));
      break;
    }
    case "core::fmt::Debug":
    case "core::fmt::Display":
      check(0,"fmt","shared",[{...term("std.fmt.Formatter"),borrow:"mut"}],term("std.fmt.Result"));
      break;
    default:throw SyntaxError("unsupported trait "+p.segments.join("::"));
  }
  return methods;
}

export function derivedTraits(scope:RecordScope,d:StructItem){
  const traits=new Set<string>();
  for(const a of d.attrs){
    if(a[0]!=="derive")continue;
    ensure(a[1]==="("&&a.at(-1)===")","invalid derive attribute");
    const paths=parts(a.slice(2,-1));
    ensure(paths.length,"empty derive");
    for(const path of paths){
      const name=path[0];
      ensure(path.length===1&&["Copy","Clone","Debug","PartialEq","PartialOrd"].includes(name)&&
        !traits.has(name)&&scope.prelude(name)&&!scope.macro(path)&&!scope.find(path),"unsupported derive "+name);
      traits.add(name);
    }
  }
  ensure((!traits.has("Copy")||traits.has("Clone"))&&(!traits.has("PartialOrd")||traits.has("PartialEq")),"missing derived prerequisite");
  return traits;
}

export function derivedMethods(space:StandardBindings,d:StructItem){
  const traits=space.derives.get(d.name),code:Row=[];
  if(!traits?.size)return code;
  const name=ident(d.name),vars=variables(d);
  ensure(!d.params.length,"derived methods require a concrete receiver");
  const fields=d.fields.map((f,i)=>{
    const t=space.resolve(f.type,vars);
    ensure(!t.borrow&&!t.binding&&!t.def&&(integer(t.name)||t.name==="bool"),"expected a scalar field for derive");
    return d.form==="tuple"?"_"+i:f.name;
  });
  if(traits.has("Clone")){
    const args=d.form==="struct"?"{ "+fields.map(f=>f+": this."+f).join(", ")+" }":fields.map(f=>"this."+f).join(", ");
    code.push("clone() { return new "+name+"("+args+"); }");
  }
  if(traits.has("Debug")){
    const fmt=space.useNative("std")+".fmt";
    const tuple=d.form==="tuple";
    ensure(d.form!=="unit"&&fields.length,"unsupported empty Debug derive");
    const builder=tuple?"debug_tuple":"debug_struct";
    const args=fields.map(f=>".field("+(tuple?"":JSON.stringify(f)+", ")+"this."+f+")").join("");
    code.push("fmt(f: "+fmt+".Formatter) { return f."+builder+"("+JSON.stringify(d.name)+")"+args+".finish(); }");
  }
  if(traits.has("PartialEq")){
    const expr=fields.map(f=>"this."+f+" === other."+f).join(" && ")||"true";
    code.push("eq(other: "+name+") { return "+expr+"; }");
  }
  if(traits.has("PartialOrd")){
    const cmp=space.useNative("Ord")+".cmp";
    const expr=fields.map(f=>cmp+"(this."+f+", other."+f+")").join(" || ")||"0";
    code.push("partial_cmp(other: "+name+") { return "+expr+"; }");
  }
  return code;
}

export class StandardImpls{
  private associated=new Map<string,Row>();
  private first=new Map<string,ImplItem>();
  constructor(readonly space:StandardBindings){}
  attribute(d:Item,a:Row){
    if(d.kind!=="struct"||a[0]!=="derive")return metadataAttribute(a);
    const traits=derivedTraits(this.space.ctx.scope,d);
    ensure(!d.params.length,"generic derive needs field bounds");
    this.space.derives.set(d.name,traits);
    if(traits.has("Debug"))this.space.debugging.add(d.name);
    if(!this.space.methods.has(d.name)){
      const on=this.space.named([d.name],[],new Map());
      this.space.methods.set(d.name,{on,vars:new Map([["Self",on]]),items:new Map()});
    }
    return true;
  }
  members(d:ImplItem,on:Term,vars:Variables):Item[]{
    if(!this.first.has(on.name)&&on.def?.kind==="struct")this.first.set(on.name,d);
    if(d.trait){
      const methods=traitMethods(this.space,d,on,vars);
      if(d.trait.kind==="path"&&this.space.runtime(d.trait.path.segments)==="std::fmt::Debug")this.space.debugging.add(on.name);
      return methods;
    }
    return d.items.filter(item=>{
      if(item.kind!=="const")return true;
      const init=item.init;
      ensure(on.def?.kind==="struct"&&!on.def.params.length&&init&&!item.mutable,"unsupported associated const");
      const scalar=(x:Expr)=>x.kind==="literal"||x.kind==="path"&&/^usize::(?:MAX|MIN)$/.test(x.path.segments.join("::"));
      ensure(scalar(init)||init.kind==="call"&&init.callee.kind==="path"&&
        [on.name,"Self"].includes(init.callee.path.segments.join("::"))&&init.args.every(scalar),
        "associated constant requires evaluation");
      // A getter constructs a fresh value on every read of an associated const.
      const type=this.space.resolve(item.type,vars),out:Row=[];
      const result=new StandardExpressions(this.space,vars,type).expr(init,out,type);
      ensure(!out.length,"constant setup");
      const names=this.space.constantsOf.get(on.name)??new Map<string,Term>();
      ensure(!names.has(item.name),"duplicate associated constant");
      this.space.constantsOf.set(on.name,names.set(item.name,type));
      const code=this.associated.get(on.name)??[];
      code.push("static get "+item.name+"(): "+this.space.spelling(type)+" { return "+result.ts+"; }");
      this.associated.set(on.name,code);
      return false;
    });
  }
  generated(d:StructItem,methods:Row){
    return [...this.associated.get(d.name)??[],...methods,...derivedMethods(this.space,d)];
  }
  ordered(){
    if(!this.space.derives.size&&!this.associated.size&&!this.space.debugging.size)return this.space.items;
    // Keep executable bodies in source order. A class has no eager static
    // fields; initializers outside classes are checked separately.
    const pend=new Map<Item,Item>();
    for(const [key,impl] of this.first){
      const d=this.space.local.get(key);
      if(d?.kind==="struct"&&this.space.items.indexOf(d)<this.space.items.indexOf(impl))pend.set(impl,d);
    }
    const later=new Set(pend.values());
    return this.space.items.flatMap(d=>later.has(d)?[]:pend.has(d)?[pend.get(d)!,d]:[d]);
  }
}

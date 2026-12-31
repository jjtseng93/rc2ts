// Slice supertraits get the same default methods for &[T], &[T; N] and
// &S. Resolve each method by its receiver and signature. In particular,
// a user's override of len must not be bypassed by the default is_empty.
import type {FnItem,ImplItem,TraitItem} from "./body-declarations";
import {ensure} from "./body-inputs";
import {sameRow} from "./body-obligations";
import type {Expr} from "./body-syntax";
import {associated,FamilyTypes,safe} from "./family-types";
import {metadataAttribute} from "./item-attributes";
import type {Row} from "./item-syntax";
import type {Signature} from "./protocol-types";
import {indent} from "./record-code";

export function tail(m:FnItem){
  const s=m.body?.[0];
  ensure(m.body?.length===1&&s?.kind==="expr"&&!s.attrs.length&&!s.semi,"expected a single expression in "+m.name);
  return s.value;
}
export function sliceTrait(t:TraitItem){
  const a=associated(t);
  return a.length===2&&a[1].bounds.some(b=>b.row.includes("DoubleEndedIterator"));
}
type V={code:string;type:string};
export class FamilySlice{
  readonly methods=new Map<string,Signature>();
  readonly item:string;
  readonly iter:string;
  private readonly slice:string;
  private readonly seen=new Set<string>();
  constructor(readonly types:FamilyTypes,readonly trait:TraitItem){
    const [value,iterator]=associated(trait);
    this.item=safe(value.name);
    this.iter=safe(iterator.name);
    this.slice="readonly "+this.item+"[]";
    const scope=types.scope;
    ensure(!trait.params.length&&!trait.predicates.length&&trait.vis==="pub"&&!trait.alias&&
      !trait.modifiers.length&&trait.attrs.every(a=>metadataAttribute(a))&&
      sameRow(trait.bounds.flatMap(b=>b.row),["Sized","Copy"])&&sameRow(value.row,["type",value.name,":","Copy",";"])&&
      sameRow(iterator.row,["type",iterator.name,":","Iterator","<","Item","=","Self","::",value.name,">","+","DoubleEndedIterator",";"])&&
      ["Sized","Copy","Iterator","DoubleEndedIterator"].every(id=>scope.prelude(id)),
      "unverified slice trait");
    const env=types.environment();
    types.bounds(trait.bounds,env);
    env.projections.set("Self::"+this.item,this.item);
    env.projections.set("Self::"+this.iter,this.iter);
    for(const m of trait.items){
      if(m.kind==="type")continue;
      ensure(m.kind==="fn"&&!m.vis&&!m.params.length&&m.receiver&&!m.receiver.lifetime&&!this.methods.has(m.name),
        "invalid slice operation");
      const q=m.predicates;
      if(q.length)ensure(q.length===1&&sameRow(q[0].row,["Self","::",this.item,":","PartialEq"])&&scope.prelude("PartialEq"),
        "unverified slice predicate");
      this.methods.set(m.name,types.familyMethod({...m,predicates:[]},env));
    }
    types.imports.add("type DoubleEndedIterator");
  }
  private expression(e:Expr,s:Signature,equality:boolean):V{
    if(e.kind==="path"&&!e.path.qualifier&&e.path.segments.length===1&&!e.path.args[0].length){
      const k=e.path.segments[0],i=s.labels.indexOf(k);
      if(k==="self")return {code:"this",type:"Self"};
      ensure(i!==-1,"unknown slice binding");
      return {code:k,type:s.args[i]};
    }
    if(e.kind==="binary"&&e.op==="=="&&e.rhs.kind==="literal"&&e.rhs.token==="0"){
      const v=this.expression(e.lhs,s,equality);
      ensure(v.type==="usize","non-numeric slice comparison");
      return {code:v.code+" === 0",type:"bool"};
    }
    ensure(e.kind==="call"&&e.callee.kind==="field"&&!e.callee.types.length,"unsupported slice expression");
    const base=this.expression(e.callee.base,s,equality),name=e.callee.key;
    const args=e.args.map(v=>this.expression(v,s,equality)),values=args.map(v=>v.code);
    if(base.type==="Self"){
      const target=this.methods.get(name);
      ensure(target&&target!==s&&sameRow(args.map(a=>a.type),target.args)&&
        !this.trait.items.some(m=>m.kind==="fn"&&m.name===name&&m.predicates.length),"bad slice method "+name);
      return {code:base.code+"."+name+"("+values.join(", ")+")",type:target.result};
    }
    if(base.type==="Option<&"+this.item+">"&&name==="copied"&&!args.length)
      return {code:base.code,type:"Option<"+this.item+">"};
    ensure(base.type===this.slice,"invalid slice input");
    if(name==="len"&&!args.length)return {code:base.code+".length",type:"usize"};
    if(name==="to_vec"&&!args.length)return {code:base.code+".slice()",type:"Vec<"+this.item+">"};
    if(name==="contains"&&args.length===1&&args[0].type===this.item&&equality){
      return {code:base.code+".some($x => $eq($x, "+values[0]+"))",type:"bool"};
    }
    ensure((name==="last"||name==="split_last")&&!args.length||
      name==="get"&&args.length===1&&args[0].type==="usize","unsupported slice operation "+name);
    this.types.imports.add(name);
    return {code:name+"("+[base.code,...values].join(", ")+")",type:name==="split_last"?
      "Option<["+this.item+", "+this.slice+"]>":"Option<&"+this.item+">"};
  }
  render(){
    const {item,iter}=this,d=safe(this.trait.name),end="DoubleEndedIterator<"+item+">";
    const rows=["export abstract class "+d+"<"+item+" extends Copy, "+iter+" extends "+end+" = "+end+"> {"];
    for(const fn of this.trait.items){
      if(fn.kind!=="fn")continue;
      const s=this.methods.get(fn.name)!;
      const args=s.labels.map((n,i)=>n+": "+s.args[i]);
      if(fn.predicates.length)args.push("$eq: (left: "+item+", right: "+item+") => bool");
      const signature=s.name+"("+args.join(", ")+"): "+s.result;
      rows.push(...fn.notes.map(n=>"    "+n));
      if(!fn.body){rows.push("    abstract "+signature+";");continue;}
      const value=this.expression(tail(fn),s,!!fn.predicates.length);
      ensure(value.type===s.result,"wrong slice return type "+s.name);
      rows.push("    "+signature+" { return "+value.code+"; }");
    }
    return [...rows,"}"].join("\n");
  }
  impl(d:ImplItem){
    const [l,t,n]=d.params,x=d.self,name=this.trait.name;
    ensure(!d.modifiers.length&&!d.negative&&!d.attrs.length&&!d.vis&&!d.predicates.length&&d.params.length<=3&&
      l?.kind==="lifetime"&&!l.bounds.length&&t?.kind==="type"&&!t.default&&t.bounds.length===1&&
      d.params.every(p=>!p.attrs.length)&&x.kind==="reference"&&x.lifetime===l.name&&!x.mutable&&
      d.trait&&sameRow(d.trait.row,[name]),"unsupported slice implementation");
    const T=safe(t.name),target=x.target,array=target.kind==="array",delegate=target.kind==="path";
    ensure(delegate?sameRow(target.row,[T]):(array||target.kind==="slice")&&sameRow(target.element.row,[T]),
      "invalid slice implementation target");
    ensure(sameRow(t.bounds[0].row,[delegate?name:"Copy"]),"wrong slice implementation bound");
    if(array)ensure(n?.kind==="const"&&!n.default&&sameRow(n.type.row,["usize"])&&sameRow(target.length,[n.name])&&
      this.types.scope.primitive("usize"),"unverified array length");
    else ensure(!n,"unexpected slice parameter");
    const suffix=delegate?"Ref":array?"Array":"Slice";
    ensure(!this.seen.has(suffix),"duplicate slice implementation");
    this.seen.add(suffix);
    const [a,b,...members]=d.items;
    ensure(a?.kind==="type"&&b?.kind==="type"&&
      sameRow(a.row,["type",this.item,"=",T,...delegate?["::",this.item]:[],";"])&&
      sameRow(b.row,["type",this.iter,"=",...delegate?[T,"::",this.iter]:
        ["std","::","iter","::","Copied","<","std","::","slice","::","Iter","<","'",l.name,",",T,">",">"],";"]),
      "wrong slice associated types");
    const required=new Set(this.trait.items.flatMap(m=>m.kind==="fn"&&!m.body?[m.name]:[]));
    const elem=delegate?this.item:T,I=delegate?this.iter:"Copied<"+T+">";
    if(!delegate)this.types.imports.add("Copied");
    const base=name+"<"+elem+", "+I+">";
    const params=delegate?elem+" extends Copy, "+I+" extends DoubleEndedIterator<"+elem+">":
      T+" extends Copy"+(array?", "+safe(n.name)+" extends number":"");
    const input=delegate?base:"readonly "+T+"[]"+(array?" & { readonly length: "+n.name+" }":"");
    const rows=["export class "+name+suffix+"<"+params+"> extends "+base+" {",
      "    constructor(private readonly self: "+input+") { super(); }"];
    for(const m of members){
      ensure(m.kind==="fn"&&required.delete(m.name)&&!m.attrs.length&&!m.vis&&m.body,"unexpected slice method");
      const source=this.trait.items.find(a=>a.kind==="fn"&&a.name===m.name)!;
      ensure(sameRow(m.row.slice(0,m.row.indexOf("{")),source.row.slice(0,-1)),"mismatched slice method");
      const s=this.methods.get(m.name)!,v=tail(m);
      ensure(!s.args.length,"unsupported slice forwarding");
      let code:string;
      if(delegate){
        ensure(v.kind==="call"&&!v.args.length&&v.callee.kind==="field"&&v.callee.key===m.name&&
          !v.callee.types.length&&v.callee.base.kind==="group"&&deref(v.callee.base.inner),"invalid slice forwarding");
        code="this.self."+m.name+"()";
      }else if(s.result===this.slice&&deref(v))code="this.self";
      else{
        ensure(s.result===this.iter&&v.kind==="call"&&!v.args.length&&v.callee.kind==="field"&&
          !v.callee.types.length&&v.callee.key==="copied","invalid slice iterator");
        const input=v.callee.base;
        ensure(input.kind==="call"&&!input.args.length&&input.callee.kind==="field"&&!input.callee.types.length&&
          input.callee.key===(array?"into_iter":"iter")&&receiver(input.callee.base),"bad slice iterator source");
        code="new Copied(this.self)";
      }
      rows.push(indent(m.name+"() { return "+code+"; }"));
    }
    ensure(!required.size,"missing slice operation");
    return [...rows,"}"].join("\n");
  }
}
function receiver(e:Expr){
  return e.kind==="path"&&e.path.segments.length===1&&e.path.segments[0]==="self"&&
    !e.path.qualifier&&!e.path.args[0].length;
}
function deref(e:Expr){return e.kind==="unary"&&e.op==="*"&&receiver(e.value);}

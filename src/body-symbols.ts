// Compiler symbol names come from the resolved symbols! expansion. Different
// spellings can have the same value and environment entries are not available
// until the target's macro inputs have been supplied.
import {sameBinding} from "./input-shapes";
import {ensure} from "./body-inputs";
import {ident,same,value,type Term,type Value} from "./body-values";
import type {BodyBindings} from "./body-bindings";
import type {RecordBinding} from "./record-index";
import type {Row} from "./item-syntax";
import {BodyReader,type Expr,type Path} from "./body-syntax";
import type {Use} from "./use";
import {shape} from "./record-repetitions";

type Names={name:string;local:string;entries:Map<string,string>};
export class BodySymbols{
  private readonly groups=new Map<string,Names>();
  private readonly singles=new Map<string,{binding:RecordBinding;text:string}>();
  private readonly predicates=new Map<string,{local:string;ts:string}>();
  private readonly tables=new Map<string,Map<string,string>>();
  readonly imports=new Set<Use>();
  private symbol?:Term;
  constructor(private space:BodyBindings){}
  private check(b:RecordBinding){
    const origin=b.owner.parent?.()?.find(["Symbol"]);
    ensure(origin?.symbolType,"symbol without its defining type");
    const t=this.symbol??=this.space.infer.external(origin,[]);
    ensure(t.binding&&sameBinding(t.binding,origin),"different symbol interners");
    return t;
  }
  constant(p:Path):Value|undefined{
    const path=p.segments,head=path[0],u=this.space.sources.get(head);
    if(p.qualifier||p.args.some(a=>a.length)||!u&&path.length===1)return;
    const scope=this.space.ctx.scope,ref=scope.find(path),text=ref?.symbolValue;
    if(!ref||text===undefined)return;
    if(u){
      const link=scope.find([...u.path,...path.slice(1)]);
      ensure(!u.vis&&sameBinding(link,ref)&&link?.symbolValue===text,"inconsistent symbol import "+head);
      this.imports.add(u);
    }
    const type=this.check(ref),key=path.at(-1)!;
    ensure(key!=="__proto__"&&ref.name!=="__proto__","invalid symbol identifier "+key);
    if(path.length===1){
      ensure(u,"missing named symbol binding "+head);
      this.singles.set(ident(head),{binding:ref,text});
      return value(type,ident(head));
    }
    const base=path.slice(0,-1),owner=scope.find(base);
    ensure(owner?.kind==="mod"&&!u?.glob&&(!u||path.length===2),"unverified symbol namespace "+head);
    const id=base.join("::");
    let group=this.groups.get(id);
    if(!group){
      let local=ident(base.at(-1)!);
      if(!u){
        while(this.space.used.has(local))local="$"+local;
        this.space.used.add(local);
      }
      group={name:ident(owner.name),local,entries:new Map()};
      this.groups.set(id,group);
    }
    group.entries.set(key,text);
    return value(type,group.local+"."+key);
  }
  private predicate(t:Term,key:string,active=new Set<string>()):string{
    const prior=this.predicates.get(key);
    if(prior)return prior.local;
    const b=t.binding;
    ensure(b?.symbolType&&!active.has(key)&&ident(key)===key,"unverified symbol predicate "+key);
    active.add(key);
    const impl=this.space.infer.method(t,key,{static:false,strict:true});
    ensure(impl?.owner===b.owner&&!impl.trait&&!impl.args.length&&impl.result.name==="bool",
      "unverified symbol comparison "+key);
    const row=impl.fn.row.slice(impl.fn.row.indexOf("fn")-1);
    ensure(shape(row.slice(0,9),"pub fn "+key+"(self)->bool{")&&row.at(-1)==="}",
      "invalid symbol predicate header "+key);
    const statements=new BodyReader(row.slice(9,-1)).read();
    const body=statements[0];
    ensure(statements.length===1&&body.kind==="expr"&&!body.semi&&!body.attrs.length,
      "invalid symbol predicate body "+key);
    const render=(e:Expr):string=>{
      if(e.kind==="unary"&&e.op==="!")return "!("+render(e.value)+")";
      if(e.kind==="group")return "("+render(e.inner)+")";
      if(e.kind==="binary"&&(e.op==="&&"||e.op==="||"))return render(e.lhs)+" "+e.op+" "+render(e.rhs);
      if(e.kind==="call"&&e.callee.kind==="field"&&!e.args.length&&!e.callee.types.length&&
         e.callee.base.kind==="path"&&e.callee.base.path.segments.join("")==="self"){
        this.predicate(t,e.callee.key,active);
        return e.callee.key+"(self)";
      }
      ensure(e.kind==="binary"&&["==","!="].includes(e.op)&&e.lhs.kind==="path"&&
        e.lhs.path.segments.join("")==="self"&&e.rhs.kind==="path"&&e.rhs.path.segments.length===2&&
        !e.rhs.path.qualifier&&e.rhs.path.args.every(g=>!g.length),"unverified symbol order or comparison");
      const [ns,k]=e.rhs.path.segments,constant=b.owner.find([ns,k]);
      ensure(constant?.symbolValue!==undefined&&["kw","sym"].includes(ns)&&k!=="__proto__"&&
        same(this.check(constant),t),"unverified symbol operand "+k);
      const table=this.tables.get(ns)??new Map();
      table.set(k,constant.symbolValue);
      this.tables.set(ns,table);
      return "self "+e.op+"= "+ns+"."+k;
    };
    const text=render(body.value);
    let local=key;
    while(this.space.used.has(local))local="$"+local;
    this.space.used.add(local);
    this.predicates.set(key,{local,ts:"export function "+key+"(self: string): boolean { return "+text+"; }"});
    active.delete(key);
    return local;
  }
  method(v:Value,key:string){
    const t=v.type;
    if(!t.binding?.symbolType)return;
    const impl=this.space.infer.method(t,key,{static:false,strict:true});
    ensure(impl?.owner===t.binding.owner&&impl.fn.receiver&&!impl.args.length&&!impl.trait,
      "unverified symbol method "+key);
    const sig=impl.fn.row.slice(impl.fn.row.indexOf("fn")-1);
    if(key==="as_str"&&shape(sig,`pub fn as_str(&self)->&str{
      with_session_globals(|session_globals|unsafe{
        std::mem::transmute::<&str,&str>(session_globals.symbol_interner.get_str(*self))
      })
    }`))return value(impl.result,v.ts);
    if(key==="is_empty"&&shape(sig,"pub fn is_empty(self)->bool{self==sym::empty}")&&
        t.binding.owner.find(["sym","empty"])?.symbolValue==="")return value(impl.result,"("+v.ts+' === "")');
    return value(impl.result,this.predicate(t,key)+"("+v.ts+")");
  }
  intern(path:Row,arg:Value){
    const scope=this.space.ctx.scope,b=scope.find(path);
    ensure(b?.symbolType,"unverified Symbol::intern");
    const t=this.space.external(b,path,[]),impl=this.space.infer.method(t,"intern",{static:true,strict:true});
    ensure(impl?.owner===b.owner&&!impl.fn.receiver&&impl.args.length===1&&same(impl.args[0],arg.type)&&
      arg.type.borrow==="shared"&&same(impl.result,t)&&shape(impl.fn.row.slice(impl.fn.row.indexOf("fn")-1),
        "pub fn intern(str:&str)->Self{with_session_globals(|session_globals|session_globals.symbol_interner.intern_str(str))}"),
      "unverified symbol interning");
    this.space.spelling(t);
    return value(t,arg.ts);
  }
  publish(){
    if(!this.groups.size&&!this.singles.size&&!this.predicates.size)return [];
    const definitions:Row=[],names:Row=[];
    const tables=this.tables;
    for(const {name,local,entries} of this.groups.values()){
      const table=tables.get(name)??new Map();
      for(const [key,v] of entries){
        ensure(!table.has(key)||table.get(key)===v,"conflicting symbol "+key);
        table.set(key,v);
      }
      tables.set(name,table);
      names.push(name+(local===name?"":" as "+local));
    }
    for(const [name,entries] of tables){
      const fields=Array.from(entries,([key,text])=>"    "+key+": "+JSON.stringify(text)+",");
      definitions.push("export const "+name+" = {",...fields,"} as const;");
    }
    const single=new Map<string,string>();
    for(const [local,{binding:b,text}] of this.singles){
      const name=ident(b.name);
      ensure(!tables.has(name)&&(!single.has(name)||single.get(name)===text),"duplicate symbol "+name);
      if(!single.has(name))definitions.push("export const "+name+" = "+JSON.stringify(text)+";");
      single.set(name,text);
      names.push(name+(local===name?"":" as "+local));
    }
    for(const [name,{local,ts}] of this.predicates){
      ensure(!tables.has(name)&&!single.has(name),"conflicting symbol predicate "+name);
      definitions.push(ts);
      names.push(name+(local===name?"":" as "+local));
    }
    const ctx=this.space.ctx,spec=ctx.provide(ctx.scope,"symbols",definitions.join("\n")+"\n");
    return ["import { "+names.join(", ")+" } from "+JSON.stringify(spec)+";"];
  }
}

// Project a dependency-closed set of inherent methods. Keep the call graph
// and declaration order of the selected source. Only the entry is exported.
import {ContextExpression,type ContextOperations,type Operand} from "./context-expression";
import type {ContextDefaults} from "./context-defaults";
import {contextMethod,type ContextMethod} from "./context-method";
import {sameBinding} from "./input-shapes";
import {sameProjectedType} from "./body-obligations";
import {ensure} from "./body-inputs";
import {ident,parameterId,plain,show,term,type Term} from "./body-values";
import type {RecordBinding,RecordScope} from "./record-index";
import {checkSimilarity} from "./similarity";
import {indent} from "./record-code";
import type {Row} from "./item-syntax";
import {ProjectionTypes} from "./context-projection";
import {recordMethodBody} from "./record-method";
import type {RecordMethodRef} from "./use";

type Unit={m:ContextMethod;body?:string};
export class ContextStatics{
  private readonly units=new Map<string,Unit>();
  private readonly imports=new Set<string>();
  private types!:ProjectionTypes;
  private readonly refs=new Map<string,RecordMethodRef>();
  constructor(private readonly outer:ContextDefaults){}
  private enter(b:RecordBinding,key:string,args:Operand[],from:RecordScope,expected?:Term):Operand{
    const name=ident(b.name)+"."+ident(key);
    const m=contextMethod(this.outer.catalog,b,key,from,args,true,expected);
    const existing=this.units.get(name);
    if(existing){
      ensure(existing.body&&sameProjectedType(existing.m.on,m.on)&&
        existing.m.args.every((t,i)=>sameProjectedType(t,m.args[i])),"cyclic or inconsistent projection "+name);
    }else{
      const unit:Unit={m};
      this.units.set(name,unit);
      unit.body=this.render(b.owner,m);
    }
    return {ts:name+"("+args.map(a=>a.ts).join(", ")+")",type:m.result};
  }
  private render(scope:RecordScope,m:ContextMethod){
    const {outer}=this,{catalog:cat,spec}=outer;
    const locals=new Map<string,Operand>();
    for(const [i,a] of m.fn.args.entries()){
      const p=a.pattern;
      ensure(p.kind==="binding"&&!p.byRef&&!p.sub&&!p.pinned&&!p.mutable&&!locals.has(p.name),
        "unsupported projected parameter");
      locals.set(p.name,{ts:ident(p.name),type:m.args[i],mutable:a.type.kind==="reference"&&a.type.mutable});
    }
    const ops:ContextOperations={
      scope,
      path:p=>{
        ensure(p.length===1&&p[0]==="None"&&scope.prelude("None")&&scope.prelude("Option"),
          "unverified projected path "+p.join("::"));
        return {ts:"null",type:term("None")};
      },
      assertion:()=>{
        this.imports.add('import { assert } from '+JSON.stringify(spec.resolve.compatPath??"@rc2ts/compat")+';');
        return "assert";
      },
      field:(on,key)=>outer.field(on,key),
      call:(path,args)=>{
        const [id,key]=path;
        const target=id==="Self"?m.on.binding:scope.find([id]);
        ensure(path.length===2&&target?.kind==="struct"&&target.owner===scope,"non-local projected call "+id);
        return this.enter(target,key,args,scope,id==="Self"?m.on:undefined);
      },
      method:(on,key,args)=>{
        if(key==="deref"&&!args.length&&this.types.deref()){
          const step=cat.deref.step(on.type);
          ensure(step&&!cat.infer.method(on.type,key,{from:scope}),"unverified Deref call");
          const target=plain(step.target);
          outer.views.member(on.type,key,[],target);
          return {ts:on.ts+"."+key+"()",type:target};
        }
        if(on.type===cat.self)this.types.methods.add(key);
        return outer.method(on,key,args,this.refs);
      },
      record:(path,fields)=>{
        const b=path[0]==="Self"?m.on.binding:scope.find(path);
        const d=m.result.def;
        ensure(b&&b.owner===scope&&sameBinding(m.result.binding,b)&&d?.kind==="struct"&&d.form==="struct"&&
          d.fields.length===fields.size,"invalid projected record");
        const entries:Row=[];
        for(const [key,v] of fields){
          const f=cat.infer.field(m.result,key,undefined,scope,true);
          ensure(f&&(sameProjectedType(f.type,v.type)||
            v.type.name==="None"&&!v.type.binding&&!f.type.binding&&f.type.name==="Option"&&f.type.args.length===1),
            "different projected field "+key);
          const name=ident(key);
          entries.push(v.ts===name?name:name+": "+v.ts);
        }
        // The checked Rust literal supplies all fields. Only the nominal
        // Rust identity is absent from the structural TypeScript object.
        return {ts:"{ "+entries.join(", ")+" } as "+this.spell(m,m.result),type:m.result};
      },
      variant:()=>{throw SyntaxError("unresolved static pattern");},
      spell:t=>this.spell(m,t)
    };
    const result=new ContextExpression(ops,locals).render(m.fn.body!,"return ");
    ensure(sameProjectedType(result.type,m.result),"invalid projected result "+m.fn.name);
    return result.ts;
  }
  private spell(m:ContextMethod,t:Term):string{
    const {catalog:cat}=this.outer;
    const binder=m.fn.params.find(p=>p.kind==="type");
    if(t===cat.self){
      ensure(binder,"missing projection binder");
      return ident(binder.name);
    }
    if(t.region)return t.name;
    if(t.parameter){
      if(binder)return t.name.replace(/^Self\b/,()=>ident(binder.name));
      const p=m.impl.params.find(p=>p.kind==="type"&&m.vars.get(p.name)===t);
      ensure(p,"unbound projected argument "+show(t));
      return ident(p.name);
    }
    const b=t.binding;
    ensure(b,"unsupported projected type "+show(t));
    if(t.args.length===1&&t.args[0].region){
      ensure(binder,"missing bound context");
      return this.types.view(t)+"<"+t.args[0].name+", "+ident(binder.name)+">";
    }
    this.types.bind(b);
    return ident(b.name)+(t.args.length?"<"+t.args.map(a=>this.spell(m,a)).join(", ")+">":"");
  }
  private block(unit:Unit){
    const {m,body}=unit,{catalog:cat}=this.outer;
    const params=m.fn.args.map((a,i)=>{
      ensure(a.pattern.kind==="binding","expected projected name");
      return ident(a.pattern.name)+": "+this.spell(m,m.args[i]);
    });
    const binder=m.fn.params.find(p=>p.kind==="type");
    let generic:Row;
    if(binder){
      const bx=ident(binder.name),regions=cat.def.params.map(parameterId);
      generic=[...regions,bx+" extends "+ident(cat.def.name)+"<"+[...regions,bx].join(", ")+">"];
    }else generic=m.impl.params.map(parameterId);
    const result=m.fn.result?.row[0]==="Self"?"":": "+this.spell(m,m.result);
    return ident(m.fn.name)+(generic.length?"<"+generic.join(", ")+">":"")+"("+params.join(", ")+")"+result+" {\n"+indent(body!)+"\n},";
  }
  project(b:RecordBinding,key:string,args:Operand[]){
    const {spec,scope}=this.outer;
    this.types=new ProjectionTypes(this.outer,b.owner);
    const result=this.enter(b,key,args,scope);
    const units=[...this.units.values()];
    const blocks=[...new Set(units.map(u=>u.m.order))].sort((a,b)=>a-b);
    const rs:Row=[],code:Row=[];
    const records=new Set<string>();
    for(const order of blocks){
      const entries=units.filter(u=>u.m.order===order);
      const {impl,on}=entries[0].m,name=on.binding!.name;
      const index=(k:string)=>impl.row.findIndex((t,i)=>t==="fn"&&impl.row[i+1]===k);
      if(!records.has(name)){
        const data=this.types.record(on,records.size);
        records.add(name);
        rs.push(data.source);code.push(data.code);
      }
      const bodies=entries.map(u=>({row:u.m.fn.row,name:u.m.fn.name,body:this.block(u)}));
      const refs=[...this.refs.values()].filter(r=>r.method.owner===name&&index(r.method.name)>=0);
      const selected=[...bodies,...refs.map(r=>({row:r.method.row,name:r.method.name,body:""}))].sort((a,b)=>index(a.name)-index(b.name));
      const header=impl.row.slice(0,impl.row.indexOf("{")+1);
      rs.push(header.join(" "),...selected.map(d=>d.row.join(" ")),"}");
      code.push("const "+ident(name)+" = {",...selected.filter(d=>d.body).map(d=>indent(d.body)),"};");
      for(const ref of refs)code.push(recordMethodBody(ref.method));
    }
    code.push("export const "+ident(key)+" = "+ident(b.name)+"."+ident(key)+";","");
    for(const ref of this.refs.values())ensure(records.has(ref.method.owner)&&records.has(ref.method.result),"unresolved projected pair");
    const declarations=this.types.render();
    const source=[...this.types.sourceImports(),...rs].join("\n");
    const inputs=spec.record.inputs(b.owner,declarations);
    const header="import type { "+[...this.types.names].join(", ")+" } from "+JSON.stringify(inputs)+";";
    const ts=[header,...this.imports,"",...code].join("\n");
    const name=b.name+"."+key;
    checkSimilarity(b.owner.id+"::"+name,source,ts);
    const path=spec.record.provide(b.owner,name,ts);
    for(const ref of this.refs.values())spec.records.group(ref.method.name,path);
    spec.records.group(ident(key),path);
    const regions=this.outer.catalog.def.params.map(parameterId);
    const receiver="Self & "+ident(spec.name)+"<"+[...regions,"Self"].join(", ")+">";
    ensure(args.some(a=>a.type===this.outer.catalog.self),"missing static context");
    const generic="<"+[...regions,receiver].join(", ")+">";
    return {ts:ident(key)+generic+"("+args.map(v=>v.ts).join(", ")+")",type:result.type};
  }
}

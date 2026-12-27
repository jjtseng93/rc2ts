// Tail position makes it possible to keep Rust's branches as statements.
// Do not eagerly evaluate arbitrary arms or guards. A compact table only
// accepts unit variants, plain local bools and a lazy panic fallback.
import {FunctionInputs} from "./body-enums";
import {ensure} from "./body-inputs";
import {BodyMethods,type Value} from "./body-methods";
import type {bodyItems} from "./body-module";
import type {Expr,Statement} from "./body-syntax";
import {parameters} from "./input-shapes";
import {parts,type Row} from "./item-syntax";
import {indent} from "./record-code";
import {typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {equal,method,region,ty,types,type Type} from "./receiver-types";
import {groupEnd} from "./rust";
import {decodeRustString} from "./unescape";

class Control extends BodyMethods {
  declare readonly inputs:FunctionInputs;
  protected override value(x:Expr,want?:Type):Value{
    if(x.kind==="path"&&x.path.segments.length===2&&!x.path.qualifier&&x.path.args.every(a=>!a.length))
      return this.inputs.variant(x.path.segments);
    if(x.kind==="literal"&&["true","false"].includes(x.token))return {ts:x.token,type:ty("bool")};
    return super.value(x,want);
  }
  private fatal(x:Expr){
    ensure(x.kind==="macro"&&x.path.segments.join("::")==="panic"&&this.inputs.scope.prelude("panic")&&
      !x.path.qualifier&&x.path.args.every(a=>!a.length),"expected panic fallback");
    const [pattern,...args]=parts(x.input);
    ensure(pattern.length===1&&pattern[0].startsWith('"')&&args.length,"expected debug panic");
    const message=decodeRustString(pattern[0].slice(1,-1));
    ensure(message.split("{:?}").length===args.length+1&&!/[{}]/.test(message.replaceAll("{:?}","")),"unsupported format");
    const values=args.map(r=>{
      const v=r.length===1&&this.locals.get(r[0]);
      ensure(v,"expected local panic argument");
      return this.inputs.debug(v.type,v.ts);
    });
    this.inputs.helpers.add("panic_debug");
    return "panic_debug("+[JSON.stringify(message),...values].join(", ")+")";
  }
  private matched(x:Extract<Expr,{kind:"match"}>){
    const value=x.value,arms=x.arms.slice(),last=arms.pop();
    ensure(last&&arms.length&&last.pattern.join("")==="_"&&!last.attrs.length&&!last.guard&&
      arms.every(arm=>!arm.attrs.length),"expected an unguarded fallback");
    const subjects=value.kind==="tuple"?value.items:[value];
    ensure(subjects.length>=1&&subjects.length<=2,"unsupported match arity");
    const seen=new Set<string>(),out:Row=[];
    const args=subjects.map(e=>{
      ensure(e.kind==="path"&&e.path.segments.length===1,"non-local match subject");
      return this.expr(e);
    });
    const single=args.length===1;
    for(const {body,guard,pattern} of arms){
      ensure(body.kind==="path"&&body.path.segments.length===2,"non-constant match arm");
      const result=this.expr(body,this.returns).ts;
      const options:Row[]=[];
      if(single){
        let i=0;
        for(let j=0;j<=pattern.length;j++)if(j===pattern.length||pattern[j]==="|"){
          options.push(pattern.slice(i,j));i=j+1;
        }
      }else options.push(pattern);
      for(const p of options){
        if(!single)ensure(p[0]==="("&&groupEnd(p,0)===p.length,"expected tuple pattern");
        const fields=single?[p]:parts(p.slice(1,-1));
        ensure(fields.length===args.length,"tuple arity");
        const row=fields.map((r,i)=>{
          ensure(r.length===3&&r[1]==="::","expected an enum pattern");
          const v=this.inputs.variant([r[0],r[2]]);
          ensure(equal(v.type,args[i].type),"pattern type mismatch");
          return v.ts;
        });
        const id=row.join(" ");
        ensure(!seen.has(id),"unreachable arm");
        if(guard){
          ensure(!single&&guard.kind==="path"&&guard.path.segments.length===1,"nonlocal guard");
          row.push(this.expr(guard,ty("bool")).ts);
        }else seen.add(id);
        if(single)out.push("case "+row[0]+": return "+result+";");
        else out.push("["+[...row,result].join(", ")+"],");
      }
    }
    const fallback=this.fatal(last.body);
    if(single)return "switch ("+args[0].ts+") {\n"+indent([...out,"default: return "+fallback+";"].join("\n"))+"\n}";
    this.inputs.helpers.add("match_pair");
    return "return match_pair(["+args.map(a=>a.ts).join(", ")+"], [\n"+indent(out.join("\n"))+"\n]) ?? "+fallback+";";
  }
  private branch(x:Expr):string{
    if(x.kind==="block"){
      ensure(!x.label&&!x.modifier,"unsupported block");
      const child=new Control(this.inputs,this.vars,this.returns);
      for(const [k,v] of this.locals)child.bind(k,v);
      return child.statements(x.statements);
    }
    if(x.kind==="match")return this.matched(x);
    if(x.kind!=="if")return "return "+this.expr(x,this.returns).ts+";";
    ensure(x.no&&x.yes.kind==="block","missing alternative");
    const test=x.test;
    let start="",check:string,then:string;
    if(test.kind==="bind"){
      const p=test.pattern;
      ensure(p.length===4&&p[0]==="Some"&&p[1]==="("&&p[3]===")"&&this.inputs.scope.prelude("Some"),"expected Some");
      const name=typeName(p[2]),v=this.expr(test.value);
      ensure(!v.type.binding&&v.type.name==="Option"&&v.type.args.length===1&&!this.locals.has(name),"unsupported option");
      const child=new Control(this.inputs,this.vars,this.returns);
      for(const [k,q] of this.locals)child.bind(k,q);
      child.bind(name,{type:v.type.args[0],ts:name});
      start="let "+name+" = "+v.ts+";\n";
      check=name+" !== null";
      then=child.branch(x.yes);
    }else{
      check=this.expr(test,ty("bool")).ts;
      then=this.branch(x.yes);
    }
    const otherwise=this.branch(x.no);
    return start+"if ("+check+") {\n"+indent(then)+"\n} else "+
      (x.no.kind==="if"&&x.no.test.kind!=="bind"?otherwise:"{\n"+indent(otherwise)+"\n}");
  }
  override statements(list:Statement[]){
    const last=list.at(-1);
    if(last?.kind!=="expr"||last.semi||!["if","match","block"].includes(last.value.kind))return super.statements(list);
    ensure(!last.attrs.length,"unsupported tail attribute");
    const prefix=super.statements(list.slice(0,-1),false);
    return (prefix?prefix+"\n":"")+this.branch(last.value);
  }
}

export function functionBodies(ctx:RecordIndex,m:ReturnType<typeof bodyItems>){
  const view=new FunctionInputs(ctx,m.uses),lines:Row=[],names=new Set(m.uses.map(u=>u.local));
  for(const d of m.items){
    ensure(d.vis&&d.row[d.start]==="fn","unexpected item");
    const fn=method(d,true,true);
    ensure(fn&&!fn.receiver&&fn.body&&!fn.predicates.length&&!names.has(fn.name)&&
      fn.generics.every(p=>p.length===(p[0]==="'"?2:1)),"unsupported function signature");
    names.add(fn.name);
    const env=parameters(fn.generics),result=view.resolve(fn.result,env),op=new Control(view,env,result);
    const args=fn.params.map((p,i)=>{
      const key=p.name==="_"?"_"+i:typeName(p.name);
      const type=view.resolve(p.type,env);
      op.bind(key,{ts:key,type,mutable:p.mutable||type.borrow==="mut"});
      return key+": "+view.type(p.type,type);
    });
    const ret=view.type(fn.result,result);
    const title="export function "+typeName(fn.name)+types(fn.generics.map(region))+"("+args.join(", ")+"): "+ret;
    lines.push("",...d.notes,title+" {\n"+indent(op.body(fn.body))+"\n}");
  }
  ensure([...view.helpers].every(name=>!names.has(name)),"shadowed helper");
  return [...m.header,...view.publish(),...lines,...m.footer,""].join("\n");
}

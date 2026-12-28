import {ensure} from "./body-inputs";
import {parts,type Row} from "./item-syntax";
import {MethodSyntax} from "./method-syntax";
import {indent} from "./record-code";
import {shape} from "./record-repetitions";
import {typeName} from "./record-fields";
import {SliceRules} from "./slice-rules";
import * as host from "./host-slice";
import type {RecordScope} from "./record-index";

type Scope=Map<string,string>;
function key(c:MethodSyntax,scope:Scope){
  if(!c.accept("$")){const id=c.take();return {id,code:id};}
  const name=c.take(),id=scope.get(name);
  ensure(id,"unresolved identifier capture");return {id,code:"$"+name};
}
function literal(s:string){
  ensure(/^(0|[1-9][0-9]*)$/.test(s)&&Number.isSafeInteger(+s),"expected nonnegative integer");
  return +s;
}

class Program extends SliceRules{
  readonly bindings=new Set<string>();
  readonly rests=new Set<string>();
  readonly used=new Set<string>();
  check(name:string,row:Row,scope:Scope){
    const args=new MethodSyntax(row),block=new MethodSyntax(args.group("{"));
    block.need("let");
    const slots=parts(block.group("["));
    block.need("=");
    const borrowed=block.accept("&"),maker=key(block,scope),arr=this.arrays.get(maker.id);
    ensure(arr,"unresolved array macro");this.used.add(maker.id);
    block.need("!");
    const data=parts(block.group("(")).map(x=>{
      ensure(x.length===1,"expected literal array element");return literal(x[0]);
    });
    block.need(";");
    const output=block.take();block.done();
    args.need(",");
    const byRef=args.accept("&","'","static");
    const slice=args.peek()==="[",ty=slice?new MethodSyntax(args.group("[")):args,item=key(ty,scope);
    let count:number|undefined;
    if(slice){ty.need(";");count=literal(ty.take());ty.done();}
    args.accept(",");args.done();
    const expected=this.types.get(item.id);ensure(expected,"unresolved result type");
    let selected=false;
    const names=new Set<string>(),pattern:number[]=[],text:Row=[];
    for(const slot of slots){
      if(shape(slot,"_")){pattern.push(host._);text.push("_");continue;}
      if(shape(slot,"..")){pattern.push(host.__);text.push("__");continue;}
      const p=new MethodSyntax(slot),inner=slot[1]==="(";
      const symbol=inner?p.take():"";
      const q=inner?new MethodSyntax(p.group("(")):p;
      const reference=q.accept("ref"),id=q.take(),spread=q.accept("@","..");
      q.done();p.done();
      ensure(typeName(id)===id&&!names.has(id)&&!this.names.has(id),"invalid pattern binding");names.add(id);
      if(id!==output){
        ensure(spread&&!inner&&!reference&&id.startsWith("_"),"unused pattern value");
        pattern.push(host.__);text.push("__");continue;
      }
      ensure(!selected&&spread===slice&&(borrowed||reference)===byRef&&!(borrowed&&reference),"incompatible binding mode");
      ensure(inner?symbol===arr.type&&!this.units.has(symbol)&&item.id==="u8"&&!spread:item.id===arr.type,
        "incorrect pattern projection");
      selected=true;
      this.bindings.add(id);if(spread)this.rests.add(id);
      let ts=spread?id+"_":id,v:number=spread?host.rest:host.bind;
      if(reference){ts="ref("+ts+")";v=host.ref(v);}
      if(inner){ts=symbol+"("+ts+")";v=this.types.get(symbol)!(v);}
      pattern.push(v);text.push(ts);
    }
    ensure(selected&&(!slice||data.length-slots.length+1===count),"subslice result mismatch");
    // Const contexts reject malformed patterns and types during translation,
    // even if no instantiation of main is ever run.
    const a=arr.create(...data),input=borrowed?host.$ref(a):a;
    const evaluate=host.$let(pattern,input,host.bind),t:host.ty=[expected,count,byRef];
    const first=evaluate(t),constant=()=>evaluate(t),second=constant();
    host.assert_eq(first,second);
    let expr=maker.code+"("+data.join(", ")+")",kind="["+item.code+(slice?", "+count:"")+"]";
    if(borrowed)expr="$ref("+expr+")";
    if(byRef)kind="$static("+kind+")";
    return name+"($let(["+text.join(", ")+"], "+expr+", "+output+"), "+kind+");";
  }
  repeat(name:string,row:Row){
    const c=new MethodSyntax(row),params=shape(c.group("("),"$@a $@t");
    ensure(params&&params.a!==params.t,"expected distinct captures");
    const pairs:Row=[];
    let code="";
    do{
      c.need(";");
      const a=c.take();c.need(",");
      const t=c.take();
      ensure(this.arrays.get(a)?.type===t,"array and type mismatch");
      pairs.push("["+a+", "+t+"]");
      const j=c.rest().indexOf(":");ensure(j>=0,"missing repetition body");
      const body=this.body(c.rest().slice(j+1),new Map([[params.a,a],[params.t,t]]));
      ensure(!code||body===code,"inconsistent repeated expression");code=body;
    }while(c.peek()!==":");
    return name+"(["+pairs.join(", ")+"], ($"+params.a+", $"+params.t+") => {\n"+indent(code)+"\n});";
  }
  body(row:Row,scope:Scope){
    const c=new MethodSyntax(row),lines:Row=[];
    while(c.peek()){
      const name=c.take();c.need("!");
      this.used.add(name);
      if(this.checks.has(name)){lines.push(this.check(name,c.group("("),scope));c.need(";");}
      else if(!scope.size&&this.repeats.has(name)){lines.push(this.repeat(name,c.group("{")));c.accept(";");}
      else throw SyntaxError("unexpected rule "+name);
    }
    ensure(lines.length,"empty pattern program");
    return lines.join("\n");
  }
}

export function sliceProgram(tokens:Row,scope:RecordScope){
  ensure(scope.primitive("u8")&&scope.prelude("assert_eq")&&!scope.macro(["assert_eq"]),"unresolved prelude");
  return sliceItems(tokens);
}
export function sliceItems(tokens:Row){
  const m=new Program(),lines:Row=[],header:Row=[];
  const c=new MethodSyntax(tokens);
  let first=true;
  while(c.peek()!=="fn"){
    if(c.peek()?.startsWith("//")){
      (first?header:lines).push(c.take());
      continue;
    }
    first=false;
    if(c.accept("#","[")){
      if(c.accept("rustfmt","::","skip","]"))break;
      c.need("derive");
      const derives=parts(c.group("("));
      const required=new Set(["PartialEq","Debug","Clone"]);
      ensure(derives.every(d=>d.length===1&&required.delete(d[0]))&&!required.size,"unsupported derive");
      c.need("]","struct");
      const name=c.take(),unit=!c.accept("(","u8",")");c.need(";");
      lines.push(m.record(name,unit));
    }else{
      c.need("macro_rules","!");
      lines.push(m.define(c.take(),c.group("{")));
    }
  }
  c.need("fn","main","(",")");
  const body=m.body(c.group("{"),new Map());c.done();
  ensure([...m.checks,...m.repeats,...m.arrays.keys()].every(n=>m.used.has(n)),"unused macro");
  const aliases=[...m.rests].map(k=>"rest as "+k+"_");
  const names=[...m.bindings];
  ensure(names.every(n=>!m.rests.has(n.slice(0,-1))||!n.endsWith("_")),"ambiguous binding");
  const helpers=["$ref","array",...aliases,"macro_rules","struct","expr","ty","ident","tt","_","__",...names.map(n=>"bind as "+n),"ref","$let","$static","u8","assert_eq"];
  return [...header,'import { '+helpers.join(", ")+' } from "@rc2ts/slice";',"",...lines,"",
    "function main() {",indent(body),"}","","if (import.meta.main) main();",""].join("\n");
}

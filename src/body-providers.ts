// Validate the value side of a Rust type against the code we will import.
// A type-only declaration describes a borrowed input, but it cannot supply
// an associated function, a tuple constructor, or an enum payload factory.
import {groupEnd,rustTokens} from "./rust";
import {parts,close,type Row} from "./item-syntax";
import {ensure} from "./body-inputs";
import {ident,parameterId,type Term} from "./body-values";
import type {Case,FnItem,Shape} from "./body-declarations";

type Form="class"|"record"|"enum";
type Block={tokens:Row;start:number;stop:number;form:Form;derived?:boolean};
type Member={at:number;static:boolean};
export function exportsValue(ts:string,name:string){
  try{return new Bun.Transpiler({loader:"ts"}).scan(ts).exports.includes(name);}
  catch{return false;}
}

function parameters(row:Row,i:number){
  if(row[i]!=="<")return {next:i,args:[]};
  const next=close(row,i)+1;
  return {next,args:parts(row.slice(i+1,next-1)).map(v=>v.join(""))};
}
// Several older providers use a specialized ABI (e.g. an Items wrapper
// instead of a slice, with all regions erased). A matching export name
// alone does not make a free function callable by the typed emitter.
export function freeFunction(ts:string,fn:FnItem,types?:{args:Row;result:string}){
  const name=ident(fn.name),row=rustTokens(ts,false);
  const expected=fn.params.map(parameterId);
  for(let i=0;i<row.length;i++){
    if(["(","[","{"].includes(row[i])){i=groupEnd(row,i)-1;continue;}
    if(row[i]!=="export"||row[i+1]!=="function"||row[i+2]!==name)continue;
    const {next,args}=parameters(row,i+3);
    ensure(args.join(",")===expected.join(",")&&row[next]==="(","incompatible provider generics "+name);
    const end=groupEnd(row,next),params=parts(row.slice(next+1,end-1));
    ensure(params.length===fn.args.length&&params.every(p=>p[1]===":"&&p.length>2)&&
      (fn.result?row[end]===":":row[end]==="{"),"incompatible provider signature "+name);
    let body=end;
    if(fn.result){
      for(body++;body<row.length&&row[body]!=="{";body++){
        ensure(![";",",","="].includes(row[body]),"unverified function body "+name);
        if(["(","["].includes(row[body]))body=groupEnd(row,body)-1;
        if(row[body]==="<")body=close(row,body);
      }
    }
    if(types)ensure(params.every((p,i)=>p.slice(2).join("")===types.args[i]?.replace(/\s/g,""))&&
      row.slice(end+1,body).join("")===types.result.replace(/\s/g,""),"wrong exported types "+name);
    ensure(row[body]==="{"&&(!fn.result||groupEnd(row,body)>body+2),"missing function body "+name);
    return;
  }
  throw SyntaxError("missing free function "+name);
}
function definition(t:Term,ts:string,derive?:string):Block{
  const def=t.def;
  ensure(def&&(def.kind==="struct"||def.kind==="enum"),"expected data provider "+t.name);
  const name=ident(def.name),expected=def.params.map(parameterId);
  const row=rustTokens(ts,false);
  ensure(!row.includes("`"),"unchecked provider template "+name);
  let header=false;
  for(let i=0;i<row.length;i++){
    if(["(","[","{"].includes(row[i])){i=groupEnd(row,i)-1;continue;}
    if(row[i]!=="export"||row[i+2]!==name)continue;
    const kind=row[i+1],{next,args}=parameters(row,i+3);
    if(kind==="class"||kind==="type")
      ensure(args.join(",")===expected.join(","),"incorrect provider generics "+name);
    let start:number,form:Form,derived=false;
    if(kind==="class"&&def.kind==="struct"){
      form="class";start=next;
      if(derive&&row[start]==="extends"&&row[start+2]==="."&&row[start+3]===name){
        const alias=row[start+1];
        ensure(row.some((token,i)=>token==="import"&&row[i+1]==="*"&&row[i+2]==="as"&&
          row[i+3]===alias&&row[i+4]==="from"&&row[i+5]===JSON.stringify(derive)),"missing derive import "+name);
        start+=4;derived=true;
      }
    }else if(kind==="type"&&row[next]==="="){
      if(def.kind==="enum"){header=true;continue;}
      form="record";start=next+1;
    }else if(header&&kind==="const"&&row[next]==="="){
      form="enum";start=next+1;
    }else continue;
    ensure(row[start]==="{","unknown data provider "+name);
    if(form!=="record")ensure(exportsValue(ts,name),
      "missing runtime export "+name);
    return {tokens:row,start:start+1,stop:groupEnd(row,start)-1,form,derived};
  }
  throw SyntaxError("missing data provider "+name);
}
function member(block:Block,key:string):Member|undefined{
  const {tokens:r,start,stop,form}=block;
  for(let i=start;i<stop;i++){
    if(["(","[","{"].includes(r[i])){i=groupEnd(r,i)-1;continue;}
    if(r[i]!==key)continue;
    const isStatic=r[i-1]==="static";
    const prev=i-(isStatic?2:1);
    if(prev!==start-1&&(form==="enum"?r[prev]!==",":![";","}"].includes(r[prev])))continue;
    return {at:i,static:isStatic};
  }
}
function argsOf(block:Block,at:number){
  const r=block.tokens,i=parameters(r,at+1).next;
  ensure(r[i]==="(","unverified callable "+r[at]);
  const next=groupEnd(r,i);
  return {args:parts(r.slice(i+1,next-1)),next};
}
function fields(shape:Shape,rows:Row[],prefix=false){
  ensure(rows.length===shape.fields.length&&rows.every((r,i)=>{
    const n=shape.form==="tuple"?"_"+i:shape.fields[i].name;
    return (!prefix||r[0]==="public")&&r[+prefix]===n&&r[+prefix+1]===":"&&r.length>+prefix+2;
  }),"incorrect data provider fields");
}
function argumentsFor(block:Block,at:number,shape:Shape){
  const {args,next}=argsOf(block,at);
  if(shape.form==="tuple")fields(shape,args,block.form==="class");
  else{
    const a=args[0];
    ensure(args.length===1&&a[0]==="fields"&&a[1]===":"&&a[2]==="{"&&groupEnd(a,2)===a.length,
      "invalid constructor argument");
    fields(shape,parts(a.slice(3,-1)));
  }
  return next;
}

export function construction(t:Term,ts:string,variant?:Case):Form{
  const b=definition(t,ts),r=b.tokens,d=t.def!;
  if(variant){
    ensure(d.kind==="enum"&&d.cases.includes(variant)&&b.form==="enum","expected a payload enum "+t.name);
    const slot=member(b,variant.name);
    ensure(slot&&!slot.static,"missing enum variant "+variant.name);
    if(variant.form==="unit"){
      ensure(r[slot.at+1]===":","missing unit value "+variant.name);
    }else{
      const next=argumentsFor(b,slot.at,variant);
      ensure(r[next]===":"&&r[next+1]===ident(d.name)&&r[parameters(r,next+2).next]==="{",
        "missing enum constructor body "+variant.name);
    }
  }else{
    ensure(d.kind==="struct","expected struct "+t.name);
    if(b.form==="record"){
      ensure(d.form==="struct","no constructor value "+d.name);
      fields(d,parts(r.slice(b.start,b.stop)));
    }else{
      const slot=member(b,"constructor");
      if(d.form==="unit")ensure(!slot,"unexpected unit constructor "+t.name);
      else ensure(slot&&!slot.static&&r[argumentsFor(b,slot.at,d)]==="{","missing constructor "+t.name);
    }
  }
  return b.form;
}

export function associated(t:Term,ts:string,key:string,arity:number){
  return providerMethod(t,ts,key,arity,"static");
}
export function providerMethod(t:Term,ts:string,key:string,arity:number,mode:"static"|"instance"|"derived",derive?:string){
  const b=definition(t,ts,derive),slot=member(b,key);
  if(mode==="derived"){
    ensure(b.derived&&!slot,"missing or shadowed derived method "+t.name+"::"+key);
    return;
  }
  ensure(slot&&(b.form==="enum"&&mode==="static"||b.form==="class"&&slot.static===(mode==="static")),
    "missing "+mode+" method "+t.name+"::"+key);
  const {args,next}=argsOf(b,slot.at);
  ensure(args.length===arity,"incorrect static method arity "+key);
  const r=b.tokens;
  let i=next;
  if(r[i]===":"){
    for(i++;i<b.stop&&r[i]!=="{";i++){
      ensure(![";",","].includes(r[i]),"missing method body "+key);
      if(["(","["].includes(r[i]))i=groupEnd(r,i)-1;
      if(r[i]==="<")i=close(r,i);
    }
  }
  ensure(i<b.stop&&r[i]==="{","no implementation of "+key);
}

export function structuralRecord(ts:string,name:string,fields:ReadonlyMap<string,string>){
  const row=rustTokens(ts,false);
  for(let i=0;i<row.length;i++){
    if(["(","[","{"].includes(row[i])){i=groupEnd(row,i)-1;continue;}
    if(row[i]!=="export"||row[i+1]!=="interface"||row[i+2]!==name)continue;
    ensure(row[i+3]==="{","expected a non-generic interface "+name);
    const remaining=new Map(fields);
    for(const p of parts(row.slice(i+4,groupEnd(row,i+3)-1))){
      const expected=remaining.get(p[0]);
      ensure(expected&&p[1]===":"&&p.slice(2).join("")===expected.replace(/\s/g,""),"wrong field in provider "+name+"."+p[0]);
      remaining.delete(p[0]);
    }
    ensure(!remaining.size,"missing provider fields "+name);
    return;
  }
  throw SyntaxError("expected a structural provider "+name);
}

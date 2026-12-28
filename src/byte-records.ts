// Numeric record expressions, fallible tuple destructuring, borrowed
// inputs and scalar predicates used by coverage mapping.
import {implementationItems} from "./associated-impl-syntax";
import {ensure} from "./body-inputs";
import {BodyReader,type Expr,type Statement} from "./body-syntax";
import {coordinateInputs} from "./coordinate-inputs";
import {binding} from "./host-project";
import {functionHeader,parameter,parts,type Row} from "./item-syntax";
import {verifyEvent} from "./linked-schema";
import {members} from "./receiver-types";
import {stringToken} from "./record-code";
import {structure} from "./record-fields";
import type {Declaration,RecordIndex} from "./record-index";
import {shape} from "./record-repetitions";
import {groupEnd} from "./rust";

type Op={name:string;args:Row;result:string;items:Statement[];at:number;vis:boolean;method:boolean};
const prelude=["SourceMap","BytePos","Pos","SourceFile","Span","debug","LocalFileId","Option","u32","usize","Some","None","debug_assert","debug_assertions"];
const indent=(code:string)=>code.replace(/^./gm,c=>"    "+c);
function segment(v:Expr){
  ensure(v.kind==="path"&&!v.path.qualifier&&v.path.args.every(xs=>!xs.length),"unexpected path");
  return v.path.segments.join(".");
}
function string(token:string){
  const msg=stringToken(token);ensure(msg!==undefined,"expected string");return msg;
}
function dataType(row:Row,record:string):string{
  if(row.length===1&&[record,"LocalFileId","BytePos","Span","u32","usize"].includes(row[0]))return row[0];
  if(row[0]==="&"&&row.length===2&&["SourceMap","SourceFile"].includes(row[1]))return row[1];
  if(shape(row,"ffi::CoverageSpan"))return "ffi.CoverageSpan";
  if(row[0]==="Option"&&row[1]==="<"&&row.at(-1)===">")return "Option<"+dataType(row.slice(2,-1),record)+">";
  if(row[0]==="("&&groupEnd(row,0)===row.length){
    const pair=parts(row.slice(1,-1));
    ensure(pair.length===2,"not an ordered pair");
    return "["+pair.map(p=>dataType(p,record)).join(", ")+"]";
  }
  throw SyntaxError("unsupported coordinate type "+row.join(" "));
}
function params(rows:Row[],record:string){
  return rows.map(row=>{
    const p=parameter(row);
    ensure(p&&!p.mutable,"invalid parameter");
    return binding(p.name)+": "+dataType(p.type,record);
  });
}
function operation(d:Declaration,at:number,method:boolean,record:string):Op{
  const {row,start}=d,h=functionHeader(row,start);
  ensure(h&&!h.generics.length&&!h.predicates.length&&!d.attrs.length&&row[h.body]==="{"&&
    groupEnd(row,h.body)===row.length,"unsupported record operation");
  if(method)ensure(h.params[0]?.join("")==="&self","requires borrowed receiver");
  return {name:binding(h.name),args:params(h.params.slice(+method),record),result:dataType(h.result,record),
    items:new BodyReader(row.slice(h.body+1,-1)).read(),at:at+h.body+1,vis:!!d.vis,method};
}

class RecordBody {
  private readonly locals=new Set<string>();
  private cursor=0;
  private offset=0;
  constructor(private name:string,private fields:Row,private foreign:Row,private names:Set<string>,
              private notes:(end:number)=>Row,private ctx:RecordIndex){}
  private bind(k:string){
    binding(k);
    ensure(!this.names.has(k)&&!this.locals.has(k),"ambiguous binding "+k);
    this.locals.add(k);
    return k;
  }
  private parameter(arg:string){this.bind(arg.split(":")[0]);}
  private use(k:string){
    if(k==="self"&&this.locals.has(k))return "this";
    ensure(this.locals.has(k)||this.names.has(k),"unresolved variable "+k);
    return k;
  }
  private assertion(v:Extract<Expr,{kind:"macro"}>){
    const args=parts(v.input),last=args.pop();
    ensure(last?.length===1&&v.path.segments.length===1&&!v.path.qualifier,"unexpected diagnostic");
    const msg=string(last[0]);
    if(v.path.segments[0]==="debug_assert"){
      ensure(args.length===1&&args[0].join("")==="false","expected failure assertion");
      const key=/^([^{}]*)\{(\w+):\?\}([^{}]*)$/.exec(msg);
      ensure(key,"unsupported diagnostic arguments");
      const arg=this.use(key[2]);
      return `if (debug_assertions) debug_assert(false, ${JSON.stringify(key[1])} + JSON.stringify(${arg})${key[3]?" + "+JSON.stringify(key[3]):""})`;
    }
    ensure(v.path.segments[0]==="debug"&&args.length,"unsupported macro");
    verifyEvent(this.ctx.scope,"debug",v.input);
    const fields=args.map(p=>{
      ensure(p[0]==="?"&&p.length===2,"expected debug binding");
      return this.use(p[1]);
    });
    return `debug(${JSON.stringify(msg)})?.({ ${fields.join(", ")} })`;
  }
  private expr(v:Expr):string{
    const expr=(e:Expr)=>this.expr(e);
    switch(v.kind){
      case "path":return this.use(segment(v));
      case "literal":
        ensure(/^(?:false|true|[0-9]+)$/.test(v.token),"unexpected literal");
        return v.token;
      case "group":return "("+expr(v.inner)+")";
      case "field":
        ensure(!v.types.length&&v.key==="name","unsupported field");
        return expr(v.base)+"."+v.key;
      case "index":
        // A preceding lookup_line tests the same table and produces a valid index.
        ensure(v.base.kind==="call"&&v.base.callee.kind==="field"&&v.base.callee.key==="lines"&&v.index.kind==="path",
          "expected a line index");
        return expr(v.base)+".at("+expr(v.index)+")!";
      case "unary":
        ensure(v.op==="&","unexpected unary operator");return expr(v.value);
      case "cast":
        ensure(v.target.join("")==="u32","expected u32 cast");
        return expr(v.value)+" >>> 0";
      case "tuple":case "array":
        ensure(!v.count&&v.items.length,"unexpected aggregate");
        return "["+v.items.map(expr).join(", ")+"]";
      case "call":{
        const c=v.callee;
        if(c.kind==="field"){
          const {base,key,types}=c;
          ensure(!types.length,"unexpected method generic arguments");
          if(key==="to_usize"&&!v.args.length)return "Pos.to_usize("+expr(base)+")";
          if(key==="all"&&base.kind==="call"&&base.callee.kind==="field"&&base.callee.key==="into_iter"){
            const test=v.args[0];
            ensure(v.args.length===1&&!base.args.length&&!base.callee.types.length&&base.callee.base.kind==="array"&&
              test.kind==="closure"&&!test.move&&!test.result&&test.params.length===1&&test.params[0].length===1,
              "expected immediate array predicate");
            const k=this.bind(test.params[0][0]),predicate=expr(test.body);this.locals.delete(k);
            return expr(base.callee.base)+".every("+k+" => "+predicate+")";
          }
          const arity=new Map([["is_empty",0],["lo",0],["hi",0],["lines",0],["as_u32",0],
            ["relative_position",1],["lookup_line",1],["doctest_offset_line",2]]);
          ensure(arity.get(key)===v.args.length,"unexpected method "+key);
          return expr(base)+"."+key+"("+v.args.map(expr).join(", ")+")";
        }
        ensure(v.callee.kind==="path","unexpected callee");
        const args=v.args.map(expr);
        if(segment(c)==="Some"&&v.args.length===1&&v.args[0].kind==="tuple")
          return "Some("+args[0]+" as [usize, usize])";
        return expr(c)+"("+args.join(", ")+")";
      }
      case "binary":{
        if(v.lhs.kind==="tuple"&&v.rhs.kind==="tuple"){
          ensure(v.op==="<="&&[v.lhs,v.rhs].every(t=>t.items.length===2&&t.items.every(i=>i.kind==="path")),
            "unsupported tuple order");
          const [x,y]=v.lhs.items.map(expr),[a,b]=v.rhs.items.map(expr);
          return `(${x} < ${a} || (${x} === ${a} && ${y} <= ${b}))`;
        }
        ensure(["+","-","<","<=","==","!=","&","<<","&&","||","="].includes(v.op),"unexpected operator "+v.op);
        return expr(v.lhs)+" "+v.op+" "+expr(v.rhs);
      }
      case "struct":{
        const foreign=v.path.segments.join(".")==="ffi.CoverageSpan",names=foreign?this.foreign:this.fields;
        ensure((foreign||v.path.segments.join(".")===this.name)&&!v.path.qualifier&&v.path.args.every(a=>!a.length)&&
          !v.defaults&&!v.base&&v.fields.length===names.length&&v.fields.every((f,i)=>f.name===names[i]&&!f.attrs.length),
          "incompatible record shape");
        const args=v.fields.map(f=>f.value?expr(f.value):this.use(f.name));
        if(foreign)return "{ "+args.map((v,i)=>v===names[i]?v:names[i]+": "+v).join(", ")+" }";
        return "new "+this.name+"(\n"+indent(args.join(",\n"))+",\n)";
      }
      case "jump":
        ensure(!v.label&&v.op==="return"&&v.value,"unsupported jump");return "return "+expr(v.value);
      case "macro":return this.assertion(v);
    }
    throw SyntaxError("unexpected coordinate expression "+v.kind);
  }
  private block(items:Statement[],tail:boolean):string{
    const out:Row=[],before=new Set(this.locals);
    for(const [i,st] of items.entries()){
      ensure(!st.attrs.length&&st.kind!=="item"&&st.value,"unexpected local declaration");
      out.push(...this.notes(this.offset+st.at+1));
      const v=st.value;
      if(st.kind==="let"){
        const p=st.pattern;
        ensure(!st.annotation&&!st.otherwise,"unsupported binding");
        if(v.kind==="closure"){
          ensure(p.length===1&&v.body.kind==="block"&&v.result&&!v.move&&!v.body.modifier&&!v.body.label,"expected typed closure");
          const args=params(v.params,this.name),result=dataType(v.result,this.name);
          for(const a of args)this.parameter(a);
          const body=this.block(v.body.statements,true);
          for(const a of args)this.locals.delete(a.split(":")[0]);
          out.push(`let ${this.bind(p[0])} = (${args.join(", ")}): ${result} => {\n${indent(body)}\n};`);
          continue;
        }
        const fallible=v.kind==="try",rhs=this.expr(fallible?v.value:v);
        if(p[0]==="("&&groupEnd(p,0)===p.length){
          const names=parts(p.slice(1,-1)).map(e=>{
            const x=+(e[0]==="mut");ensure(e.length===x+1,"unsupported tuple pattern");return this.bind(e[x]);
          });
          ensure(names.length===2,"expected pair");
          let value=rhs;
          if(fallible){
            value="$pair"+this.cursor++;
            out.push(`let ${value} = ${rhs};`,`if (${value} === None) return None;`);
          }
          out.push(`let [${names.join(", ")}] = ${value};`);
        }else if(p.at(-1)==="}"){
          const start=+(p[0]==="&");
          ensure((p[start]===this.name||start&&p[start]==="Self"&&rhs==="this")&&p[start+1]==="{"&&
            groupEnd(p,start+1)===p.length&&!fallible,"unsupported record pattern");
          const names=parts(p.slice(start+2,-1)).map(t=>{
            ensure(t.length===1&&this.fields.includes(t[0]),"unexpected pattern field");return this.bind(t[0]);
          });
          ensure(names.length===this.fields.length,"incomplete pattern");
          out.push(`let { ${names.join(", ")} } = ${rhs};`);
        }else{
          ensure(p.length===1,"expected local binding");
          const k=this.bind(p[0]);
          out.push(`let ${k} = ${rhs};`);
          if(fallible)out.push(`if (${k} === None) return None;`);
        }
        continue;
      }
      const ret=tail&&!st.semi&&i===items.length-1;
      if(v.kind==="if"){
        const branch=(arm:Expr)=>{
          ensure(arm.kind==="block"&&!arm.label&&!arm.modifier,"expected block");
          return "{\n"+indent(this.block(arm.statements,ret))+"\n}";
        };
        ensure(!ret||v.no,"missing else");
        out.push("if ("+this.expr(v.test)+") "+branch(v.yes)+(v.no?" else "+branch(v.no):""));
      }else{
        const value=this.expr(v);
        if(value)out.push((ret&&v.kind!=="jump"?"return ":"")+value+";");
      }
    }
    for(const k of this.locals)if(!before.has(k))this.locals.delete(k);
    return out.join("\n");
  }
  render(op:Op){
    this.locals.clear();this.offset=op.at;this.cursor=0;
    if(op.method)this.locals.add("self");
    for(const arg of op.args)this.parameter(arg);
    const keyword=op.method?(op.vis?"public ":"private "):op.vis?"export function ":"function ";
    return keyword+op.name+"("+op.args.join(", ")+"): "+op.result+" {\n"+indent(this.block(op.items,true))+"\n}";
  }
}

export function byteRecords(tokens:Row,ctx:RecordIndex,assertions:boolean){
  const p=implementationItems(tokens,["struct","impl","fn"]);
  ensure(p&&p.items[0]?.kind==="struct"&&p.items[1]?.kind==="impl","expected numeric record");
  const required=new Set(["SourceMap","BytePos","Pos","SourceFile","Span","debug","ffi","LocalFileId"]);
  for(const u of p.groups.flat()){
    ensure(!u.glob&&u.local===u.path.at(-1)&&required.delete(u.local),"unsupported record import");
    const path=u.local==="ffi"?[...u.path,"CoverageSpan"]:u.path;
    const ref=u.local==="ffi"?["ffi","CoverageSpan"]:[u.local];
    const dep=ctx.scope.find(path),local=ctx.scope.find(ref);
    ensure(dep&&local&&dep.owner===local.owner&&dep.name===local.name,"mismatched imported type "+u.local);
  }
  ensure(!required.size,"missing record input");
  const [record,impl,...rest]=p.items,definition=record.d,membersByName=structure(definition);
  ensure(membersByName?.size&&definition.vis&&definition.attrs.every(a=>shape(a,"derive(Clone,Copy,Debug)")),
    "expected plain record");
  const name=binding(definition.row[definition.start+1]);
  const fields=Array.from(membersByName.values(),f=>{
    ensure(f.vis===definition.vis&&f.type.join("")==="u32"&&!f.initial,"expected visible u32");
    return binding(f.name);
  });
  ensure(impl.d.row[0]==="impl"&&impl.d.row[1]===name&&impl.d.row[2]==="{","unexpected receiver");
  let at=impl.at+3;
  const methods=Array.from(members(impl.d.row,2),d=>{
    const op=operation(d,at,true,name);at+=d.row.length;return op;
  });
  const functions=rest.map(i=>operation(i.d,i.at,false,name));
  const names=[...prelude,name,"ffi","JSON",...functions.map(f=>f.name)];
  ensure(new Set(names).size===names.length&&new Set([...fields,...methods.map(m=>m.name)]).size===fields.length+methods.length,
    "duplicate numeric binding");
  const inputs=coordinateInputs(ctx,assertions),code=new RecordBody(name,fields,inputs.ffi,new Set(names),p.notes,ctx);
  const header=p.notes(1),out=[...p.notes(record.at+1),"export class "+name+" {","    constructor("];
  let fieldAt=record.at+definition.start+3;
  for(const field of fields){
    out.push(...p.notes(fieldAt+1).map(c=>"        "+c),"        public "+field+": u32,");
    fieldAt=record.at+definition.row.indexOf(",",fieldAt-record.at)+1;
  }
  out.push("    ) {}");
  for(const op of methods)out.push(...p.notes(op.at).map(c=>"    "+c),indent(code.render(op)));
  out.push("}","");
  for(const op of functions)out.push(...p.notes(op.at),code.render(op),"");
  const [path,ffi]=inputs.provide();
  return [...header,'import { '+prelude.join(", ")+' } from "'+path+'";','import type * as ffi from "'+ffi+'";',"",...out,...p.notes(Infinity)].join("\n");
}

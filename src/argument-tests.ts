import {basename,dirname} from "node:path";
import {argumentName,argumentRecord,ffiUse,verify} from "./argument-record";
import {ident,literal} from "./byte-scans";
import {sameBinding} from "./input-shapes";
import {parts,type Row} from "./item-syntax";
import {MethodSyntax} from "./method-syntax";
import {indent,stringToken} from "./record-code";
import {memberName} from "./record-fields";
import type {RecordBinding,RecordScope} from "./record-index";
import {shape} from "./record-repetitions";
import {checkSimilarity} from "./similarity";
import {functionComments} from "./split-record";
import {readDirective,type Directives,type ResolveUse} from "./use";

function string(token:string){
  const value=stringToken(token);
  verify(value!==undefined);return JSON.stringify(value);
}

function adapter(f:RecordBinding,b:RecordBinding,caller:RecordScope,spec:string){
  const scope=f.owner,fn=scope.source().items.get(f.name);
  const imported=scope.source().uses.find(r=>shape(r,"use super::@module::@record;",{record:b.name}));
  verify(fn&&!fn.start&&caller.accessible(scope,fn.vis)&&scope.local&&scope.prelude("AsRef")&&scope.prelude("IntoIterator")&&
    scope.prelude("ToOwned")&&sameBinding(scope.find([b.name]),b)&&imported&&sameBinding(scope.find(["super",imported[3],b.name]),b));
  const row=fn.row,start=row.indexOf("{"),h=shape(row.slice(0,start),
    "fn @id(@dest:&mut @record,@args:impl IntoIterator<Item:AsRef<OsStr>>)",{id:f.name,record:b.name});
  verify(h&&argumentName(h.dest)!==argumentName(h.args));
  const {dest,args}=h;
  const {docs,notes}=functionComments(scope,row),input=new MethodSyntax(row.slice(start+1)),locals=new Set([h.dest,h.args]);
  let append="";
  function bind(){
    const id=argumentName(ident(input));verify(!locals.has(id));locals.add(id);return id;
  }
  function block(loop:string,owned:Set<string>,level:number):string{
    const lines:Row=[];
    verify(level<32);
    const declared:Row=[];
    while(input.peek()!=="}"){
      const at=row.length-input.rest().length;
      if(notes.has(at)){lines.push(...notes.get(at)!);notes.delete(at);}
      if(input.accept("for")){
        verify(!loop);
        const item=bind();input.need("in",args,"{");
        lines.push("for (const "+item+" of "+args+") "+block(item,new Set(owned),level+1));
        locals.delete(item);
      }else if(input.accept("if")){
        const lhs=ident(input);
        let cond:string;
        if(lhs===loop){
          input.need(".","as_ref","(",")",".","as_encoded_bytes","(",")",".","contains","(","&");
          // ASCII byte membership is identical on a UTF-8 string. Avoid
          // allocating an encoded copy of every argument on this path.
          cond="OsStr.as_ref("+lhs+").to_owned().includes("+literal(input.take(),true)+")";
          input.need(")");
        }else{
          verify(owned.has(lhs));
          const op=input.accept("!=")?"!==":"===";
          if(op==="===")input.need("==");
          input.need("OsStr","::","new","(");
          cond=lhs+" "+op+" OsStr.new("+string(input.take())+")";input.need(")");
        }
        input.need("{");
        const yes=block(loop,new Set(owned),level+1);
        const no=input.accept("else","{")?" else "+block(loop,new Set(owned),level+1):"";
        lines.push("if ("+cond+") "+yes+no);
      }else{
        const init=input.accept("let","mut");
        const id=init?bind():ident(input);
        if(init||owned.has(id)&&input.peek()==="="){
          input.need("=","OsString","::","from","(");
          lines.push((init?"let ":"")+id+" = OsString.from("+string(input.take())+");");
          if(init){declared.push(id);owned.add(id);}
        }else{
          input.need(".");
          const method=memberName(input.take());input.need("(");
          const arg=input.take(),value=arg===loop||owned.has(arg)?arg:string(arg);
          if(id===dest){
            verify(!append||append===method);append=method;
            lines.push(id+"."+method+"("+value+");");
          }else{
            verify(owned.has(id)&&method==="push"&&id!==arg);
            lines.push(id+" += "+value+";");
          }
        }
        input.need(")",";");
      }
    }
    input.need("}");
    for(const id of declared)locals.delete(id);
    return "{\n"+indent(lines.join("\n"))+"\n}";
  }
  const body=block("",new Set(),0);
  input.done();verify(!notes.size&&append);
  const ts=['import { OsStr, OsString, AsRef, IntoIterator } from "@rc2ts/host";',
    "import { "+b.name+" } from "+JSON.stringify(spec)+";","",...docs,
    "export function "+f.name+"("+h.dest+": "+b.name+", "+h.args+": IntoIterator<AsRef<OsStr>>) "+body,""].join("\n");
  checkSimilarity(scope.id+" arguments",[...ffiUse(scope),...imported,...row].join(" "),ts);
  return {ts,append};
}

export function argumentTests(tokens:Row,resolver:ResolveUse){
  if(!resolver.recordIndex||!tokens.includes("OsStr")||!tokens.includes("assert_eq")||!tokens.includes("mut"))return;
  const row=tokens.filter(t=>!t.startsWith("//")),d:Directives={uses:[],modules:[]};
  if(row[0]!=="use")return;
  const end=readDirective(row,0,d),u=d.uses[0];
  if(d.uses.length!==1||u.vis||!u.glob||u.path.join("")!=="super")return;
  const ctx=resolver.recordIndex(),s=ctx.scope,c=new MethodSyntax(row.slice(end));
  verify(resolver.standardPrelude?.([],["assert_eq","test"],[u])&&s.find(["OsStr"])?.external==="std::ffi::os_str::OsStr");
  const seen=new Set<string>(),tests:Row=[];
  let record="",ctor="",getter="",fn="";
  while(c.peek()){
    c.need("#","[","test","]","fn");const name=argumentName(ident(c));
    verify(!seen.has(name));seen.add(name);
    c.need("(",")","{","let","mut");const id=argumentName(ident(c));c.need("=");
    const ty=argumentName(ident(c));c.need("::");const create=memberName(c.take());c.need("(");
    const program=string(c.take());c.need(")",";");
    const call=argumentName(ident(c));c.need("(","&","mut",id,",","&");
    const args=parts(c.group("[")).map(p=>{verify(p.length===1);return string(p[0]);});
    c.accept(",");c.need(")",";","assert_eq","!","(",id,".");
    const read=memberName(c.take());c.need("(",")",",");
    const expected=parts(c.group("[")).map(p=>{
      verify(p.length===6&&p.slice(0,4).join("")==="OsStr::new("&&p[5]===")");
      return "OsStr.new("+string(p[4])+"),";
    });
    c.accept(",");c.need(")",";","}");
    verify(new Set([ty,id,call]).size===3&&(!record||record===ty&&ctor===create&&getter===read&&fn===call));
    record=ty;ctor=create;getter=read;fn=call;
    tests.push(["export function "+name+"() {","    const "+id+" = "+record+"."+ctor+"("+program+");",
      "    "+fn+"("+id+", ["+args.join(", ")+"]);",
      "    assert(Bun.deepEquals("+id+"."+getter+"(), [",indent(indent(expected.join("\n"))),"    ], true));","}"].join("\n"));
  }
  const b=s.find([record]),f=s.find([fn]);
  verify(b?.kind==="struct"&&f?.kind==="fn"&&b.name===record&&f.name===fn&&!seen.has(record)&&!seen.has(fn)&&
    sameBinding(s.find(["super",record]),b)&&sameBinding(s.find(["super",fn]),f)&&
    dirname(f.owner.file)===dirname(b.owner.file)&&!b.owner.directory()&&!f.owner.directory()&&b.owner!==f.owner);
  const {ts,append}=adapter(f,b,s,"./"+basename(b.owner.file,".rs")+".args");
  const buf=argumentRecord(b,f.owner,ctor,append,getter);
  ctx.provide(b.owner,"args",buf);ctx.provide(f.owner,"args",ts);
  return [...tokens.filter(t=>t.startsWith("//")),
    "import { "+record+" } from "+JSON.stringify(ctx.relative(b.owner,"args"))+";",
    "import { "+fn+" } from "+JSON.stringify(ctx.relative(f.owner,"args"))+";",
    'import { OsStr, assert } from "@rc2ts/host";',"",tests.join("\n\n"),"",
    "if (import.meta.main) {",indent([...seen].map(n=>n+"();").join("\n")),"}",""].join("\n");
}

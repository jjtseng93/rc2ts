import {implementationItems} from "./associated-impl-syntax";
import {outside,parts,type Row} from "./item-syntax";
import {method} from "./receiver-types";
import {indent} from "./record-code";
import type {RecordScope} from "./record-index";
import {shape} from "./record-repetitions";
import {groupEnd} from "./rust";
import {Commands} from "./script-commands";
import {literal,check,type Locals} from "./script-expressions";
import {need} from "./traversal-model";

class Statements extends Commands{
  constructor(scope:RecordScope,readonly notes:(end:number)=>Row){super(scope);}
  block(r:Row,vars:Locals,offset:number,loop=false,tail=true):string{
    let returns=false;
    const out:Row=[];
    const child=(i:number,names:Locals,inside=loop,prefix="")=>{
      need(r[i]==="{","expected statement block");
      const end=groupEnd(r,i);
      const body=this.block(r.slice(i+1,end-1),names,offset+i+1,inside,false);
      return {code:"{\n"+indent(prefix+body)+"\n}",end};
    };
    const branch=(i:number):{code:string;end:number}=>{
      const at=outside(r,"{",i+1),expr=r.slice(i+1,at),names=new Map(vars);
      let cond:string,prefix="";
      if(expr[0]==="let"){
        this.prelude("Some");
        const p=shape(expr.slice(0,6),"let Some(@index)=");
        need(p,"unsupported let pattern");
        const name=this.name(p.index,names);
        names.set(name,{kind:"usize"});
        prefix="let "+name+": number;\n";
        cond="("+name+" = "+check(this.expr(expr.slice(6),vars),"option")+") >= 0";
      }else cond=check(this.expr(expr,vars),"bool");
      const first=child(at,names);
      let code="if ("+cond+") "+first.code,end=first.end;
      if(r[end]==="else"){
        const other=r[end+1]==="if"?branch(end+1):child(end+1,new Map(vars));
        code+=" else "+other.code;end=other.end;
      }
      if(prefix)code="{\n"+indent(prefix+code)+"\n}";
      return {code,end};
    };
    for(let i=0;i<r.length;){
      out.push(...this.notes(offset+i+1));
      if(r[i]==="if"){
        const b=branch(i);out.push(b.code);i=b.end;continue;
      }
      if(r[i]==="for"){
        const at=outside(r,"{",i+1),names=new Map(vars);
        const pat=outside(r,"in",i+1),input=r.slice(pat+1,at);
        const pair=shape(r.slice(i+1,pat),"(@index,@line)");
        if(pair){
          const index=this.name(pair.index,names);
          names.set(index,{kind:"usize"});
          const line=this.name(pair.line,names);
          names.set(line,{kind:"text"});
          const b=child(at,names,true,"const "+line+" = $split.next();\nif ("+line+" === null) break;\n");
          out.push("{",indent("const $split = "+this.enumerate(input,vars)+";\nfor (let "+index+" = 0;; "+index+"++) "+b.code),"}");
          i=b.end;continue;
        }
        need(pat===i+2,"unsupported script loop");
        const id=this.name(r[i+1],names),source=this.expr(input,vars);
        check(source,"lines","split","paths");
        names.set(id,{kind:source.kind==="paths"?"path":source.kind==="lines"?"slice":"bytes"});
        const it=source.kind==="lines"?"$lines":"$split";
        const b=child(at,names,true,source.kind==="paths"?"":"const "+id+" = "+it+".next();\nif ("+id+" === null) break;\n");
        out.push("for (const "+(source.kind==="paths"?id+" of "+source.code:it+" = "+source.code+";;")+") "+b.code);
        i=b.end;continue;
      }
      const end=outside(r,";",i),s=r.slice(i,end);
      if(end===r.length){
        need(tail&&this.current!=="never","unexpected script tail");
        returns=true;
        if(this.current==="main"){
          need(shape(s,"Ok(())"),"unsupported script result");
          this.prelude("Ok");out.push("return;");
        }else out.push("return "+check(this.expr(s,vars),this.current==="predicate"?"bool":"result")+";");
      }else if(s[0]==="let"||s[0]==="const"){
        const mut=s[1]==="mut",k=mut?2:1,id=this.name(s[k],vars),eq=outside(s,"=");
        need(s[0]==="let"?eq===k+1:!mut&&s.slice(2,eq).join("")===":&str"&&this.scope.primitive("str"),"unsupported script binding");
        const v=this.expr(s.slice(eq+1),vars);
        if(s[0]==="const")check(v,"text");
        else check(v,"slice","text","file","usize","bool","output","paths","bytes");
        vars.set(id,{kind:v.kind,mutable:mut});
        if(v.kind==="output"){
          need(!mut&&s[eq+1]==="Command","unsupported output move");
          out.push("const $"+id+" = "+v.code+";","if (!$"+id+".ok) return Err($"+id+".error);","const "+id+" = $"+id+".output;");
        }else if(v.kind==="paths"&&v.code==="[]")out.push("const "+id+": Vec<PathBuf> = [];");
        else out.push((mut&&v.kind!=="file"?"let ":"const ")+id+" = "+v.code+";");
        // The remainder of the lexical scope owns the descriptor. Close
        // in reverse order on normal exit, early return and propagated Err.
        if(v.kind==="file"){
          need(s.at(-1)==="?","unsupported move of File");
          const body=this.block(r.slice(end+1),vars,offset+end+1,loop,tail);
          out.push("try {",indent(body),"} finally { await "+id+".close(); }");
          return out.join("\n");
        }
      }else if(s[0]==="return"&&this.current==="paths"){
        out.push("return "+check(this.expr(s.slice(1),vars),"result")+";");
      }else if(s[1]==="+"&&s[2]==="="){
        const l=vars.get(s[0]);
        need(l?.mutable&&l.kind==="usize","invalid counter");
        out.push(s[0]+" += "+check(this.expr(s.slice(3),vars),"usize")+";");
      }else if(s[1]==="="){
        const l=vars.get(s[0]);
        need(l?.mutable&&["text","slice","bool","usize"].includes(l.kind),"immutable assignment");
        out.push(s[0]+" = "+check(this.expr(s.slice(2),vars),l.kind)+";");
      }else if(s.length===1&&s[0]==="continue"&&loop)out.push("continue;");
      else {
        const stmt=this.expr(s,vars);
        if(stmt.kind==="never"&&end===r.length-1)returns=true;
        out.push((stmt.kind==="never"&&this.current==="never"?"return ":"")+check(stmt,"unit","never")+";");
      }
      i=end+1;
    }
    need(!tail||returns,"missing script return");
    out.push(...this.notes(offset+r.length+1));
    return out.join("\n");
  }
}

export function scriptProgram(tokens:Row,scope:RecordScope,binary:boolean){
  const m=implementationItems(tokens,["fn","const"],false);
  if(!m||!m.items.length)return;
  const body=new Statements(scope,m.notes);
  for(const u of m.groups.flat()){
    need(!u.glob,"unsupported script glob");
    body.bind(u.path,u.local);
  }
  const output:Row=[],globals:Locals=new Map();
  need(!binary||m.items.length===1,"unsupported script module");
  for(const {kind,d,at} of m.items){
    if(!binary&&kind==="const"){
      const r=d.row;
      need(shape(r.slice(0,11),"const @id:&[&str]=&[")&&groupEnd(r,10)===r.length-1&&scope.primitive("str"),"expected str slice constant");
      const name=body.name(r[1],globals);
      const args=parts(r.slice(11,-2),true).map(a=>{need(a.length===1,"nonliteral str");return literal(a[0]);});
      globals.set(name,{kind:"strings"});
      output.push(...body.notes(at+1),"const "+name+" = ["+args.join(", ")+"];");
      continue;
    }
    const fn=method(d);
    need(fn?.body&&!fn.receiver&&!fn.predicates.length&&!fn.generics.length&&!d.attrs.length,"unsupported script header");
    if(!binary){
      const vars=new Map(globals),name=body.name(fn.name,vars);
      let signature="";
      if(shape(fn.result,"bool")&&fn.params.length===1&&scope.primitive("bool")&&shape(fn.params[0].type,"&Path")){
        const id=body.name(fn.params[0].name,vars);
        body.require("Path");vars.set(id,{kind:"path"});
        body.current="predicate";signature=id+": Path): boolean";
      }else if(!fn.params.length&&shape(fn.result,"Result<Vec<PathBuf>,String>")){
        body.require("PathBuf");
        for(const id of ["Result","Vec","String","Ok","Err"]){body.prelude(id);body.imports.add(id==="Result"?"type Result":id);}
        body.current="paths";signature="): Result<Vec<PathBuf>, String>";
      }else{
        need(!fn.params.length&&shape(fn.result,"!"),"unsupported script function");
        body.current="never";signature="): never";
      }
      body.functions.set(name,body.current);
      output.push(...m.notes(at+1));
      const code=body.block(fn.body,vars,at+d.row.length-fn.body.length-1);
      output.push((d.vis?"export ":"")+"function "+name+"("+signature+" {",indent(code),"}");
      continue;
    }
    need(!d.vis&&fn.name==="main"&&!fn.params.length&&shape(fn.result,"Result<(),Box<dyn std::error::Error>>"),"unsupported script signature");
    body.prelude("Result");body.prelude("Box");
    need(["std::error::Error","core::error::Error"].includes(body.external(["std","error","Error"])),"unsupported error type");
    need(shape(fn.body.slice(-5),"Ok(())"),"expected successful script tail");
    output.push(...m.notes(at+1),"async function main(): Promise<void> {",indent(body.block(fn.body,new Map(),at+d.row.length-fn.body.length-1)),"}");
  }
  output.push(...m.notes(Infinity));
  if(binary)output.push("try { await main(); } catch ($error) { std.report(String($error)); }");
  output.unshift('import { '+[...body.imports].join(", ")+' } from "@rc2ts/host";');
  return output.join("\n")+"\n";
}

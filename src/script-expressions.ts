// A closed set of host operations on typed values. Unknown members, shadowed
// paths and unsupported ownership transfers reject the whole script.
import {outside,parts,type Row} from "./item-syntax";
import {stringToken} from "./record-code";
import {pathAt,typeName} from "./record-fields";
import type {RecordScope} from "./record-index";
import {shape} from "./record-repetitions";
import {groupEnd} from "./rust";
import {need} from "./traversal-model";

export type Kind="text"|"bool"|"usize"|"slice"|"option"|"lines"|"bytes"|"options"|"file"|"unit"|"never"|"result"|"strings"|"paths"|"path"|"split"|"output";
export type Local={kind:Kind;mutable?:boolean};
export type Locals=Map<string,Local>;
export const val=(kind:Kind,code:string)=>({kind,code});
export type Value=ReturnType<typeof val>;
export function check(v:Value,...kinds:Kind[]){
  need(kinds.includes(v.kind),"unexpected script value "+v.kind);
  return v.code;
}
export function literal(s:string){
  const t=stringToken(s);
  need(t!==undefined,"expected string literal");
  return JSON.stringify(t);
}
export class Expressions{
  writes=false;
  constructor(readonly scope:RecordScope){}
  external(path:Row){
    const value=this.scope.find(path)?.external;
    need(value,"unresolved script import "+path.join("::"));
    return value;
  }
  name(name:string,vars:Locals){
    need(!vars.has(name)&&!["std","String","console","Promise","await"].includes(name),"duplicate script name");
    return typeName(name);
  }
  prelude(name:string){need(this.scope.prelude(name),"shadowed prelude "+name);}
  expr(r:Row,vars:Locals):Value{
    need(r.length,"missing script expression");
    const sub=(s:Row,...kinds:Kind[])=>check(this.expr(s,vars),...kinds);
    for(const op of ["||","&&","==","+"]){
      const i=outside(r,op);
      if(i===r.length)continue;
      const lhs=this.expr(r.slice(0,i),vars),rhs=this.expr(r.slice(i+1),vars);
      if(op==="==")check(lhs,"bool","usize","text");
      else check(lhs,op==="+"?"usize":"bool");
      return val(op==="+"?"usize":"bool",lhs.code+" "+(op==="=="?"===":op)+" "+check(rhs,lhs.kind));
    }
    if(r[0]==="!")return val("bool","!"+sub(r.slice(1),"bool"));
    if(r.length===1){
      const local=vars.get(r[0]);
      if(local)return val(local.kind,r[0]);
      if(["true","false"].includes(r[0]))return val("bool",r[0]);
      if(/^(0|[1-9]\d{0,8})$/.test(r[0]))return val("usize",r[0]);
      return val("text",literal(r[0]));
    }
    if(r[0]==="&"){
      if(r.length===3&&r[1]==="*"&&/^b"[\x00-\x7f]*"$/.test(r[2])&&!r[2].includes("\\x"))
        return val("bytes","std.bytes("+literal(r[2].slice(1))+")");
      if(r[2]==="["&&groupEnd(r,2)===r.length){
        const id=sub([r[1]],"slice"),range=r.slice(3,-1),cut=outside(range,"..");
        need(cut<range.length,"expected str range");
        const start=cut?sub(range.slice(0,cut),"usize"):"0";
        const end=cut+1<range.length?", "+sub(range.slice(cut+1),"usize"):"";
        return val("slice",id+".slice("+start+end+")");
      }
      return val("text",sub(r.slice(1),"text"));
    }
    if(r[1]==="!"&&r[2]==="("&&groupEnd(r,2)===r.length){
      this.prelude(r[0]);
      need(r[0]==="println"&&r.length===5&&!/[{}]/.test(literal(r[3])),"unsupported script macro");
      return val("unit","console.log("+literal(r[3])+")");
    }
    // Resolve all static paths against the source module before considering
    // methods. An inherent method is looked up on the resolved nominal type.
    const dot=Math.min(outside(r,"."),outside(r,"?")),head=r.slice(0,dot);
    const enabled=new Set<string>();
    let v:Value;
    if(head.length===1)v=this.expr(head,vars);
    else{
      const {path,end}=pathAt(head);
      need(head[end]==="("&&groupEnd(head,end)===head.length&&!vars.has(path[0]),"unsupported script call");
      const args=parts(head.slice(end+1,-1),true);
      if(path.at(-1)==="new"&&this.external(path.slice(0,-1))==="std::fs::OpenOptions"&&!args.length)
        v=val("options","std.fs.OpenOptions.new()");
      else{
        const ext=this.external(path);
        need(args.length===1,"expected unary host call");
        if(ext==="std::env::var"&&r.slice(dot).join("")===".unwrap()")
          return val("text","std.env.var("+sub(args[0],"text")+")");
        if(ext==="std::process::exit"&&dot===r.length)return val("never","std.process.exit("+sub(args[0],"usize")+")");
        need(ext==="std::fs::read_to_string","unsupported host function "+ext);
        const pathArg=sub(args[0],"text"),tail=r.slice(dot);
        if(tail.join("")==="?")return val("slice","new std.Slice(await std.fs.read_to_string("+pathArg+"))");
        need(tail.slice(0,3).join("")===".map_err("&&groupEnd(tail,2)===tail.length-1&&tail.at(-1)==="?","expected propagated read");
        const cb=tail.slice(3,-2);
        need(shape(cb.slice(0,6),"|@err|format!(")&&shape(cb.slice(7),",@err)",{err:cb[1]}),"unsupported error mapping");
        this.prelude("format");
        const msg=literal(cb[6]),arg=this.name(cb[1],vars);
        need(!/[{}]/.test(msg.replace("{}",""))&&msg.includes("{}"),"unsupported error format");
        return val("slice","new std.Slice(await std.fs.read_to_string("+pathArg+", "+arg+" => "+msg+".replace(\"{}\", () => "+arg+")))");
      }
    }
    for(let i=dot;i<r.length;){
      need(r[i]==="."&&r[i+2]==="(","expected method call");
      const name=r[i+1],end=groupEnd(r,i+2),args=parts(r.slice(i+3,end-1),true);
      need(args.length<=1,"unexpected method arguments");
      const a=args[0],s=v.code;
      if(v.kind==="text"&&name==="is_empty"&&!a)v=val("bool","("+s+' === "")');
      else if(v.kind==="text"&&name==="len"&&!a)v=val("usize","std.len("+s+")");
      else if(v.kind==="slice"&&name==="lines"&&!a)v=val("lines",s+".lines()");
      else if(v.kind==="slice"&&name==="as_bytes"&&!a)v=val("bytes",s+".as_bytes()");
      else if(v.kind==="slice"&&["find","rfind","contains"].includes(name)&&a)
        v=val(name==="contains"?"bool":"option",s+"."+name+"("+sub(a,"text")+")");
      else if(v.kind==="option"&&name==="unwrap"&&!a)v=val("usize","std.unwrapIndex("+s+")");
      else if(v.kind==="options"&&["create","truncate","write"].includes(name)&&a?.join("")==="true"){
        enabled.add(name);
        v=val("options",s+"."+name+"(true)");
      }
      else if(v.kind==="options"&&name==="open"&&enabled.size===3&&a&&r.slice(end).join("")==="?")
        return val("file","new std.File(await "+s+".open("+sub(a,"text")+"))");
      else if(v.kind==="file"&&name==="write_all"&&a&&this.writes&&vars.get(s)?.mutable&&r.slice(end).join("")==="?")
        return val("unit","await "+s+".write_all("+sub(a,"bytes")+")");
      else throw SyntaxError("unsupported script method "+v.kind+"."+name);
      i=end;
    }
    return v;
  }
}

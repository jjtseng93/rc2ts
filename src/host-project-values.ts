import {BodyReader,type Expr,type Path} from "./body-syntax";
import {ensure} from "./body-inputs";
import {parts,type Row} from "./item-syntax";
import {stringToken} from "./record-code";
import {binding,type Project,type Op} from "./host-project";

export type Value={type:string;code:string;mutable?:boolean;borrow?:string;base?:string};
export function value(type:string,code:string,mutable=false):Value{return {type,code,mutable};}
export function pathOf(p:Path){
  ensure(!p.qualifier&&p.args.every(a=>!a.length),"unexpected path arguments");
  return p.segments;
}
export const text=(t:string)=>["String","static_str","str"].includes(t);
export function as(v:Value,t:string){
  if(v.type===t||t==="str"&&text(v.type)||t==="[String]"&&v.type==="Vec<String>")return v.code;
  if(t==="Path"&&v.type==="HostPath")return v.code+".text";
  throw SyntaxError("expected "+t+", got "+v.type);
}
function os(v:Value){
  if(["Path","AsRef<OsStr>"].includes(v.type))return v.code;
  return v.type==="HostPath"?v.code+".text":as(v,"str");
}
function arg(x:Row){
  const c=new BodyReader(x),expr=c.expr();
  ensure(c.pos===x.length,"incomplete expression");
  return expr;
}
export class ProjectValues {
  locals=new Map<string,Value>();
  constructor(readonly p:Project,readonly op?:Op){}
  constant(x:Expr,t:string){
    ensure(!this.op&&x.kind==="call","expected const call");
    return as(this.expr(x),t);
  }
  local(name:string){
    const v=this.locals.get(name);
    if(v)return v;
    const type=this.p.statics.get(name);
    ensure(type&&this.op,"missing binding "+name);
    return value(type,name);
  }
  private invoke(fn:Op,args:Value[],subject?:Value){
    ensure(fn.params.length===args.length&&!!subject===!!fn.receiver&&
      (fn.receiver!=="&mutself"||subject?.mutable)&&(fn.visible||fn.owner===this.op?.owner)&&
      (this.op||fn.constant)&&(!fn.async||this.op?.async),"invalid call "+fn.name);
    for(const type of [fn.result,...fn.params.map(t=>t.type)]){
      const cls=this.p.classes.get(type);
      if(cls)ensure(fn.scope.find([type])?.owner===cls.scope,"mismatched project type "+type);
    }
    const inputs=args.map((v,i)=>{
      const t=fn.params[i];
      ensure((t.borrow!=="mut"||v.mutable&&v.borrow==="mut")&&
        (!t.borrow||v.borrow||text(v.type)),"invalid borrow for "+fn.name);
      return as(v,t.type);
    });
    const prefix=subject?subject.code+".":fn.owner?fn.owner+".":"";
    return value(fn.result,(fn.async?"await ":"")+prefix+fn.name+"("+inputs.join(", ")+")",true);
  }
  private field(base:Value,key:string){
    const f=this.p.classes.get(base.type)?.fields.get(key);
    ensure(f&&(f.visible||this.op?.owner===base.type),"invalid field "+base.type+"."+key);
    return value(f.type,base.code+"."+key,base.mutable);
  }
  private method(v:Value,key:string,args:Value[]):Value{
    const {code:c,type:t}=v,a=args[0],name=c+"."+key;
    const op=this.p.classes.get(t)?.methods.get(key);
    if(op){
      ensure(!this.p.classes.get(t)?.drop||key!=="drop","explicit Drop call");
      return this.invoke(op,args,v);
    }
    if(!args.length){
      if(t==="Vec<String>"){
        if(key==="is_empty")return value("bool","("+c+".length === 0)");
        if(key==="iter")return value("Strings",c+".slice()",true);
      }
      if(t==="Strings"&&v.mutable&&key==="next")return value("MaybeString",c+".shift()");
      if(t==="MaybeString"&&key==="unwrap"){
        this.p.host.use("expect");
        return value("String",'expect('+c+' ?? null, "missing iterator item")');
      }
      if(t==="EnvOs"&&key==="is_none"||t==="Env"&&key==="is_ok")return value("bool","("+c+(key==="is_none"?" ===":" !==")+" undefined)");
      if(text(t)){
        if(key==="to_owned")return value("String",this.p.host.use("borrow")+"("+c+").to_owned()");
        if(key==="as_str")return value("str",c);
        if(key==="to_uppercase")return value("String",c+".toUpperCase()");
      }
      if(t==="AsRef<Path>"&&key==="as_ref")return {...value("Path",c),borrow:"shared"};
      if(t==="Path"&&key==="display")return value("str",c);
      if(t==="Command"&&v.mutable&&key==="spawn")return value("Spawn",c+".status()");
      if(t==="Spawn"&&key==="unwrap")return value("Child",c+'.expect("failed to spawn child")');
      if(t==="Child"&&key==="wait")return value("Wait",c);
      if(t==="Wait"&&key==="unwrap")return value("ExitStatus",c);
      if(t==="ExitStatus"&&key==="success")return value("bool",name+"()");
      if(t==="EntriesResult"&&key==="unwrap")return {...v,type:"Entries"};
      if(t==="IoResult"&&key==="unwrap")return value("void",c);
      if(t==="IoResult"&&key==="is_err")return value("IoFailed",c);
      if(t==="EntryResult"&&key==="unwrap")return {...v,type:"Entry"};
      if(t==="Entry"&&key==="file_name")return value("String",name+"()");
      if(t==="Entry"&&key==="path")return value("Path",name+"()");
      if(t==="Entry"&&["file_type","metadata"].includes(key))
        return value("MetadataResult",name+"()");
      if(t==="MetadataResult"&&key==="unwrap")return value("Metadata",c);
      if(t==="Metadata"&&key==="is_dir")return value("bool","await "+name+"()");
    }
    if(args.length===1){
      if(t==="HostPath"&&key==="join")return value(t,name+"("+os(a)+")");
      if(t==="Path"&&key==="join")return value("Path",this.p.host.use("join_path")+"("+c+", "+os(a)+")");
      if(t==="Vec<String>"&&key==="join")return value("String",name+"("+as(a,"str")+")");
      if(t==="Vec<String>"&&v.mutable&&key==="push")return value("void",name+"("+as(a,"String")+")");
      if(t==="Command"&&v.mutable&&["arg","args","env_remove"].includes(key))
        return value("Command",name+"("+(key==="args"?as(a,"Strings"):os(a))+")",true);
    }
    if(args.length===2){
      if(t==="AtomicBool"&&["swap","store"].includes(key))return value(key==="store"?"void":"bool",name+"("+as(a,"bool")+", "+as(args[1],"Ordering")+")");
      if(t==="Command"&&key==="env"&&v.mutable)return value(t,name+"("+os(a)+", "+os(args[1])+")",true);
      if(text(t)&&key==="replace"&&as(a,"char")&&args[1].type==="static_str"&&!args[1].code.includes("$"))
        return value("String",c+".replaceAll("+a.code+", "+args[1].code+")");
    }
    throw SyntaxError("unknown method "+t+"."+key);
  }
  private call(path:Row,args:Value[]):Value{
    const name=path.at(-1)!;
    if(path.length===2){
      const t=this.p.known.get(path[0]),a=args[0];
      if(t==="AtomicBool"&&name==="new"&&args.length===1)return value(t,path[0]+".new("+as(a,"bool")+")");
      if(t==="Command"&&name==="new"&&args.length===1&&this.op)return value(t,path[0]+".new("+os(a)+")",true);
      if(t==="env"&&args.length===1&&["var","var_os"].includes(name))return value(name==="var"?"Env":"EnvOs","env.var("+as(a,"str")+")");
      if(t==="process"&&name==="exit"&&args.length===1)return value("never","process.exit("+as(a,"i32")+")");
      if(t==="TreeFs"&&this.op?.async){
        const read=name==="read_dir";
        const arity=read||["create_dir","create_dir_all","remove_dir_all","remove_file"].includes(name)?1:
          ["hard_link","copy"].includes(name)?2:0;
        ensure(arity&&arity===args.length,"invalid filesystem operation");
        const inputs=args.map(v=>as(v,"Path"));
        return {...value(read?"EntriesResult":"IoResult","await fs."+name+"("+inputs.join(", ")+")"),base:inputs[0]};
      }
      const fn=this.p.classes.get(path[0])?.methods.get(name);
      if(fn)return this.invoke(fn,args);
    }
    if(path.length>2&&path[0]==="crate")this.p.imported(path);
    else ensure(path.length===1,"unresolved call "+path.join("::"));
    const op=this.p.ops.get(name);
    ensure(op&&!this.locals.has(name),"unknown project function "+name);
    return this.invoke(op,args);
  }
  format(x:Extract<Expr,{kind:"macro"}>):Value{
    const path=pathOf(x.path),name=path[0];
    ensure(path.length===1&&this.p.ctx.scope.prelude(name),"unexpected macro "+name);
    const args=parts(x.input,true);
    if(name==="assert"&&args.length===1)
      return value("void",this.p.host.use("assert")+"("+as(this.expr(arg(args[0])),"bool")+")");
    if(name==="vec"&&x.delimiter==="[")
      return value("Vec<String>","["+args.map(r=>as(this.expr(arg(r)),"String")).join(", ")+"]");
    const [fmt,...rest]=args;
    const template=fmt?.length===1?stringToken(fmt[0]):undefined;
    ensure(template!==undefined&&["format","panic","eprintln"].includes(name),"unsupported project macro "+name);
    const named=new Map<string,Value>(),ordered:Value[]=[];
    for(const input of rest){
      if(input[1]==="=")named.set(input[0],this.expr(arg(input.slice(2))));
      else ordered.push(this.expr(arg(input)));
    }
    let at=0;
    const values:Row=[];
    const pattern=template.replace(/\{(\w*)(:\?)?\}/g,(_,key:string,debug:string)=>{
      const v=key?named.get(key)??this.local(key):ordered[at++];
      ensure(v,"missing format argument");
      named.delete(key);
      const {type:t,code:c}=v;
      if(debug&&t==="Command")values.push(c+".debug()");
      else if(["ExitStatus","Error"].includes(t))values.push("String("+c+")");
      else if(debug&&t==="Path")values.push("JSON.stringify("+c+")");
      else values.push(as(v,"str"));
      return "{}";
    });
    ensure(at===ordered.length&&!named.size&&!/[{}]/.test(pattern.replaceAll("{}","")),"invalid format");
    const msg=values.length?this.p.host.use("format")+"("+JSON.stringify(pattern)+", "+values.join(", ")+")":JSON.stringify(pattern);
    if(name==="panic")return value("never",this.p.host.use("panic")+"("+msg+")");
    if(name==="eprintln")return value("void","console.error("+msg+")");
    return value("String",msg);
  }
  expr(x:Expr):Value{
    switch(x.kind){
      case "literal":{
        const raw=stringToken(x.token);
        if(raw!==undefined)return value("static_str",JSON.stringify(raw));
        if(/^'[^'\\]'$/u.test(x.token))return value("char",x.token);
        if(/^(true|false)$/.test(x.token))return value("bool",x.token);
        if(/^\d+$/.test(x.token)&&Number(x.token)<=2147483647)return value("i32",x.token);
        break;
      }
      case "path":{
        const path=pathOf(x.path);
        if(path.length===2&&this.p.known.get(path[0])==="Ordering"&&path[1]==="SeqCst")
          return value("Ordering",path.join("."));
        if(path.length===1)return this.local(path[0]);
        break;
      }
      case "struct":{
        const path=pathOf(x.path),name=path[0],cls=this.p.classes.get(name);
        ensure(!x.base&&!x.defaults&&path.length===1&&cls&&this.op?.owner===name,"invalid record literal");
        const fields=[...cls.fields];
        ensure(fields.length===x.fields.length,"missing record fields");
        const values=x.fields.map((f,i)=>{
          ensure(!f.attrs.length&&fields[i][0]===f.name,"expected ordered fields");
          return as(f.value?this.expr(f.value):this.local(f.name),fields[i][1].type);
        });
        return value(name,"new "+name+"("+values.join(", ")+")");
      }
      case "unary":{
        const v=this.expr(x.value);
        if(x.op==="!")return value("bool","!"+as(v,"bool"));
        ensure(x.op==="&"||x.op==="& mut"&&v.mutable,"invalid project borrow");
        return {...v,borrow:x.op==="&"?"shared":"mut",mutable:x.op==="& mut"};
      }
      case "binary":{
        const lhs=this.expr(x.lhs),rhs=this.expr(x.rhs);
        if(x.op==="||")return value("bool",as(lhs,"bool")+" || "+as(rhs,"bool"));
        if(x.op==="=="&&text(lhs.type)&&text(rhs.type))return value("bool",lhs.code+" === "+rhs.code);
        if(x.op==="="&&lhs.mutable&&x.lhs.kind==="field")return value("void",lhs.code+" = "+as(rhs,lhs.type));
        break;
      }
      case "macro":return this.format(x);
      case "field":if(!x.types.length)return this.field(this.expr(x.base),x.key);break;
      case "call":{
        if(x.callee.kind==="field"&&!x.callee.types.length){
          const v=this.expr(x.callee.base);
          if(v.type==="IoResult"&&x.callee.key==="unwrap_or_else"&&x.args.length===1){
            const [failure]=x.args;
            ensure(failure.kind==="closure"&&!failure.move&&!failure.result&&failure.params.length===1&&failure.params[0].length===1&&
              failure.body.kind==="macro","expected an IO failure closure");
            const key=binding(failure.params[0][0]);
            ensure(!this.locals.has(key),"conflicting error argument");
            this.locals.set(key,value("Error",key));
            const panic=as(this.format(failure.body),"never");
            this.locals.delete(key);
            return value("void","try { "+v.code+"; } catch ("+key+") { "+panic+"; }");
          }
          return this.method(v,x.callee.key,x.args.map(a=>this.expr(a)));
        }
        if(x.callee.kind==="path")return this.call(pathOf(x.callee.path),x.args.map(a=>this.expr(a)));
        break;
      }
    }
    throw SyntaxError("unsupported project expression "+x.kind);
  }
}

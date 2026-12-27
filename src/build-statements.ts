import {ensure} from "./body-inputs";
import {BodyReader,type Expr,type Path,type Statement} from "./body-syntax";
import {literal} from "./byte-scans";
import {type BuildProgram,type Signature,simpleName} from "./build-script";
import {parts,type Row} from "./item-syntax";
import type {Method} from "./receiver-types";
import {indent,stringToken} from "./record-code";
import {shape} from "./record-repetitions";
import {recordDeclarations} from "./record-index";

type Value={kind:string;code:string;mutable?:boolean;literal?:string;awaited?:boolean;first?:string};
const val=(kind:string,code:string):Value=>({kind,code});
function requireKind(v:Value,kind:string){
  ensure(v.kind===kind,"expected "+kind+", got "+v.kind+" in "+v.code);
  return v.code;
}
function route(p:Path){
  ensure(!p.qualifier&&p.args.every(a=>!a.length),"unsupported generic build path");return p.segments;
}
function single(x:Expr){
  ensure(x.kind==="block"&&!x.label&&!x.modifier&&x.statements.length===1,"expected one expression");
  const s=x.statements[0];ensure(!s.attrs.length&&s.kind==="expr"&&!s.semi,"invalid tail expression");return s.value;
}
function parse(tokens:Row){
  const c=new BodyReader(tokens),x=c.expr();ensure(c.pos===tokens.length,"invalid macro operand");return x;
}
export class BuildBody{
  private readonly vars=new Map<string,Value>();
  private propagate=false;
  constructor(private p:BuildProgram,private fn:Method,private sig:Signature,private receiver?:string,private start?:number){
    if(receiver)this.vars.set("self",val(receiver,"this"));
    for(const a of sig.args)this.vars.set(a.name,val(a.kind,a.name));
    for(const name of p.globals)this.vars.set(name,val("str",name));
  }
  private local(id:string){
    const v=this.vars.get(id);ensure(v,"unknown build variable "+id);return v;
  }
  private argument(v:Value){
    if(v.kind==="path")return v.awaited?this.p.path()+".display("+v.code+")":v.code+".display()";
    if(v.kind==="status")return v.code+".toString()";
    ensure(v.kind==="str"||/^u(8|16|32)$/.test(v.kind),"unsupported format operand "+v.kind);return v.code;
  }
  private macro(name:string,input:Row){
    this.p.prelude(name);
    const args=parts(input);
    const condition=name==="assert"?requireKind(this.expr(parse(args.shift()!)),"bool"):undefined;
    const first=args.shift(),text=first?.length===1?stringToken(first[0]):undefined;
    ensure(text!==undefined&&!/[{}]/.test(text.replace(/\{\w*\}/g,"")),"unsupported format string");
    const rest=args.map(r=>this.expr(parse(r))),captures:Row=[];
    const pattern=text.replace(/\{(\w*)\}/g,(_,id:string)=>{
      const v=id?this.local(id):rest.shift();ensure(v,"missing format argument");
      captures.push(this.argument(v));return "{}";
    });
    ensure(!rest.length,"unused format value");
    const values=[JSON.stringify(pattern),...captures].join(", ");
    if(name==="println")return val("unit",this.p.use("buildPrintln","println")+"("+values+")");
    const formatted=this.p.use("buildFormat","format")+"("+values+")";
    if(name==="panic")return val("never",this.p.use("panic")+"("+formatted+")");
    if(name==="assert"){this.p.compat.add("assert");return val("unit","assert("+condition+", "+formatted+")");}
    ensure(name==="format","unknown build macro "+name);return val("str",formatted);
  }
  private call(path:Row,args:Value[]){
    const [id,op]=path,code=args.map(v=>v.code).join(", ");
    if(path.length===1){
      ensure(!this.vars.has(id),"shadowed function "+id);
      if(id==="Ok"||id==="Some"){
        this.p.prelude(id);ensure(args.length===1,"invalid constructor");
        if(id==="Ok")return val("ok",requireKind(args[0],"str"));
        return val("?"+args[0].kind,"Some("+code+")");
      }
      const signature=this.p.functions.get(id);
      ensure(signature&&signature.args.length===args.length,"unknown build function "+id);
      signature.args.forEach((a,i)=>requireKind(args[i],a.kind));
      ensure(!signature.async||this.sig.async,"missing async caller");
      return {kind:signature.result,code:(signature.async?"await ":"")+id+"("+code+")",awaited:signature.async};
    }
    ensure(path.length===2,"unsupported path");
    const module=this.p.std(id);
    if(module){
      const b=this.p.scope.find(path);
      ensure(b?.external==="std::"+module+"::"+op,"unverified build API "+path.join("::"));
      const call=id+"."+op+"("+code+")";
      if(module==="env"){
        if(op==="current_dir"&&!args.length)return val("directory",call);
        if((op==="var"||op==="var_os")&&args.length===1&&args[0].kind==="str")return val("env",call);
      }
      if(module==="fs"&&args[0]?.kind==="path"){
        if(op==="create_dir_all"&&args.length===1||op==="write"&&args.length===2&&args[1].kind==="str")
          return val("io",call);
      }
    }
    const b=this.p.scope.find(path);
    if(b?.owner.registry&&/^find-msvc-tools-0\.1\.(?:14|17)$/.test(b.owner.registry)&&b.kind==="fn"&&
       b.owner.id==="find_msvc_tools::find_tools"&&b.name==="find_tool"&&id==="find_msvc_tools"&&op===b.name){
      const tokens=b.owner.packageTokens?.();
      const decl=tokens&&recordDeclarations(tokens).items.get(op);
      ensure(decl&&shape(decl.row.slice(decl.start,decl.row.indexOf("{")),"fn find_tool(@arch:&str,@tool:&str)->Option<Tool>"),
        "incompatible external tool finder");
      ensure(args.length===2&&args[0].kind==="str"&&args[1].literal!==undefined,"invalid tool query");
      this.p.use(id);return val("tool",id+"."+op+"("+code+")");
    }
    throw SyntaxError("unsupported build call "+path.join("::"));
  }
  private method(base:Value,id:string,args:Value[],types:Row[]){
    const code=base.code;
    const call=(kind:string,...expected:string[])=>{
      ensure(args.length===expected.length,"invalid "+id+" arity");
      return val(kind,code+"."+id+"("+args.map((a,i)=>requireKind(a,expected[i])).join(", ")+")");
    };
    if(id==="parse"&&base.kind==="part"){
      const t=types[0]?.[0];ensure(types.length===1&&types[0].length===1&&/^u(8|16|32)$/.test(t)&&this.p.scope.primitive(t)&&!args.length,
        "unsupported numeric parser");
      return val("parsed:"+t,code+".parse("+t.slice(1)+")");
    }
    ensure(!types.length,"unsupported generic build method");
    if(id==="to_string"&&base.kind==="str"&&!args.length)return base;
    if(id==="unwrap"&&["env","directory","view"].includes(base.kind))return call(base.kind==="directory"?"path":"str");
    if(id==="unwrap_or"&&base.kind==="env")return call("str","str");
    if(id==="as_deref"&&base.kind==="env")return call("env_ref");
    if(id==="split"&&base.kind==="str"){
      ensure(args.length===1&&args[0].literal,"empty or variable separator");this.p.compat.add("str");
      return {kind:"parts",code:"str("+code+").split("+args[0].code+")",
        first:code+".split("+args[0].code+", 1)[0]"};
    }
    if(id==="next"&&base.kind==="parts")return {...call("part"),first:base.first};
    if(id==="unwrap_or"&&base.kind==="part"&&base.first){
      // For a nonempty separator the first split is always present.
      // Keep the literal fallback and avoid materializing a split iterator.
      ensure(args.length===1&&args[0].literal!==undefined,"expected a literal default");
      return val("str","("+base.first+" ?? "+args[0].code+")");
    }
    if(id==="is_some"&&base.kind==="part")return call("bool");
    if(id==="ok"&&base.kind.startsWith("parsed:"))return call("parsed?"+base.kind.slice(7));
    if(id==="expect"&&base.kind.startsWith("?")){
      ensure(args.length===1,"missing expect text");
      return val(base.kind.slice(1),this.p.use("expect")+"("+code+", "+requireKind(args[0],"str")+")");
    }
    if(base.kind==="path"){
      if(id==="push"){ensure(base.mutable,"immutable path");return call("unit","str");}
      if(id==="join")return call("path",args[0]?.kind==="path"?"path":"str");
      if(id==="with_extension")return call("path","str");
      if(id==="to_str")return call("view");
      if(id==="display"&&!args.length)return val("str",this.argument(base));
      if(id==="try_exists")return call("exists");
    }
    if(base.kind==="exists"&&id==="unwrap_or"){
      ensure(args[0]?.code==="false","unsupported metadata error fallback");
      return val("bool","await "+call("bool","bool").code);
    }
    if(base.kind==="io"&&(id==="unwrap"||id==="unwrap_or_else")){
      const result=id==="unwrap"?call("unit"):call("unit","failure");
      return val("unit","await "+result.code);
    }
    if(base.kind==="tool"&&id==="expect")return val("found","await "+call("found","str").code);
    if(base.kind==="found"&&id==="path"&&!args.length)return val("tool_path",code);
    if(base.kind==="tool_path"&&id==="to_owned"&&!args.length)return val("str",code);
    if(base.kind==="str"&&id==="replace"){
      ensure(args.length===2&&args[0].literal!==undefined,"invalid replacement");
      return val("str",code+"\n    .replaceAll("+args[0].code+", () => "+requireKind(args[1],"str")+")");
    }
    if(base.kind==="command"&&id==="arg"&&args.length===1&&["str","path"].includes(args[0].kind))
      return val("command",code+"\n    .arg("+this.argument(args[0])+")");
    if(base.kind==="command"&&id==="status")return call("status_result");
    if(base.kind==="status_result"&&id==="expect")return call("status","str");
    if(base.kind==="status"&&id==="success")return call("bool");
    if(this.p.methods.get(base.kind)?.some(m=>m.name===id))return call("str");
    throw SyntaxError("unsupported build method "+base.kind+"."+id);
  }
  private expr(x:Expr):Value{
    if(x.kind==="literal"){
      if(x.token==="true"||x.token==="false")return val("bool",x.token);
      if(/^\d+$/.test(x.token))return val("int",x.token);
      if(x.token.startsWith("'"))return {kind:"str",code:literal(x.token),literal:x.token};
      const raw=stringToken(x.token);ensure(raw!==undefined,"invalid string literal");
      return {kind:"str",literal:raw,code:JSON.stringify(raw)};
    }
    if(x.kind==="path"){
      const path=route(x.path);
      if(path.length===2&&this.p.variants.get(path[0])?.has(path[1]))return val(path[0],path.join("."));
      ensure(path.length===1,"unsupported enum variant");
      if(path[0]==="None"){this.p.prelude("None");ensure(this.sig.result.startsWith("?"),"unexpected None");return val(this.sig.result,"None");}
      return this.local(path[0]);
    }
    if(x.kind==="unary"&&x.op==="&")return this.expr(x.value);
    if(x.kind==="macro"){
      const name=route(x.path);ensure(name.length===1,"invalid build macro");return this.macro(name[0],x.input);
    }
    if(x.kind==="call"){
      const f=x.callee;
      if(f.kind==="field")return this.method(this.expr(f.base),f.key,x.args.map(a=>this.expr(a)),f.types);
      ensure(f.kind==="path","unverified build call");
      const path=route(f.path),args=x.args.map(a=>this.expr(a));
      if(path.length===3){
        const [mod,kind,fn]=path,external=this.p.scope.find([mod,kind])?.external;
        ensure(args.length===1&&args[0].kind==="str"&&external==="std::"+this.p.std(mod)+"::"+kind,
          "unverified constructor");
        if(external==="std::process::Command"&&fn==="new"||external==="std::path::PathBuf"&&fn==="from")
          return val(fn==="new"?"command":"path",path.join(".")+"("+args[0].code+")");
      }
      return this.call(path,args);
    }
    if(x.kind==="cast"){
      const v=this.expr(x.value);ensure(this.p.variants.has(v.kind)&&x.target.join("")==="u32"&&this.p.scope.primitive("u32"),
        "unsupported build cast");return val("u32",v.code);
    }
    if(x.kind==="field"){
      const v=this.expr(x.base),field=this.p.records.get(v.kind)?.fields.find(t=>t.id===x.key);
      ensure(field&&!x.types.length,"invalid build field");return val(field.ty,v.code+"."+x.key);
    }
    if(x.kind==="if"){
      ensure(x.no,"missing alternative");
      if(x.test.kind==="bind"){
        const bind=shape(x.test.pattern,"Ok(@var)"),yes=single(x.yes);
        ensure(bind&&yes.kind==="call"&&!yes.args.length&&yes.callee.kind==="field"&&yes.callee.key==="into"&&
          !yes.callee.types.length&&yes.callee.base.kind==="path"&&route(yes.callee.base.path).join("::")===bind.var,"unverified override");
        this.p.prelude("Ok");
        const env=requireKind(this.expr(x.test.value),"env"),other=requireKind(this.expr(single(x.no)),"str");
        return val("str",env+".as_deref() ?? "+other);
      }
      const cond=requireKind(this.expr(x.test),"bool"),left=this.expr(single(x.yes)),right=this.expr(single(x.no));
      return val(left.kind,"("+cond+" ? "+left.code+" : "+requireKind(right,left.kind)+")");
    }
    if(x.kind==="binary"){
      const a=this.expr(x.lhs),b=this.expr(x.rhs);
      if(x.op==="="&&a.mutable&&a.kind==="str"&&x.lhs.kind==="path")return val("unit",a.code+" = "+requireKind(b,a.kind));
      if(x.op==="&&")return val("bool",requireKind(a,"bool")+" && "+requireKind(b,"bool"));
      if(x.op==="=="&&(a.kind==="ok"&&b.kind==="env_ref"||a.kind==="str"&&b.kind==="str"))return val("bool",a.code+" === "+b.code);
    }
    if(x.kind==="closure"&&!x.move&&!x.result&&x.params.length===1&&x.params[0].join("")==="_")
      return val("failure","() => "+requireKind(this.expr(x.body),"never"));
    if(x.kind==="try"){
      const v=this.expr(x.value);
      ensure(this.sig.result.startsWith("?"),"unexpected ? operator");this.propagate=true;
      if(v.kind==="part")return val("part",v.code+"?");
      if(v.kind.startsWith("parsed?"))return val(v.kind.slice(7),v.code);
    }
    if(x.kind==="struct"){
      const id=route(x.path).join("::"),record=this.p.records.get(id);
      ensure(record&&!x.base&&!x.defaults&&record.fields.length===x.fields.length,"invalid component constructor");
      const args=record.fields.map((field,i)=>{
        const f=x.fields[i];ensure(f.name===field.id&&!f.attrs.length,"invalid field order");
        const v=f.value?this.expr(f.value):this.local(field.id);
        if(v.kind==="int"&&Number(v.code)<2**field.bits)return v.code;
        return requireKind(v,field.ty);
      });
      return val(id,"new "+id+"("+args.join(", ")+")");
    }
    throw SyntaxError("unsupported build expression "+x.kind);
  }
  private statements(items:Statement[],result:string):string{
    const lines:Row=[];
    let returned=false;
    for(const item of items){
      ensure(!returned&&!item.attrs.length,"invalid build statement");
      if(this.start!==undefined)lines.push(...this.p.plan.notes(this.start+item.at+1));
      if(item.kind==="expr"){
        const x=item.value;
        if(x.kind==="if"&&result==="unit"){
          const condition=requireKind(this.expr(x.test),"bool");
          const branch=(b:Expr)=>{
            ensure(b.kind==="block"&&!b.label&&!b.modifier,"invalid build block");
            const saved=new Map(this.vars);
            const text=this.statements(b.statements,"unit");
            this.vars.clear();for(const [k,v] of saved)this.vars.set(k,v);
            return "{\n"+indent(text)+"\n}";
          };
          lines.push("if ("+condition+") "+branch(x.yes)+(x.no?" else "+branch(x.no):""));continue;
        }
        const v=this.expr(x);returned=!item.semi&&result!=="unit";
        lines.push((returned?"return ":"")+requireKind(v,returned?result:"unit")+";");
      }else if(item.kind==="let"){
        const mutable=item.pattern[0]==="mut",id=simpleName(item.pattern[Number(mutable)]);
        ensure(item.pattern.length===1+Number(mutable)&&!item.annotation&&!item.otherwise&&item.value&&!this.vars.has(id),
          "invalid build binding "+id);
        const v=this.expr(item.value),name=this.p.functions.has(id)?id+"$":id;
        ensure(!["unit","never","failure","io","part"].includes(v.kind),"invalid build local");
        this.vars.set(id,{kind:v.kind,code:name,mutable,awaited:v.awaited});
        lines.push("let "+name+" = "+v.code+";");
      }else{
        const row=item.row;
        ensure(row.length===8&&row[0]==="static"&&row.slice(2,6).join("")===":&str="&&row[7]===";","invalid static literal");
        const id=simpleName(row[1]),v=this.expr(parse([row[6]]));
        ensure(!this.vars.has(id)&&v.kind==="str","invalid static field");this.vars.set(id,val("str",id));
        lines.push("const "+id+" = "+v.code+";");
      }
    }
    ensure(returned||result==="unit","missing build return");
    return lines.join("\n");
  }
  render(){
    const {fn,sig}=this;
    const pre=(sig.pub?"export ":"")+(sig.async?"async ":"")+(this.receiver?"":"function ");
    const args=sig.args.map(a=>a.name+": "+a.ts);
    const result=sig.async?"Promise<"+sig.ts+">":sig.ts;
    let body=this.statements(new BodyReader(fn.body!).read(),sig.result);
    if(this.propagate){
      this.p.compat.add("none");body="try {\n"+indent(body)+"\n} catch (e) { return none(e); }";
    }
    for(const name of this.vars.keys())ensure(!this.p.host.has(name)&&!this.p.compat.has(name),"shadowed build helper "+name);
    return pre+fn.name+"("+args.join(", ")+")"+(sig.result==="unit"?"":": "+result)+" {\n"+indent(body)+"\n}";
  }
}

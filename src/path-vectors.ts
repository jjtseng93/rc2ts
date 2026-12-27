import {ensure} from "./body-inputs";
import {BodyReader,type Expr,type Path,type Statement} from "./body-syntax";
import {parts,type Row} from "./item-syntax";
import {type Input,maybe,pathInputs,pathName,pathSpec,paths,type Signature,slice,vec} from "./path-inputs";
import {indent,stringToken} from "./record-code";
import type {RecordIndex} from "./record-index";
import type {ResolveUse} from "./use";

type V={kind:string;code:string;async?:boolean;mutable?:boolean};
const val=(kind:string,code:string,async=false):V=>({kind,code,async});
function check(v:V,t:string){
  ensure(v.kind===t||t==="Path"&&v.kind==="PathBuf"||t===slice&&v.kind===vec,"expected "+t+" got "+v.kind);
  return v.code;
}
function names(p:Path){
  ensure(!p.qualifier&&p.args.every(a=>!a.length),"qualified path");
  return p.segments.join("::");
}
function block(e:Expr){
  ensure(e.kind==="block"&&!e.label&&!e.modifier,"invalid path block");
  return e.statements;
}

class PathBody{
  private vars=new Map<string,V>();
  constructor(private p:Input,private f:Signature,private notes:Map<number,Row>){
    for(const [id,k] of f.args)this.vars.set(id,val(k,id));
  }
  private local(id:string){
    const v=this.vars.get(id);ensure(v,"unknown path value "+id);
    return v;
  }
  private bind(id:string,v:V,mut=false){
    const old=this.vars.get(id);
    ensure(!this.p.used.has(pathName(id))&&!this.p.functions.has(id)&&id!==this.p.record&&
      (!old||!old.mutable&&!mut&&["Path","PathBuf"].includes(old.kind)&&["Path","PathBuf"].includes(v.kind)),"conflicting path binding "+id);
    this.vars.set(id,{kind:v.kind,code:id,mutable:mut,async:v.async});
    return (old?"":"let ")+id+" = "+v.code+";";
  }
  private one(e:Expr){
    const s=block(e);
    ensure(s.length===1&&s[0].kind==="expr"&&!s[0].semi&&!s[0].attrs.length,"invalid path branch");
    return this.expr(s[0].value);
  }
  private format(e:Expr){
    ensure(e.kind==="macro"&&names(e.path)==="panic"&&e.input.length===1,"unexpected missing path handling");
    const text=stringToken(e.input[0]);ensure(text!==undefined,"nonliteral panic");
    let code="`";
    for(const part of text.split(/(\{[A-Za-z_]\w*:\?\})/u)){
      if(/^\{[A-Za-z_]\w*:\?\}$/.test(part)){
        code+="${quoted("+check(this.local(part.slice(1,-3)),"Path")+")}";
      }else{
        ensure(!/[{}]/.test(part),"unsupported panic formatter");
        code+=part.replace(/[\\`$]/g,"\\$&");
      }
    }
    return "panic("+code+"`)";
  }
  private method(base:V,id:string,args:Expr[]):V{
    const s=base.code;
    if(id==="unwrap_or_else"&&base.kind===maybe&&args.length===1){
      const f=args[0];ensure(f.kind==="closure"&&!f.params.length&&!f.result&&!f.move,"unexpected path fallback");
      return val("PathBuf",s+" ?? "+this.format(f.body));
    }
    if(!args.length){
      if(id==="unwrap"&&base.kind==="parent")return val("Path",s);
      if(id==="unwrap"&&base.kind==="io"&&this.f.async)return val("PathBuf","String(await "+s+".unwrap())");
      if(id==="parent")return val("parent","parent("+check(base,"Path")+")");
      if(id==="is_empty")return val("bool",check(base,"Path")+".length === 0");
      if(id==="display")return val("str",check(base,"Path"));
      if(id==="clone")return val("OsString",check(base,"OsString"));
      if(id==="into")return val("OsString",check(base,"str"));
    }
    if(args.length===1&&base.mutable){
      const arg=this.expr(args[0]);
      if(id==="insert"&&base.kind==="set")return val("bool",s+".insert("+check(arg,"OsString")+")");
      if(id==="push"&&base.kind===vec)return val("unit",s+".push("+check(arg,"OsString")+")");
      if(id==="push"&&base.kind==="OsString"&&(arg.kind==="str"||arg.kind==="PathBuf"))return val("unit",s+" += "+arg.code);
    }
    throw SyntaxError("unexpected "+base.kind+" method "+id);
  }
  private call(id:string,args:Expr[]):V{
    if(id==="Vec::with_capacity"&&args.length===1){
      // An immutable slice length times a small literal is a pure,
      // non-overflowing reserve hint. JS arrays grow on push.
      const n=args[0];
      ensure(n.kind==="binary"&&n.op==="*"&&n.rhs.kind==="literal"&&/^[1-9]$/.test(n.rhs.token)&&
        n.lhs.kind==="call"&&!n.lhs.args.length&&n.lhs.callee.kind==="field"&&n.lhs.callee.key==="len"&&
        !n.lhs.callee.types.length&&n.lhs.callee.base.kind==="path","unsupported vector capacity");
      check(this.expr(n.lhs.callee.base),slice);
      return val(vec,"Vec.new<OsString>()");
    }
    if(!args.length&&id==="Vec::new")return val(vec,"Vec.new<OsString>()");
    if(!args.length&&id==="FxHashSet::default"&&this.p.used.has("FxHashSet"))return val("set","FxHashSet.default()");
    const a=args.map(x=>this.expr(x));
    if(a.length===1){
      if(id==="OsString::from")return val("OsString","OsString.from("+check(a[0],"str")+")");
      if(id==="Path::new")return val("Path","Path.new("+check(a[0],"str")+")");
      if(id===this.p.helper.id)return val("io",id+"("+check(a[0],"Path")+")");
    }
    if(id==="diff_paths"&&a.length===2)return val(maybe,id+"("+a.map(v=>check(v,"Path")).join(", ")+")");
    const f=this.p.functions.get(id);ensure(f&&f.args.size===a.length&&(!f.async||this.f.async),"unknown path call "+id);
    const code=[...f.args.values()].map((t,i)=>check(a[i],t)).join(", ");
    return val(f.result,(f.async?"await ":"")+id+"("+code+")",f.async);
  }
  private expr(e:Expr):V{
    if(e.kind==="literal"){
      const text=stringToken(e.token);
      if(text!==undefined)return val("str",JSON.stringify(text));
    }
    if(e.kind==="path")return this.local(names(e.path));
    if(e.kind==="unary"&&e.op==="&")return {...this.expr(e.value),mutable:false};
    if(e.kind==="field"&&!e.types.length){
      const base=check(this.expr(e.base),this.p.record),k=this.p.fields.get(e.key);ensure(k,"invalid path field");
      return val(k,base+"."+e.key);
    }
    if(e.kind==="call"){
      const c=e.callee;
      if(c.kind==="path")return this.call(names(c.path),e.args);
      if(c.kind==="field"&&!c.types.length)return this.method(this.expr(c.base),c.key,e.args);
    }
    if(e.kind==="if"&&e.no){
      const test=check(this.expr(e.test),"bool"),a=this.one(e.yes),b=this.one(e.no);
      return val(a.kind,test+" ? "+a.code+" : "+check(b,a.kind));
    }
    if(e.kind==="macro"&&names(e.path)==="debug"&&this.p.used.has("debug")){
      const args=parts(e.input,true),pattern=args[0]?.length===1?stringToken(args[0][0]):undefined;
      ensure(pattern!==undefined&&args.length<3&&pattern.split("{:?}").length===args.length&&!/[{}]/.test(pattern.replace("{:?}","")),"unsupported debug pattern");
      let arg="undefined";
      if(args[1]){
        const a=new BodyReader(args[1]).read();
        ensure(a.length===1&&a[0].kind==="expr"&&!a[0].semi&&!a[0].attrs.length,"unexpected debug expression");
        const v=this.expr(a[0].value);
        ensure(["OsString","str"].includes(v.kind),"unexpected debug type");
        arg=v.code;
      }
      return val("unit","debug("+JSON.stringify(pattern)+")?.("+arg+")");
    }
    throw SyntaxError("unknown path expression "+e.kind);
  }
  private collect(e:Expr){
    if(e.kind!=="call"||e.callee.kind!=="field"||e.callee.key!=="collect")return;
    const map=e.callee.base;
    ensure(!e.callee.types.length&&!e.args.length&&map.kind==="call"&&map.callee.kind==="field"&&
      map.callee.key==="map"&&!map.callee.types.length&&map.args.length===1&&this.f.result===vec,"invalid path collection");
    const iter=map.callee.base,f=map.args[0];
    ensure(iter.kind==="call"&&!iter.args.length&&iter.callee.kind==="field"&&iter.callee.key==="iter"&&!iter.callee.types.length&&
      f.kind==="closure"&&!f.move&&!f.result&&f.params.length===1&&f.params[0].length===1,"invalid path iterator");
    const source=check(this.expr(iter.callee.base),paths),id=f.params[0][0];
    this.bind(id,val("Path",id));
    const text=check(this.expr(f.body),"OsString");
    const dest=this.vars.has("paths")||this.p.functions.has("paths")?"$paths":"paths";
    return ["const "+dest+": Vec<OsString> = [];","for (const "+id+" of "+source+") "+dest+".push("+text+");","return "+dest+";"].join("\n");
  }
  private nested(e:Expr,id?:string,kind?:string){
    const orig=this.vars;this.vars=new Map(orig);
    if(id&&kind){ensure(!this.vars.has(id),"loop variable conflict");this.bind(id,val(kind,id));}
    const code=indent(this.statements(block(e),false));
    this.vars=orig;return "{\n"+code+"\n}";
  }
  private statements(stmts:Statement[],top:boolean):string{
    const lines:Row=[];
    let result=false;
    for(const s of stmts){
      ensure(!s.attrs.length&&s.kind!=="item"&&s.value,"unsupported path statement");
      const e=s.value;
      const at=this.f.offset+s.at;
      lines.push(...this.notes.get(at)??[]);this.notes.delete(at);
      if(s.kind==="let"){
        const mut=s.pattern[0]==="mut";
        ensure(!s.annotation&&!s.otherwise&&s.pattern.length===(mut?2:1),"invalid path binding");
        const v=this.expr(e);ensure(!["io","parent","unit"].includes(v.kind),"invalid path initializer");
        const id=s.pattern.at(-1)!;
        ensure(top||!this.vars.has(id),"nested path shadow");
        lines.push(this.bind(id,v,mut));continue;
      }
      if(e.kind==="loop"&&e.op==="for"&&!e.label&&e.input&&e.pattern?.length===1){
        const v=this.expr(e.input),id=e.pattern[0];
        const body=this.nested(e.body,id,v.kind===paths?"Path":"OsString");
        ensure(v.kind===paths||v.kind===vec||v.kind===slice,"invalid path loop");
        if(v.async){
          ensure(!body.includes("await "),"async vector callback");
          lines.push(v.code+".forEach("+id+" => "+body+");");
        }else lines.push("for (const "+id+" of "+v.code+") "+body);
      }else if(e.kind==="if"&&!e.no){
        lines.push("if ("+check(this.expr(e.test),"bool")+") "+this.nested(e.yes));
      }else if(top&&!s.semi&&s===stmts.at(-1)){
        lines.push(this.collect(e)??"return "+check(this.expr(e),this.f.result)+";");result=true;
      }else lines.push(check(this.expr(e),"unit")+";");
    }
    ensure(!top||result,"missing path result");
    return lines.join("\n");
  }
  render(){
    const f=this.f,body=this.statements(new BodyReader(f.body).read(),true);
    const args=[...f.args].map(([k,v])=>k+": "+v).join(", ");
    const result=f.async?"Promise<"+f.result+">":f.result;
    return (f.async?"async ":"")+"function "+f.id+"("+args+"): "+result+" {\n"+indent(body)+"\n}";
  }
}

export function pathProgram(p:Input,spec:string,notes=new Map<number,Row>()){
  const host=[...p.used].filter(k=>k!==p.helper.id);
  for(const name of ["bool","Vec","Option","parent","panic"])if(p.tokens.includes(name)){
    if(name==="panic")host.push("quoted");
    host.push(name);
  }
  const lines=['import { '+host.join(", ")+' } from "@rc2ts/host";',
    "import { "+p.helper.id+" } from "+JSON.stringify(spec)+";","",
    "export interface "+p.record+" {",...[...p.fields].map(([k,t])=>"    "+k+": "+t+","),"}"];
  // A child glob can reach private functions. TS needs real exports for
  // those calls and the Rust resolver still verifies visibility.
  for(const f of p.functions.values()){
    lines.push("");
    for(const [at,text] of notes)if(at<f.offset){lines.push(...text);notes.delete(at);}
    lines.push("export "+new PathBody(p,f,notes).render());
    for(const [at,text] of notes)if(at<=f.offset+f.body.length){lines.push(...text);notes.delete(at);}
  }
  return [...lines,...[...notes.values()].flat()].join("\n")+"\n";
}
export function pathVectors(tokens:Row,r:ResolveUse){
  if(!r.recordIndex||!r.cfg?.has("unix")||!["diff_paths","OsString","PathBuf"].every(k=>tokens.includes(k)))return;
  const ctx:RecordIndex=r.recordIndex(),p=pathInputs(tokens.filter(t=>!t.startsWith("//")),ctx.scope);
  const notes=new Map<number,Row>();
  let i=0;
  for(const t of tokens){
    if(!t.startsWith("//")){i++;continue;}
    let group=notes.get(i);
    if(!group)notes.set(i,group=[]);
    group.push(t);
  }
  return pathProgram(p,pathSpec(ctx,p),notes);
}

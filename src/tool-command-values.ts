import {ensure} from "./body-inputs";
import {BodyReader,type Expr,type Path} from "./body-syntax";
import {binding} from "./host-project";
import {parts,type Row} from "./item-syntax";
import {stringToken} from "./record-code";
import {shape} from "./record-repetitions";
import type {ToolInputs} from "./tool-command-inputs";

export const val=(t:string,s:string)=>({t,s});
export type V=ReturnType<typeof val>;
export const text=(t:string)=>["String","str"].includes(t);
export function as(v:V,t:string){
  ensure(v.t===t||text(t)&&text(v.t),"expected "+t+", got "+v.t);
  return v.s;
}
export function read(t:Row){
  const p=new BodyReader(t),x=p.expr();
  ensure(p.pos===t.length,"unexpected expression suffix");
  return x;
}
function path(p:Path){
  ensure(!p.qualifier&&p.args.every(a=>!a.length),"invalid type arguments");
  return p.segments.join("::");
}
export function local(x:Expr){
  ensure(x.kind==="path"&&x.path.segments.length===1,"expected local");
  return binding(path(x.path));
}
export function literal(t:string){
  const s=t&&stringToken(t);
  ensure(s!==undefined,"expected string");
  return s;
}

export class ToolValues{
  locals=new Map<string,string>();
  async=false;
  constructor(readonly input:ToolInputs,readonly test:boolean){}
  get scope(){return this.test?this.input.ctx.scope:this.input.owner;}
  get(name:string){
    const t=this.locals.get(name);
    ensure(t,"unresolved process variable "+name);
    return val(t,name);
  }
  declare(name:string,t:string){
    ensure(!this.locals.has(name)&&(!this.test||name!=="env")&&!["lines","split","assert","assert_eq","debug","str","unwrap","unwrap_err",
      "unwrapOption","Ok","Err","Uint8Array","PathBuf","Command","String","JSON"].includes(name),"shadowed variable "+name);
    this.locals.set(binding(name),t);
  }
  format(value:string){
    const source=value.replaceAll("\\","\\\\").replaceAll("`","\\`");
    ensure(!source.includes("$"+"{")&&!/[{}]/.test(source.replaceAll(/\{[\p{ID_Continue}_]+(?::\?)?\}/gu,"")),
      "unsupported format operation");
    return "`"+source.replaceAll(/\{([\p{ID_Continue}_]+)(:\?)?\}/gu,(_,name,debug)=>{
      const v=this.get(name);
      if(debug){
        ensure(v.t==="Command"||v.t.startsWith("Error:"),"unsupported debug argument");
        return "$"+"{"+(v.t==="Command"?name+".debug()":"JSON.stringify("+name+")")+"}";
      }
      ensure(text(v.t)||v.t==="Display","unsupported format argument");
      return "$"+"{"+name+"}";
    })+"`";
  }
  private macro(x:Extract<Expr,{kind:"macro"}>){
    const key=path(x.path),fields=parts(x.input,true);
    if(key==="debug"){
      ensure(!this.test&&fields.length===2&&fields[0].length===1&&fields[1].length===1,"invalid debug event");
      const name=as(this.get(fields[0][0]),"str");
      this.input.verify(key);
      return val("void","debug({ "+name+" }, "+JSON.stringify(literal(fields[1][0]))+")?.("+name+")");
    }
    ensure(this.scope.prelude(key)&&!this.scope.macro([key]),"shadowed process macro "+key);
    if(key==="format"||key==="panic"){
      ensure(fields.length===1&&fields[0].length===1,"unsupported format arguments");
      const s=literal(fields[0][0]),m=key==="format"&&/^\{(\w+):\?\}$/.exec(s);
      if(m)return val("String",as(this.get(m[1]),"Command")+".debug()");
      return key==="panic"?val("never","throw Error("+this.format(s)+")"):val("String",this.format(s));
    }
    ensure(key==="assert"||key==="assert_eq","unsupported process assertion");
    const count=key==="assert"?1:2;
    ensure(fields.length===count||fields.length===count+1&&fields[count].length===1,"invalid assertion");
    const args=fields.slice(0,count).map(f=>this.expr(read(f)));
    if(count===1)as(args[0],"bool");
    else if(args[0].t==="Next"&&args[1].t==="None")args[0].s+=".value";
    else for(const a of args)as(a,"str");
    const message=fields[count]&&literal(fields[count][0]);
    return val("void",key+"("+args.map(v=>v.s).join(", ")+(message===undefined?"":", "+this.format(message))+")");
  }
  expr(x:Expr):V{
    if(x.kind==="macro")return this.macro(x);
    if(x.kind==="path"){
      const p=path(x.path);
      if(p==="None"&&this.scope.prelude("None"))return val("None","null");
      return this.get(p);
    }
    if(x.kind==="literal"){
      if(["true","false"].includes(x.token))return val("bool",x.token);
      return val("str",JSON.stringify(literal(x.token)));
    }
    if(x.kind==="unary"){
      const v=this.expr(x.value);
      if(x.op==="&")return v;
      if(x.op==="!")return val("bool","!("+as(v,"bool")+")");
    }
    if(x.kind==="binary"&&["&&","||"].includes(x.op)){
      return val("bool","("+as(this.expr(x.lhs),"bool")+" "+x.op+" "+as(this.expr(x.rhs),"bool")+")");
    }
    if(x.kind==="field"&&!x.types.length&&["stderr","stdout","status"].includes(x.key)){
      const b=as(this.expr(x.base),"Output");
      return val(x.key==="status"?"Status":"Uint8Array",b+"."+x.key);
    }
    if(x.kind==="struct"&&!x.base&&!x.defaults&&x.path.segments.length===2){
      const [name,kind]=path(x.path).split("::");
      const fields=this.input.diagnostic(name).get(kind)?.fields;
      ensure(fields&&fields.size===x.fields.length&&new Set(x.fields.map(f=>f.name)).size===fields.size,"invalid error initializer");
      const body=x.fields.map(f=>{
        const field=fields.get(f.name);
        ensure(field&&!f.attrs.length,"invalid diagnostic argument");
        const code=as(f.value?this.expr(f.value):this.get(f.name),this.input.field(field.type)==="string"?"str":"IoError");
        return f.name+(f.value?": "+code:"");
      });
      return val("Error:"+name,"{ "+kind+": { "+body.join(", ")+" } }");
    }
    ensure(x.kind==="call","unsupported tool expression "+x.kind);
    const {args,callee}=x;
    if(callee.kind==="field"&&!callee.types.length)return this.method(this.expr(callee.base),callee.key,args);
    ensure(callee.kind==="path","unsupported process call");
    if(callee.path.qualifier){
      ensure(shape(callee.path.qualifier,"OsString as std::os::unix::ffi::OsStringExt")&&
        callee.path.segments.join("")==="from_vec"&&args.length===1&&
        this.scope.find(["std","os","unix","ffi","OsStringExt"])?.external==="std::os::unix::ffi::os_str::OsStringExt",
        "expected unix path conversion");
      return val("OsString",as(this.expr(args[0]),"Uint8Array"));
    }
    const p=path(callee.path);
    if(this.test&&p.endsWith("::new")&&callee.path.segments.length===2){
      const name=callee.path.segments[0],values=args.map(a=>{ensure(a.kind==="literal","expected integer");return a.token;});
      this.input.constructorCall(name,values);
      return val(name,name+".new("+values.join(", ")+")");
    }
    if(args.length===1){
      const a=args[0];
      if(p==="Ok"&&a.kind==="tuple"&&a.items.length===2){
        const [l,r]=a.items.map(e=>this.expr(e));
        return val("Ok","Ok({ v0: "+as(l,"PathBuf")+", v1: "+as(r,"str")+" })");
      }
      if(p==="Command::new")return val("Command","Command.new("+as(this.expr(a),"str")+")");
      if(p==="PathBuf::from")return val("PathBuf","PathBuf.from("+as(this.expr(a),"OsString")+")");
      if(p==="String::from_utf8_lossy_owned")return val("String","String.from_utf8_lossy("+as(this.expr(a),"Uint8Array")+")");
      if(p==="Some")return val("Option<PathBuf>",as(this.expr(a),"PathBuf"));
      if(p==="Err"){
        const v=this.expr(a);
        ensure(v.t.startsWith("Error:"),"invalid error");
        return val(v.t,"Err("+v.s+")");
      }
      if(this.test&&p==="std::env::var_os"&&this.scope.find(callee.path.segments)?.external===p)
        return val("Env","env.var_os("+as(this.expr(a),"str")+")");
    }
    const fn=this.input.lookup(p,this.test);
    ensure(fn.params.length===args.length,"invalid helper arity");
    return val(fn.result,p+"("+args.map((a,i)=>as(this.expr(a),fn.params[i].t)).join(", ")+")");
  }
  private method(v:V,k:string,args:Expr[]):V{
    const {s,t}=v;
    if(!args.length){
      if(text(t)){
        if(k==="to_string")return val("String",s);
        if(k==="is_empty")return val("bool","str.is_empty("+s+")");
        if(k==="trim")return val("str","str.trim("+s+")");
        if(k==="to_lowercase")return val("String",s+".toLowerCase()");
        if(k==="lines")return val("Lines","lines("+s+")");
      }
      if(k==="next"&&t==="Split")return val("Next",s+".next()");
      if(k==="output"&&t==="Command")return val("OutputResult",s+".output()");
      if(k==="success"&&t==="Status")return val("bool",s+" === 0");
      if(k==="unwrap"&&t==="Option<PathBuf>")return val("PathBuf","unwrapOption("+s+")");
      if(k==="unwrap"&&t.startsWith("Result<"))return val("Pair","unwrap("+s+")");
      if(k==="unwrap_err"&&t.startsWith("Result<"))return val("Error:"+t.slice(t.lastIndexOf(",")+1,-1),"unwrap_err("+s+")");
      if(k==="is_some"&&t==="Env")return val("bool",s+" !== undefined");
      if(k==="exists"&&t==="PathBuf"&&this.test){this.async=true;return val("bool","await "+s+".exists()");}
      this.input.display(t,k);
      return val("Display",s+"."+binding(k)+"()");
    }
    ensure(args.length===1,"unsupported tool method "+k);
    const a=args[0];
    if(a.kind==="closure"&&!a.result&&!a.move&&a.params.length===1){
      if(k==="contains"&&text(t)&&a.body.kind==="call"&&a.body.callee.kind==="field"&&
        a.body.callee.key==="is_ascii_digit"&&!a.body.args.length&&shape(a.params[0],"@ch:char",{ch:local(a.body.callee.base)}))
        return val("bool","/[0-9]/.test("+s+")");
      if(k==="filter"&&t==="Lines"&&a.params[0].length===1&&a.body.kind==="block"&&a.body.statements.length===1){
        const [line]=a.params[0],stmt=a.body.statements[0];
        ensure(stmt.kind==="expr"&&!stmt.semi&&!stmt.attrs.length,"invalid filter");
        this.declare(line,"str");
        const test=as(this.expr(stmt.value),"bool");
        this.locals.delete(line);
        return val("Filtered",s+".filter("+line+" => "+test+")");
      }
    }
    const arg=this.expr(a);
    if(k==="starts_with"&&t==="PathBuf")return val("bool",s+".starts_with("+as(arg,"PathBuf")+")");
    const code=as(arg,"str");
    if(k==="arg"&&t==="Command")return val("void",s+".arg("+code+")");
    if(k==="expect"&&t==="Next")return val("str",s+".expect("+code+")");
    if(k==="join"&&["Filtered","PathBuf"].includes(t))return val(t==="Filtered"?"String":"PathBuf",s+".join("+code+")");
    if(k==="split"&&text(t))return val("Split","split("+s+", "+code+")");
    if(k==="contains"&&text(t))return val("bool",s+".includes("+code+")");
    throw SyntaxError("unsupported process method "+k);
  }
}

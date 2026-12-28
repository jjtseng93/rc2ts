// Clock records are synchronous. Temporary set reads release at the end of
// contains. A named mutable guard uses JS explicit resource management.
import {ensure} from "./body-inputs";
import {BodyReader,type Expr,type Path,type Statement} from "./body-syntax";
import {ClockInputs} from "./clock-inputs";
import {binding} from "./host-project";
import type {Row} from "./item-syntax";
import type {Method} from "./receiver-types";
import {indent,stringToken} from "./record-code";
import type {RecordIndex} from "./record-index";
import {shape} from "./record-repetitions";

const val=(t:string,s:string)=>({t,s});
type Value=ReturnType<typeof val>;
function as(v:Value,type:string){
  ensure(v.t===type,"expected "+type+", found "+v.t);
  return v.s;
}
function path(p:Path){
  ensure(!p.qualifier&&p.args.every(a=>!a.length),"unexpected method parameters");
  return p.segments;
}
function single(x:Expr){
  ensure(x.kind==="block"&&!x.label&&!x.modifier&&x.statements.length===1,"expected a single expression");
  const [s]=x.statements;
  ensure(s.kind==="expr"&&!s.attrs.length&&!s.semi,"expected a block value");
  return s.value;
}

class ClockBody {
  private locals=new Map<string,string>();
  private readonly record;
  private readonly getter;
  private readonly result;
  private consumes=false;
  constructor(private readonly api:ClockInputs,private readonly owner:string,private readonly fn:Method){
    this.record=api.records.get(owner)!;
    this.getter=this.record.fields.has(fn.name);
    this.result=api.type(fn.result.join(""),owner);
    if(fn.receiver)this.locals.set("self",owner);
    if(this.getter)ensure(fn.receiver==="shared"&&!fn.params.length,"field access conflict");
  }
  private local(id:string){
    const t=this.locals.get(id);
    ensure(t,"unknown local "+id);
    return val(t,id==="self"&&!this.getter?"this":id);
  }
  private define(id:string,t:string){
    ensure(!this.locals.has(id)&&!this.api.records.has(id)&&!["Instant","FxHashSet","Lock","Symbol","self"].includes(id),
      "unsupported shadow "+id);
    this.locals.set(binding(id),t);
  }
  private invoke(owner:string,key:string,base:string|undefined,args:Expr[]){
    const record=this.api.records.get(owner),m=record?.methods.get(key);
    ensure(m&&(!!base===!!m.receiver)&&args.length===m.params.length&&!record?.fields.has(key),"invalid clock method "+key);
    const values=args.map((a,i)=>as(this.expr(a),this.api.type(m.params[i].type.join(""),owner)));
    return val(this.api.type(m.result.join(""),owner),(base??owner)+"."+key+"("+values.join(", ")+")");
  }
  private method(v:Value,key:string,args:Expr[]):Value{
    const {t,s}=v;
    if(this.api.records.has(t))return this.invoke(t,key,s,args);
    if(!args.length){
      if(t==="Duration"&&key==="as_micros")return val("u128",s+".as_micros()");
      if(t==="Instant | null"&&key==="is_some")return val("bool",s+" !== null");
      const lock=/^Lock<FxHashSet<(\w+)>>$/.exec(t);
      if(lock&&(key==="borrow_mut"||key==="borrow"))return val(key+":"+lock[1],s+"."+key+"()");
    }
    ensure(args.length===1,"unknown clock method "+key);
    const arg=this.expr(args[0]);
    if(t==="Instant"&&key==="duration_since")return val("Duration",s+"."+key+"("+as(arg,"Instant")+")");
    const [kind,item]=t.split(":");
    if(kind==="borrow"&&key==="contains"||kind==="borrow_mut"&&(key==="insert"||key==="remove"))
      return val("bool",s+"."+key+"("+as(arg,item)+")");
    ensure(t===this.api.receiver.name,"unsupported input method "+key);
    const op=this.api.event(key);
    return val(op.output,s+"."+binding(key)+"("+as(arg,op.input)+")");
  }
  private expr(x:Expr,expected?:string):Value{
    if(x.kind==="path"){
      const p=path(x.path);ensure(p.length===1,"unsupported value path");
      return p[0]==="None"?val("Instant | null","null"):this.local(p[0]);
    }
    if(x.kind==="field"){
      const v=this.expr(x.base),field=this.api.records.get(v.t)?.fields.get(x.key);
      ensure(field&&!x.types.length&&v.t===this.owner,"unknown clock field "+x.key);
      return val(this.api.type(field,v.t),v.s+"."+x.key);
    }
    if(x.kind==="struct"){
      ensure(path(x.path).join("")==="Self"&&!x.defaults&&!x.base&&x.fields.length===this.record.fields.size,
        "invalid constructor");
      const fields=[...this.record.fields];
      const args=x.fields.map((f,i)=>{
        const [name,raw]=fields[i],t=this.api.type(raw,this.owner);
        ensure(!f.attrs.length&&name===f.name,"unexpected field "+f.name);
        return as(f.value?this.expr(f.value,t):this.local(name),t);
      });
      return val(this.owner,"new "+this.owner+"("+args.join(", ")+")");
    }
    if(x.kind==="macro"&&path(x.path).join("")==="format"&&x.input.length===1){
      const text=stringToken(x.input[0]);
      ensure(text!==undefined&&!/[{}]/.test(text.replaceAll(/\{\w+:\?\}/g,""))&&!text.includes("$"+"{"),"unsupported clock message");
      const msg=text.replaceAll("\\","\\\\").replaceAll("`","\\`").replaceAll(/\{(\w+):\?\}/g,(_,id)=>{
        const v=this.local(id);ensure(this.api.enums.has(v.t),"expected unit enum for Debug");
        return "$"+"{"+v.s+"}";
      });
      return val("string","`"+msg+"`");
    }
    if(x.kind==="binary"&&["&&","||"].includes(x.op)){
      return val("bool",as(this.expr(x.lhs),"bool")+" "+x.op+" "+as(this.expr(x.rhs),"bool"));
    }
    if(x.kind==="unary"){
      const v=this.expr(x.value);
      if(x.op==="&")return v;
      if(x.op==="!")return val("bool","!"+as(v,"bool"));
    }
    if(x.kind==="if"&&x.no){
      const test=as(this.expr(x.test),"bool"),a=this.expr(single(x.yes)),b=this.expr(single(x.no));
      return val(a.t,test+" ? "+a.s+" : "+as(b,a.t));
    }
    ensure(x.kind==="call","unsupported clock expression "+x.kind);
    const {callee,args}=x;
    if(callee.kind==="field"&&!callee.types.length)return this.method(this.expr(callee.base),callee.key,args);
    ensure(callee.kind==="path","expected function path");
    const p=path(callee.path);
    if(p.join("::")==="Instant::now"&&!args.length)return val("Instant","Instant.now()");
    if(p.join("::")==="Some"&&args.length===1)return val("Instant | null",as(this.expr(args[0]),"Instant"));
    if(p.join("::")==="Lock::new"&&expected?.startsWith("Lock<FxHashSet<")&&args.length===1){
      const a=args[0];
      ensure(a.kind==="call"&&!a.args.length&&a.callee.kind==="path"&&path(a.callee.path).join("::")==="FxHashSet::default",
        "expected a fresh hash set");
      return val(expected,"Lock.new(FxHashSet.default())");
    }
    ensure(p.length===2,"expected associated function");
    return this.invoke(p[0],p[1],undefined,args);
  }
  private when(x:Extract<Expr,{kind:"if"}>):string{
    const {yes,test}=x;
    ensure(yes.kind==="block"&&!yes.modifier&&!yes.label&&!x.no,"unsupported clock condition");
    const saved=new Map(this.locals);
    let prefix="",head="",condition;
    if(test.kind==="bind"){
      const match=shape(test.pattern,"Some(@id)"),v=as(this.expr(test.value),"Instant | null");
      ensure(match,"expected Some binding");
      const id=match.id;
      if(v!==id){
        this.define(id,"Instant");
        prefix="const "+id+" = "+v+";\n";
      }else this.locals.set(id,"Instant");
      condition=id;
      if(this.fn===this.record.drop){
        ensure(!this.consumes&&test.value.kind==="field"&&v.startsWith("this."),"expected owned guard state");
        this.consumes=true;
        head=v+" = null;\n";
      }
    }else condition=as(this.expr(test),"bool");
    const body=this.statements(yes.statements,false);
    this.locals=saved;
    return prefix+"if ("+condition+") {\n"+indent(head+body)+"\n}";
  }
  private statements(items:Statement[],returns:boolean):string{
    const last=items.at(-1);
    ensure(!returns||last?.kind==="expr"&&!last.semi,"missing return");
    return items.map(s=>{
      ensure(!s.attrs.length&&s.kind!=="item","unsupported clock statement");
      if(s.kind==="let"){
        const match=shape(s.pattern,"@name")??shape(s.pattern,"mut @name");
        ensure(match&&s.value&&!s.annotation&&!s.otherwise,"unsupported clock binding");
        const v=this.expr(s.value),using=v.t.startsWith("borrow_mut:");
        ensure(using===s.pattern.includes("mut")&&!v.t.startsWith("borrow:"),"invalid guard lifetime");
        this.define(match.name,v.t);
        return (using?"using ":"const ")+match.name+" = "+v.s+";";
      }
      if(s.value.kind==="if"&&(!returns||s!==last))return this.when(s.value);
      const v=this.expr(s.value);
      if(returns&&s===last)return "return "+as(v,this.result)+";";
      ensure(v.t==="void"||v.t==="never","unexpected expression");
      return v.s+";";
    }).join("\n");
  }
  render(){
    const m=this.fn;
    const args=m.params.map(p=>{
      const t=this.api.type(p.type.join(""),this.owner);
      this.define(p.name,t);
      return p.name+": "+t;
    });
    if(this.getter)args.unshift("self: "+this.owner);
    const body=this.statements(new BodyReader(m.body!).read(),this.result!=="void");
    const access=m.name==="drop"||m.decl.vis||!m.receiver?"":"private ";
    const head=access+(!m.receiver||this.getter?"static ":"")+m.name+"("+args.join(", ")+")";
    const code=head+(this.result==="void"?"":": "+this.result)+" {\n"+indent(body)+"\n}";
    if(m!==this.record.drop)return code;
    ensure(this.consumes&&this.record.private,"unverified Drop");
    return code+"\n[Symbol.dispose]() { this.drop(); }";
  }
}

export function clockRecords(tokens:Row,ctx:RecordIndex){
  const api=new ClockInputs(ctx,tokens.filter(t=>!t.startsWith("//")));
  const parts=api.order.map(name=>{
    const unit=api.enums.get(name);
    if(unit)return "export enum "+name+" { "+unit.map(v=>v+' = "'+v+'"').join(", ")+" }";
    const rec=api.records.get(name)!;
    const args=[...rec.fields].map(([id,t])=>(rec.private?"private ":"readonly ")+id+": "+api.type(t,name));
    const init=(rec.private?"private ":"")+"constructor("+args.join(", ")+") {}";
    const methods=[...rec.methods.values(),...rec.drop?[rec.drop]:[]].map(m=>new ClockBody(api,name,m).render());
    return "export class "+name+" {\n"+[init,...methods].map(indent).join("\n\n")+"\n}";
  });
  return ['import { Instant, FxHashSet, Lock, bool, u128 } from "@rc2ts/host";',
    'import { '+api.receiver.name+' } from "'+api.contract()+'";',"",
    ...tokens.filter(t=>t.startsWith("//")).map(t=>t.replace(/[\r\u2028\u2029]/g," ")),
    parts.join("\n\n"),""].join("\n");
}

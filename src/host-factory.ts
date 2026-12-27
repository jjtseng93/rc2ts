// Public records whose associated constructors consume a slice of
// arguments. The interface describes their stored fields and the namespace
// keeps the Rust inherent methods callable as Type.method(...).
import {BodyReader,type Expr} from "./body-syntax";
import {ensure} from "./body-inputs";
import {HostCalls,checked,value,type Value} from "./host-calls";
import {HostTypes} from "./host-types";
import {functionHeader,parameter,parts,type Row} from "./item-syntax";
import {indent,stringToken} from "./record-code";
import {recordFields,typeName} from "./record-fields";
import {ref,sameType,type Definition,type Ref} from "./record-schema";
import {groupEnd} from "./rust";
import {visibility,type Visibility} from "./use";

type Factory=Definition&{vis:Visibility;comments:Row;methods:Row[]};
const vector=ref("Vec",[ref("String")]);
function plain(x:Expr){
  ensure(x.kind==="path"&&!x.path.qualifier&&x.path.args.every(a=>!a.length)&&x.path.segments.length===1,
    "expected a local identifier");
  return x.path.segments[0];
}
function single(b:Expr){
  ensure(b.kind==="block"&&!b.label&&!b.modifier&&b.statements.length===1,"expected a single statement");
  const [s]=b.statements;
  ensure(s.kind==="expr"&&!s.attrs.length,"unsupported branch");
  return s.value;
}

class Constructor {
  private vars=new Map<string,Value>();
  private slice=(x:Expr)=>this.tokens.slice(x.at,x.end);
  private expr=(x:Expr,vars=this.vars)=>new HostCalls(this.ctx,vars).expr(this.slice(x));
  constructor(readonly ctx:HostTypes,readonly d:Factory,readonly tokens:Row){}
  private env(x:Extract<Expr,{kind:"match"}>,expected:Ref){
    const subject=this.expr(x.value);
    ensure(subject.type.name==="Env"&&sameType(expected,vector)&&x.arms.length===3&&
      x.arms.every(a=>!a.guard&&!a.attrs.length),"unsupported environment result");
    const [ok,absent,invalid]=x.arms,op=this.ctx.prelude("Ok"),err=this.ctx.prelude("Err");
    const key=this.ctx.binding(ok.pattern[2]);
    ensure(ok.pattern.join("")==="Ok("+key+")"&&ok.pattern.length===4,"expected Ok");
    const nested=new Map(this.vars);
    nested.set(key,value("String",key));
    const okValue=checked(this.expr(ok.body,nested),expected);
    const optional=absent.pattern.slice(2,-3).filter(k=>k!=="::"),name=this.ctx.binding(invalid.pattern.at(-3)!);
    const path=optional.join("::");
    ensure(path==="std::env::VarError"&&this.ctx.scope.find(optional)?.external===path&&
      absent.pattern.join("")==="Err("+path+"::NotPresent)"&&invalid.pattern.join("")==="Err("+path+"::NotUnicode("+name+"))",
      "unexpected VarError arm");
    const empty=this.expr(absent.body);
    ensure(empty.type.name==="Vec"&&empty.type.args[0].name==="_"&&empty.code==="[]","expected vec![]");
    const failure=invalid.body.kind==="block"?single(invalid.body):invalid.body;
    ensure(failure.kind==="macro"&&failure.path.segments.join("")==="panic"&&!failure.path.qualifier&&
      failure.path.args.every(a=>!a.length)&&this.ctx.scope.prelude("panic"),"expected a panic");
    const [message,arg,extra]=parts(failure.input),s=message?.length===1?stringToken(message[0]):undefined;
    ensure(s!==undefined&&s.split("{:?}").length===2&&!/[{}]/.test(s.replace("{:?}",""))&&
      arg?.length===1&&arg[0]===name&&!extra,"invalid panic capture");
    const panic=this.ctx.use("panic_env","panic"),match=this.ctx.use("match_env","match"),e=optional.join(".");
    return match+"("+subject.code+",\n"+indent([
      "["+op+", "+key+" => "+okValue+"],",
      "["+err+", "+e+".NotPresent, () => "+empty.code+"],",
      "["+err+", "+e+".NotUnicode, "+name+" => {",
      "    "+panic+"("+JSON.stringify(s)+", "+name+");",
      "}],",
    ].join("\n"))+"\n)";
  }
  private record(x:Expr){
    ensure(x.kind==="struct"&&!x.path.qualifier&&x.path.args.every(a=>!a.length)&&x.path.segments.length===1&&
      ["Self",this.d.name].includes(x.path.segments[0])&&!x.defaults&&!x.base,"expected a record literal");
    const left=new Map(this.d.fields),out:Row=[];
    for(const field of x.fields){
      const f=left.get(field.name),v=field.value;
      ensure(f&&left.delete(field.name)&&!field.attrs.length,"unexpected field "+field.name);
      const init=v?v.kind==="match"?this.env(v,f.ref):checked(this.expr(v),f.ref):
        checked(this.vars.get(field.name)??value("missing",""),f.ref);
      out.push(field.name+(init===field.name?"":": "+init)+",");
    }
    ensure(!left.size,"missing record field");
    return "{\n"+indent(out.join("\n"))+"\n}";
  }
  private returned(x:Expr,vars:Map<string,Value>){
    ensure(x.kind==="call"&&x.args.length===1,"expected a Result constructor");
    const op=plain(x.callee);
    ensure(op==="Ok"||op==="Err","invalid result");
    const result=this.expr(x.args[0],vars);
    const t=op==="Ok"?ref(this.d.name,[],this.d):ref("String");
    return "return "+this.ctx.prelude(op)+"("+checked(result,t)+");";
  }
  private set(x:Expr,vars:Map<string,Value>){
    ensure(x.kind==="binary"&&x.op==="="&&x.lhs.kind==="field"&&!x.lhs.types.length,"expected field update");
    const base=vars.get(plain(x.lhs.base)),field=this.d.fields!.get(x.lhs.key);
    ensure(base?.writable&&base.type.def===this.d&&field,"invalid assignment");
    return base.code+"."+field.name+" = "+checked(this.expr(x.rhs,vars),field.ref)+";";
  }
  private select(x:Extract<Expr,{kind:"match"}>,vars:Map<string,Value>){
    const subject=checked(this.expr(x.value,vars),"str"),cases:Row=[],seen=new Set<string>();
    for(const [i,{attrs,pattern,guard,body}] of x.arms.entries()){
      ensure(!attrs.length&&!guard&&pattern.length===1,"unsupported string pattern");
      const other=pattern[0]==="_",label=stringToken(pattern[0]);
      ensure(other=== (i===x.arms.length-1)&&(other||label!==undefined&&!seen.has(label)),"missing or duplicate option");
      if(label!==undefined)seen.add(label);
      const head=other?"default: ":"case "+JSON.stringify(label)+": ";
      if(body.kind==="jump"&&body.op==="return"&&body.value&&!body.label)
        cases.push(head+this.returned(body.value,vars));
      else cases.push(head+this.set(body,vars)+" break;");
    }
    ensure(seen.size,"empty option match");
    return "switch ("+subject+") {\n"+indent(cases.join("\n"))+"\n}";
  }
  private loop(x:Extract<Expr,{kind:"loop"}>){
    ensure(!x.label&&x.op==="for"&&x.pattern?.length===1&&x.input&&x.body.kind==="block"&&!x.body.modifier&&!x.body.label,
      "unsupported loop");
    const name=this.ctx.binding(x.pattern[0]),input=this.expr(x.input);
    ensure(!this.vars.has(name)&&sameType(input.type,ref("[]",[ref("String")])),"expected a string slice");
    const vars=new Map(this.vars),lines:Row=[];
    vars.set(name,value("StringRef",name));
    for(const s of x.body.statements){
      ensure(s.kind==="expr"&&!s.attrs.length,"invalid iteration statement");
      const e=s.value;
      if(e.kind==="if"&&!e.no){
        const jump=single(e.yes);
        ensure(jump.kind==="jump"&&jump.op==="continue"&&!jump.label&&!jump.value,"unsupported loop branch");
        lines.push("if ("+checked(this.expr(e.test,vars),"bool")+") {\n    continue;\n}");
      }else if(e.kind==="match")lines.push(this.select(e,vars));
      else lines.push(this.set(e,vars));
    }
    return "for (let "+name+" of "+input.code+") {\n"+indent(lines.join("\n"))+"\n}";
  }
  code(params:Row[]){
    const inputs=params.map(p=>{
      const arg=parameter(p);
      ensure(arg&&!arg.mutable&&!this.vars.has(arg.name),"unsupported parameter");
      const name=this.ctx.binding(arg.name),t=this.ctx.read(arg.type);
      ensure(sameType(t,ref("[]",[ref("String")]))||t.name==="str","expected text or a shared slice");
      this.vars.set(name,value(t,name));
      return name+": "+this.ctx.type(t);
    });
    const body=new BodyReader(this.tokens).read(),last=body.pop(),out:Row=[];
    for(const s of body){
      ensure(!s.attrs.length,"statement attribute");
      if(s.kind==="let"){
        ensure(s.value&&!s.otherwise&&!s.annotation&&s.pattern.length===2&&s.pattern[0]==="mut","expected mutable record");
        const id=this.ctx.binding(s.pattern[1]),literal=this.record(s.value);
        ensure(!this.vars.has(id),"conflicting binding");
        this.vars.set(id,value(ref(this.d.name,[],this.d),id,true));
        out.push("let "+id+": "+this.d.name+" = "+literal+";");
      }else{
        ensure(s.kind==="expr"&&s.value.kind==="loop","unsupported statement");
        out.push(this.loop(s.value));
      }
    }
    ensure(last?.kind==="expr"&&!last.attrs.length&&!last.semi,"missing Result tail");
    out.push(this.returned(last.value,this.vars));
    return "("+inputs.join(", ")+"): "+this.ctx.prelude("Result")+"<"+this.d.name+", String> {\n"+indent(out.join("\n"))+"\n}";
  }
}

export function factories(ctx:HostTypes,defs:Iterable<Factory>){
  const code:Row=[];
  for(const d of defs){
    ensure(d.vis&&d.fields&&d.methods.length,"expected exported data");
    const {row,start}=d.decl!;
    if(code.length)code.push("");
    code.push(...d.comments,"export interface "+d.name+" {");
    for(const [k,f] of recordFields(row.slice(start+3,-1))){
      const t=ctx.read(f.type);
      ensure(f.vis&&!f.initial&&(t.name==="bool"||sameType(t,vector)),"unsupported record field");
      d.fields.set(typeName(k),{...f,ref:t});
      code.push("    "+k+": "+ctx.type(t)+";");
    }
    code.push("}","","export namespace "+d.name+" {");
    const methods=new Set<string>();
    for(const tokens of d.methods){
      const comments=tokens.filter(t=>t.startsWith("//")),input=tokens.filter(t=>!t.startsWith("//"));
      code.push(...comments.map(c=>"    "+c));
      for(let i=0;i<input.length;){
        const vis=visibility(input,i),fn=functionHeader(input,vis.end);
        ensure(vis.scope&&fn&&!fn.generics.length&&!fn.predicates.length&&!methods.has(fn.name)&&
          fn.result.join("")==="Result<Self,String>"&&input[fn.body]==="{","invalid result constructor");
        methods.add(fn.name);
        i=groupEnd(input,fn.body);
        const body=new Constructor(ctx,d,input.slice(fn.body+1,i-1));
        code.push(indent("export function "+typeName(fn.name)+body.code(fn.params)));
      }
    }
    code.push("}");
  }
  return code;
}

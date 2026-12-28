import {ensure} from "./body-inputs";
import {BodyReader,type Expr,type Statement} from "./body-syntax";
import {attributeComment} from "./item-attributes";
import {binding} from "./host-project";
import {functionHeader,type Row} from "./item-syntax";
import {indent} from "./record-code";
import {attributes,type RecordIndex} from "./record-index";
import {shape} from "./record-repetitions";
import {groupEnd} from "./rust";
import {ToolInputs} from "./tool-command-inputs";
import {as,local,ToolValues} from "./tool-command-values";

class ToolBody extends ToolValues{
  constructor(input:ToolInputs,test:boolean,readonly row:Row,readonly result="void"){super(input,test);}
  slice(x:Expr){return this.row.slice(x.at,x.end);}
  private propagate(id:string,x:Expr){
    ensure(x.kind==="call"&&x.callee.kind==="field"&&!x.callee.types.length,"unsupported ? operand");
    const expr=as(this.expr(x.callee.base),"OutputResult");
    const k=x.callee.key;
    if(k==="ok"&&!x.args.length&&this.result==="Option<PathBuf>"){
      this.declare(id,"Output");
      return "const "+id+" = "+expr+".value;\nif (!"+id+") return null;";
    }
    const [fn]=x.args;
    ensure(k==="map_err"&&x.args.length===1&&fn.kind==="closure"&&!fn.move&&!fn.result&&
      fn.params.length===1&&fn.params[0].length===1,"unsupported process error");
    const error=fn.params[0][0];
    this.declare(error,"IoError");
    const value=this.expr(fn.body);
    ensure(value.t.startsWith("Error:")&&this.result==="Result<(PathBuf,String),"+value.t.slice(6)+">","wrong error type");
    this.locals.delete(error);
    this.declare(id,"Output");
    return ["const $"+id+" = "+expr+";","if (!$"+id+".value) {","    const "+error+" = $"+id+".error;",
      "    return Err("+value.s+");","}","const "+id+" = $"+id+".value;"].join("\n");
  }
  private let(s:Extract<Statement,{kind:"let"}>){
    const {pattern,value,otherwise}=s;
    ensure(value&&!s.annotation,"missing process initializer");
    if(otherwise){
      const m=shape(pattern,"@error::@kind { @field, .. }"),id=local(value);
      ensure(m&&this.get(id).t==="Error:"+m.error&&
        this.scope.find([m.error])?.owner===this.input.owner.find([m.error])?.owner&&
        otherwise.kind==="block"&&otherwise.statements.length===1,"unsupported let else");
      const field=this.input.diagnostic(m.error).get(m.kind)?.fields?.get(m.field);
      const [fail]=otherwise.statements;
      ensure(field&&this.input.field(field.type)==="string"&&fail.kind==="expr"&&!fail.attrs.length,"expected failure");
      const code=as(this.expr(fail.value),"never");
      this.declare(m.field,"str");
      return 'if (!("'+m.kind+'" in '+id+')) '+code+';\nconst { '+m.field+' } = '+id+'.'+m.kind+';';
    }
    const pair=shape(pattern,"(@left,@right)")??shape(pattern,"(_,@right)",{left:"_"})??
      shape(pattern,"(@left,_)",{right:"_"});
    if(pair){
      const rhs=as(this.expr(value),"Pair");
      const fields=[pair.left,pair.right].flatMap((name,i)=>{
        if(name==="_")return [];
        this.declare(name,i?"String":"PathBuf");
        return ["v"+i+": "+name];
      });
      return "const { "+fields.join(", ")+" } = "+rhs+";";
    }
    const m=shape(pattern,"mut @id")??shape(pattern,"@id");
    ensure(m,"invalid process binding "+pattern.join(""));
    const {id}=m;
    if(value.kind==="try")return this.propagate(id,value.value);
    const v=this.expr(value);
    if(this.locals.has(id)){
      ensure(this.locals.get(id)==="String"&&v.t==="String","invalid shadow");
      return id+" = "+v.s+";";
    }
    this.declare(id,v.t);
    return (v.t==="String"||pattern.length===2?"let ":"const ")+id+" = "+v.s+";";
  }
  private ret(x:Expr){
    const v=this.expr(x);
    if(v.t==="None"&&this.result==="Option<PathBuf>"||
       this.result.startsWith("Result<")&&(v.t==="Ok"||v.t.startsWith("Error:")&&v.s.startsWith("Err(")&&
         this.result==="Result<(PathBuf,String),"+v.t.slice(6)+">"))return "return "+v.s+";";
    return "return "+as(v,this.result)+";";
  }
  private branch(x:Expr,tail:boolean,head=""):string{
    ensure(x.kind==="block"&&!x.label&&!x.modifier,"expected plain block");
    return "{\n"+indent(head+this.body(x.statements,tail))+"\n}";
  }
  private cond(x:Extract<Expr,{kind:"if"}>,tail:boolean):string{
    const pop=shape(this.slice(x),"if let Some(b'\\n')=@id.last(){let _=@id.pop().unwrap();}");
    if(pop&&!tail){
      const id=as(this.get(pop.id),"Uint8Array");
      return "if ("+id+"["+id+".length - 1] === 10) "+id+" = Uint8Array.prototype.subarray.call("+id+", 0, -1);";
    }
    const saved=new Map(this.locals);
    let prefix="",condition,head="";
    ensure(!tail||x.no,"missing return branch");
    if(x.test.kind==="bind"){
      const m=shape(x.test.pattern,"Some(@id)"),v=this.expr(x.test.value);
      ensure(m&&this.scope.prelude("Some"),"invalid Some pattern");
      if(v.t==="Next"){
        const name=local(x.test.value);
        this.declare(m.id,"str");
        condition=name+".value !== null";
        head="const "+m.id+" = "+name+".value;\n";
      }else{
        this.declare(m.id,"PathBuf");
        prefix="const "+m.id+" = "+as(v,"Option<PathBuf>")+";\n";
        condition=m.id+" !== null";
      }
    }else condition=as(this.expr(x.test),"bool");
    const yes=this.branch(x.yes,tail,head);
    this.locals=new Map(saved);
    const no=x.no?" else "+this.branch(x.no,tail):"";
    this.locals=saved;
    return prefix+"if ("+condition+") "+yes+no;
  }
  body(stmts:Statement[]=new BodyReader(this.row).read(),required=this.result!=="void"):string{
    const last=stmts.at(-1);
    ensure(!required||last?.kind==="expr"&&!last.semi,"missing return value");
    return stmts.map(s=>{
      ensure(!s.attrs.length&&s.kind!=="item","invalid command statement");
      if(s.kind==="let")return this.let(s);
      const x=s.value,tail=required&&s===last;
      if(x.kind==="if")return this.cond(x,tail);
      if(x.kind==="jump"&&x.op==="return"&&!x.label&&x.value)return this.ret(x.value);
      if(tail)return this.ret(x);
      return as(this.expr(x),"void")+";";
    }).join("\n");
  }
}

export function toolCommandTests(tokens:Row,ctx:RecordIndex){
  const t=tokens.filter(v=>!v.startsWith("//"));
  ensure(shape(t.slice(0,5),"use super::*;"),"expected parent glob");
  const input=new ToolInputs(ctx),tests:Row=[],calls:Row=[];
  for(let i=5;i<t.length;){
    const {attrs,end}=attributes(t,i),h=functionHeader(t,end);
    const ignored=attrs.find(a=>a[0]==="ignore");
    ensure(attrs.filter(a=>a.length===1&&a[0]==="test").length===1&&attrs.every(a=>a.length===1&&a[0]==="test"||
      a[0]==="ignore"&&(a.length===1||a.length===3&&a[1]==="="))&&h&&!h.params.length&&!h.result.length&&
      !h.predicates.length&&!h.generics.length&&t[h.body]==="{","unsupported command test");
    const finish=groupEnd(t,h.body),name=binding(h.name);
    const fn=new ToolBody(input,true,t.slice(h.body+1,finish-1)),body=fn.body();
    tests.push((ignored?attributeComment(["#","[",...ignored,"]"])+"\n":"")+"export "+(fn.async?"async ":"")+"function "+name+"() {\n"+indent(body)+"\n}");
    if(!ignored)calls.push((fn.async?"await ":"")+name+"();");
    i=finish;
  }
  ensure(calls.length,"no active tool tests");
  for(const op of input.functions.values()){
    const fn=new ToolBody(input,false,op.body,op.result);
    const params=op.params.map(({id,t})=>{fn.declare(id,t);return id+": "+t;});
    const result=op.result.replace("Option<PathBuf>","PathBuf | null").replace("(PathBuf,String)","{ v0: PathBuf, v1: String }");
    op.ts=(input.imports.has(op.name)?"export ":"")+"function "+op.name+"("+params.join(", ")+"): "+result+" {\n"+indent(fn.body())+"\n}";
  }
  const path=input.finish();
  return ['import { '+[...input.imports].join(", ")+' } from "'+path+'";',
    'import { assert, assert_eq, unwrap, unwrapOption, unwrap_err, env } from "@rc2ts/host";',"",
    ...tokens.filter(v=>v.startsWith("//")).map(v=>v.replace(/[\r\u2028\u2029]/g," ")),
    tests.join("\n\n"),"","if (import.meta.main) {",indent(calls.join("\n")),"}",""].join("\n");
}

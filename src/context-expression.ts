// Expressions in a projected context use the normal body parser. All
// non-local paths and member operations have to be resolved by the
// lexical owner. A selector never supplies code for an entire method.
import {BodyReader,type Expr,type Path,type Statement} from "./body-syntax";
import {readPattern,type Pattern} from "./body-pattern";
import {ensure} from "./body-inputs";
import {sameProjectedType} from "./body-obligations";
import {ident,term,type Term} from "./body-values";
import {parts,type Row} from "./item-syntax";
import {indent,stringToken} from "./record-code";

export type Operand={ts:string;type:Term;mutable?:boolean};
export type ContextOperations={
  scope:{prelude:(id:string)=>boolean};
  path:(path:Row)=>Operand;
  call:(path:Row,args:Operand[])=>Operand;
  method:(on:Operand,field:string,args:Operand[])=>Operand;
  field:(on:Operand,field:string)=>Operand;
  record:(path:Row,fields:Map<string,Operand>)=>Operand;
  variant:(ty:Term,p:Pattern)=>string;
  spell:(ty:Term)=>string;
  assertion:()=>string;
  reserved?:(name:string)=>boolean;
};
function simple(p:Path){
  ensure(!p.qualifier&&p.args.every(a=>!a.length),"qualified expression in context");
  return p.segments;
}
function unit(t:Term){return !t.binding&&!t.parameter&&t.name==="()";}
export class ContextExpression{
  constructor(private readonly ops:ContextOperations,private locals:Map<string,Operand>,
              private readonly notes?:ReadonlyMap<number,Row>){}
  private expr(e:Expr):Operand{
    const {ops}=this;
    switch(e.kind){
      case "group":return this.expr(e.inner);
      case "path":{
        const p=simple(e.path);
        if(p.length===1&&this.locals.has(p[0]))return this.locals.get(p[0])!;
        return ops.path(p);
      }
      case "field":
        ensure(!e.types.length,"field with type arguments");
        return ops.field(this.expr(e.base),e.key);
      case "call":{
        const c=e.callee;
        if(c.kind==="field"&&!c.types.length)return ops.method(this.expr(c.base),c.key,e.args.map(a=>this.expr(a)));
        ensure(c.kind==="path","expected a named context call");
        const path=simple(c.path);
        ensure(!this.locals.has(path[0]),"shadowed context call "+path[0]);
        return ops.call(path,e.args.map(a=>this.expr(a)));
      }
      case "struct":{
        ensure(!e.base&&!e.defaults,"record update in context");
        const fields=new Map<string,Operand>();
        for(const f of e.fields){
          const v=f.value?this.expr(f.value):this.locals.get(f.name);
          ensure(v&&!fields.has(f.name)&&!f.attrs.length,"unverified record field "+f.name);
          fields.set(f.name,v);
        }
        return ops.record(simple(e.path),fields);
      }
      case "macro":{
        const p=simple(e.path);
        ensure(p.length===1&&ops.scope.prelude(p[0]),"unverified macro "+p.join("::"));
        const args=parts(e.input,true);
        const expression=(r:Row)=>{
          const list=new BodyReader(r).read(),s=list[0];
          ensure(list.length===1&&s.kind==="expr"&&!s.semi&&!s.attrs.length,"expected one macro argument");
          return this.expr(s.value);
        };
        if(p[0]==="vec"){
          const values=args.map(expression),first=values[0];
          ensure(first&&!unit(first.type)&&values.every(v=>sameProjectedType(v.type,first.type)),
            "different context vector items");
          return {ts:"["+values.map(v=>v.ts).join(", ")+"]",type:term("Vec",first.type)};
        }
        ensure(p[0]==="assert"&&args.length===2&&args[1].length===1,"unsupported context macro "+p[0]);
        const input=expression(args[0]),message=stringToken(args[1][0]);
        ensure(sameProjectedType(input.type,term("bool"))&&message&&!/[{}]/.test(message),"unsupported assertion format");
        return {ts:ops.assertion()+"("+input.ts+", "+JSON.stringify(message)+")",type:term("()")};
      }
      default:throw SyntaxError("unsupported projected expression "+e.kind);
    }
  }
  private condition(e:Expr){
    if(e.kind==="bind"){
      const on=this.expr(e.value),tag=this.ops.variant(on.type,readPattern(e.pattern));
      return on.ts+".tag === "+JSON.stringify(tag);
    }
    const t=this.expr(e);
    ensure(sameProjectedType(t.type,term("bool")),"invalid context condition");
    return t.ts;
  }
  private branch(e:Expr,tail?:string){
    ensure(e.kind==="block"&&!e.modifier&&!e.label,"unsupported context block");
    return new ContextExpression(this.ops,new Map(this.locals),this.notes).render(e.statements,tail);
  }
  private result(e:Expr,out:Row,tail?:string):Term{
    if(e.kind==="if"){
      ensure(!tail||e.no,"conditional value needs an else branch");
      const test=this.condition(e.test),yes=this.branch(e.yes,tail),no=e.no&&this.branch(e.no,tail);
      ensure(!no||sameProjectedType(yes.type,no.type),"incompatible context branches");
      out.push("if ("+test+") {\n"+indent(yes.ts)+"\n}"+(no?" else {\n"+indent(no.ts)+"\n}":""));
      return yes.type;
    }
    if(e.kind==="binary"&&e.op==="="&&e.lhs.kind==="path"){
      const p=simple(e.lhs.path),dst=this.locals.get(p[0]),src=this.expr(e.rhs);
      ensure(!tail&&p.length===1&&dst?.mutable&&sameProjectedType(dst.type,src.type),"incorrect context assignment");
      out.push(dst.ts+" = "+src.ts+";");
      return term("()");
    }
    const v=this.expr(e);
    ensure(tail?!unit(v.type):unit(v.type),"invalid statement in context");
    out.push((tail??"")+v.ts+";");
    return v.type;
  }
  render(list:Statement[],tail?:string):Operand{
    const out:Row=[];
    let result=term("()");
    for(const [i,s] of list.entries()){
      if(this.notes)out.push(...this.notes.get(s.at)??[]);
      ensure(!s.attrs.length,"unverified context attribute");
      if(s.kind==="let"){
        const p=readPattern(s.pattern);
        ensure(p.kind==="binding"&&!p.byRef&&!p.sub&&!p.pinned&&s.value&&!s.annotation&&!s.otherwise,
          "invalid context binding");
        let name=ident(p.name);
        const names=new Set(Array.from(this.locals.values(),v=>v.ts));
        while(names.has(name)||this.ops.reserved?.(name))name+="$";
        let type:Term;
        if(this.notes)out.push(...this.notes.get(s.value.at)??[]);
        if(s.value.kind==="if"){
          const block:Row=[];
          type=this.result(s.value,block,name+" = ");
          out.push("let "+name+": "+this.ops.spell(type)+";",...block);
        }else{
          const v=this.expr(s.value);
          while(names.has(name)||this.ops.reserved?.(name))name+="$";
          ensure(!unit(v.type),"let requires a value");
          type=v.type;
          out.push((p.mutable?"let ":"const ")+name+" = "+v.ts+";");
        }
        this.locals.set(p.name,{ts:name,type,mutable:p.mutable});
      }else{
        ensure(s.kind==="expr","nested declaration in context");
        const target=i===list.length-1&&!s.semi?tail:undefined;
        result=this.result(s.value,out,target);
      }
    }
    ensure(!tail||!unit(result),"missing projected result");
    return {ts:out.join("\n"),type:result};
  }
}

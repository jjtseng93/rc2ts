import {outside,parts,type Row} from "./item-syntax";
import {check,Expressions,item,signature} from "./linked-expr";
import {bindings,instance,read,show,type Context,type RecordType} from "./linked-model";
import {value,type Scope} from "./ordered-expr";
import {root,ty,type Ty} from "./ordered-types";
import type {Method} from "./receiver-types";
import {indent} from "./record-code";
import {typeName} from "./record-fields";
import {shape} from "./record-repetitions";
import {groupEnd} from "./rust";
import {need} from "./traversal-model";

export class Body extends Expressions {
  readonly vars:Map<string,Ty>;
  readonly result:Ty;
  constructor(c:Context,readonly notes:(n:number)=>Row,readonly fn:Method,readonly at:number,m?:RecordType,vars?:Map<string,Ty>){
    super(c,m);
    this.vars=vars??(m?bindings(m,instance(m)):new Map());
    this.result=this.type(fn.result);
  }
  type(r:Row){return read(r,this.c,this.vars);}
  pattern(r:Row,t:Ty,env:Scope,split=false,indexed=false):string{
    if(r[0]==="("&&groupEnd(r,0)===r.length){
      const args=parts(r.slice(1,-1)),x=root(t);
      need(x.name==="tuple"&&args.length===x.args.length,"wrong pattern arity");
      const params=args.map((a,i)=>this.pattern(a,x.args[i],env));
      // Reading tuple positions directly keeps unrelated element types
      // distinct through stack pops and projections in a map callback.
      if(indexed&&!split)return "{ "+params.flatMap((k,i)=>k==="_"?[]:[i+": "+k]).join(", ")+" }";
      const body=params.join(", ");
      return split?body:"["+body+"]";
    }
    const mut=r[0]==="mut";
    need(r.length===1+Number(mut),"unsupported pattern");
    const k=r.at(-1)!;
    return k==="_"?"_":this.bind(k,value(k,t,mut),env);
  }
  override closure(r:Row,env:Scope,input:Ty,output:Ty,split=false){
    const end=outside(r,"|",1),locals=new Map(env);
    need(r[0]==="|"&&end<r.length,"missing closure");
    const param=this.pattern(r.slice(1,end),input,locals,split,r.slice(1,end).includes("_"));
    const v=this.expr(r.slice(end+1),locals,output);
    return "("+param+") => "+v.code;
  }
  localFn(r:Row,env:Scope,pos:number){
    const end=outside(r,"|",1),locals=new Map(env),types:Ty[]=[];
    need(r[end+1]==="{"&&groupEnd(r,end+1)===r.length,"invalid closure");
    const args=parts(r.slice(1,end)).map(p=>{
      need(p[1]===":","missing type");
      const stack=shape(p.slice(2),"&mut Vec<_>"),actual=env.get(p[0]);
      let t:Ty;
      if(stack){
        need(actual?.mut&&root(actual.t).name==="Stack","missing stack input");t=actual.t;
      }else t=this.type(p.slice(2));
      types.push(t);
      return this.bind(p[0],value(p[0],t,!!stack),locals)+": "+this.later(()=>show(t));
    });
    const body=this.block(r.slice(end+2,-1),locals,pos+end+2);
    return value("("+args.join(", ")+") => {\n"+indent(body)+"\n}",ty("FnMut",...types,ty("void")));
  }
  localName(k:string,env:Scope){need(!env.has(k),"shadowed local");return k;}
  statement(r:Row,env:Scope,pos:number){
    const eq=outside(r,"=");
    if(r[0]==="let"){
      const mut=r[1]==="mut",k=r[1+Number(mut)],rhs=r.slice(eq+1);
      need(eq===2+Number(mut),"shadowed or uninitialized local");
      const v=rhs[0]==="|"?this.localFn(rhs,env,pos+eq+1):this.expr(rhs,env);
      const name=this.localName(k,env);
      if(name===k)this.bind(k,value(k,v.t,mut),env);
      else env.set(k,value(name,v.t,mut));
      return "let "+name+" = "+v.code+";";
    }
    if(r[0]==="return")return "return "+this.expr(r.slice(1),env,this.result).code+";";
    if(eq===r.length)return this.expr(r,env).code+";";
    const lhs=this.expr(r.slice(0,eq),env);
    need(lhs.mut,"immutable assignment");
    const rhs=this.expr(r.slice(eq+1),env,lhs.t);
    return (lhs.write?lhs.write(rhs.code):lhs.code+" = "+rhs.code)+";";
  }
  condition(op:string,r:Row,env:Scope,locals:Scope){
    if(op==="for"){
      const sep=outside(r,"in"),v=this.expr(r.slice(sep+1),env);
      const k=this.pattern(r.slice(0,sep),item(v.t,this.c),locals);
      return {test:"for (const "+k+" of "+v.code+")",prefix:""};
    }
    if(r[0]!=="let"){
      need(op==="if","expected while let");
      return {test:"if ("+this.expr(r,env,ty("bool")).code+")",prefix:""};
    }
    need(r[1]==="Some"&&r[2]==="(","unexpected refutable pattern");
    const end=groupEnd(r,2),pat=r.slice(3,end-1),rhs=r.slice(end+1);
    need(r[end]==="=","expected option binding");
    if(op==="while"){
      const call=shape(rhs,"@s.pop()"),v=call&&env.get(call.s);
      need(v?.mut&&root(v.t).name==="Stack","unknown stack");
      const k=this.pattern(pat,root(v.t).args[0],locals,false,true);
      return {test:"while (!"+v.code+".is_empty())",prefix:"let "+k+" = "+v.code+".pop();\n"};
    }
    const v=this.expr(rhs,env),t=root(v.t);
    need(t.name==="Option","expected optional value");
    const k=this.pattern(pat,t.args[0],locals),id=rhs.length===1?v.code:"$item";
    return {test:(rhs.length===1?"":"let "+id+" = "+v.code+";\n")+"if ("+id+" !== None)",prefix:"let "+k+" = "+id+";\n"};
  }
  extraStatement(_r:Row,_env:Scope,_pos:number):{code:string;length:number}|undefined{return;}
  block(row:Row,env:Scope,pos:number,ret?:Ty):string{
    const out:Row=[];
    let returns=false;
    for(let i=0;i<row.length;){
      out.push(...this.notes(pos+i+1));
      const op=row[i],extra=this.extraStatement(row.slice(i),env,pos+i);
      if(extra){out.push(extra.code);i+=extra.length;continue;}
      if(op==="if"||op==="while"||op==="for"){
        const j=outside(row,"{",i+1),end=groupEnd(row,j),alt=row[end]==="else",next=alt?groupEnd(row,end+1):end;
        const locals=new Map(env),head=row.slice(i+1,j),body=row.slice(j+1,end-1),other=row.slice(end+2,next-1);
        if(alt)need(op==="if"&&row[end+1]==="{","invalid else");
        if(ret&&next===row.length){
          need(alt&&head[0]!=="let","expected value branches");
          const test=this.expr(head,env,ty("bool"));
          out.push("return "+test.code+" ? "+this.expr(body,env,ret).code+" : "+this.expr(other,env,ret).code+";");
          returns=true;
        }else{
          const {test,prefix}=this.condition(op,head,env,locals);
          const yes=prefix+this.block(body,locals,pos+j+1);
          const no=alt?" else {\n"+indent(this.block(other,new Map(env),pos+end+2))+"\n}":"";
          out.push(test+" {\n"+indent(yes)+"\n}"+no);
        }
        i=next;
      }else{
        const end=outside(row,";",i);
        if(end===row.length){
          need(ret,"unexpected trailing value");
          out.push("return "+this.expr(row.slice(i),env,ret).code+";");returns=true;
        }else{
          out.push(this.statement(row.slice(i,end),env,pos+i));
          if(op==="return"&&end+1===row.length)returns=true;
        }
        i=end+1;
      }
    }
    need(!ret||returns,"missing result");return out.join("\n");
  }
  output(){return show(this.result);}
  render(trait="",extra="",exported=false){
    const {fn,owner}=this,env:Scope=new Map();
    if(owner&&fn.receiver)env.set("self",value("this",instance(owner),fn.receiver==="mut"));
    const params=fn.params.map(p=>{
      const t=this.type(p.type),name=this.bind(p.name,value(p.name,t,p.mutable),env);
      return name+": "+show(t);
    });
    const prefix=owner?(fn.decl.vis?"public ":trait||fn.receiver==="value"?"":"private ")+(fn.receiver?"":"static "):(exported?"export ":"")+"function ";
    const suffix=owner?(fn.receiver?"":signature(owner)):extra;
    const head=prefix+(owner?fn.name:typeName(fn.name))+suffix+"("+params.join(", ")+")"+(fn.result.length?": "+this.output():"");
    const start=this.at+fn.decl.row.length-fn.body!.length-1,pre=this.notes(start);
    const body=this.block(fn.body!,env,start,fn.result.length?this.result:undefined);
    return this.finish([...pre,head+" {",indent(body),"}"].join("\n"));
  }
}

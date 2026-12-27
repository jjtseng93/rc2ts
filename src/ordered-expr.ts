import {outside,parts,type Row} from "./item-syntax";
import {externalType,fresh,id,numericType,params,root,show,substitute,ty,unify,type Fn,type Generics,type OrderContext,type Ty} from "./ordered-types";
import {typedIntegerText} from "./package-constants";
import {recordInitializer} from "./record-syntax";
import {groupEnd} from "./rust";
import {need} from "./traversal-model";

export type Value={code:string;t:Ty;mut?:boolean;reference?:boolean;write?:(rhs:string)=>string};
export type Scope=Map<string,Value>;
export const value=(code:string,t:Ty,mut=false):Value=>({code,t,mut});
const infix=["..","||","&&","==","!=","<",">","+","-"];
const rank=(s:string)=>s==="-"?infix.indexOf("+"):infix.indexOf(s);
function operator(row:Row){
  let j=-1;
  for(let i=0;i<row.length;){
    const k=row[i];
    if(rank(k)>=0&&(j<0||rank(k)<=rank(row[j])))j=i;
    i=["(","[","{"].includes(k)?groupEnd(row,i):i+1;
  }
  return j;
}
export const numeric=numericType;
function node(t:Ty,c:OrderContext){return t.node??{...ty(t.name+'["'+c.api.slot+'"]'),key:true};}
export class OrderedExpr {
  private deferred:(()=>string)[]=[];
  constructor(readonly c:OrderContext,readonly current:Fn){}
  later(render:()=>string){return "\x01"+(this.deferred.push(render)-1)+"\x02";}
  finish(code:string){return code.replace(/\x01(\d+)\x02/g,(_,k)=>this.deferred[+k]());}
  type(r:Row,vars=this.current.vars){return externalType(r,this.c,vars);}
  bind(k:string,t:Ty,env:Scope,mut=false){
    need(!["self","Vec","Stack","Some","None","Idx","IndexVec","Range","Iterator","I","usize","u32","min","assert"].includes(k)&&
      !this.c.types.has(k)&&!this.c.fns.has(k)&&k!==this.c.idx.name,"shadowed binding "+k);
    const code=(env.has(k)?"$":"")+id(k);
    need(![...env.values()].some(v=>v.code===code),"ambiguous local "+code);
    const v=value(code,t,mut);env.set(k,v);return v;
  }
  graph(base:Value,name:string,rows:Row[],env:Scope){
    const g=root(base.t),m=this.c.api.methods.get(name);
    need(m&&rows.length===m.params,"unverified trait dispatch "+name);
    const args=rows.map(r=>this.expr(r,env,node(g,this.c)).code);
    const t=m.associated?node(g,this.c):m.result==="usize"?ty("usize"):ty("Iterator",node(g,this.c));
    return value(base.code+"."+name+"("+args.join(", ")+")",t);
  }
  invoke(base:Value,name:string,rows:Row[],env:Scope):Value{
    const t=root(base.t),[a,b]=t.args,code=base.code+"."+name;
    if(t.graph)return this.graph(base,name,rows,env);
    if(name==="index"&&!rows.length&&numeric(t))return value("I("+base.code+").index()",ty("usize"));
    if(name==="is_none"&&!rows.length&&t.name==="Option")return value(base.code+" === None",ty("bool"));
    if(name==="any"&&t.name==="Iterator"&&rows.length===1){
      const r=rows[0],locals=new Map(env);
      need(r[0]==="|"&&r[2]==="|","expected a unary closure");
      const k=this.bind(r[1],a,locals);
      return value(code+"("+k.code+" => "+this.expr(r.slice(3),locals,ty("bool")).code+")",ty("bool"));
    }
    if(name==="push"&&rows.length===1){
      need(base.mut&&["IndexVec","Vec","SmallVec","Stack"].includes(t.name),"invalid push");
      const indexed=t.name==="IndexVec";
      return value(code+"("+this.expr(rows[0],env,indexed?b:a).code+")",indexed?a:ty("void"));
    }
    need(!rows.length,"unknown arguments for "+name);
    const indexed=t.name==="IndexVec"||t.name==="IndexSlice";
    let result:Ty;
    if(name==="len"&&indexed)result=ty("usize");
    else if(name==="clone"&&t.name==="IndexVec")result=t;
    else if(name==="pop"&&base.mut&&["Stack","Vec"].includes(t.name))result=ty("Option",a);
    else if(name==="by_ref"&&base.mut&&t.name==="Iterator")result=ty("stream",a);
    else if(name==="iter_enumerated"&&indexed)result=ty("stream",ty("tuple",a,b));
    else if(name==="iter_mut"&&indexed&&base.mut)result=ty("mutable",b);
    else if(name==="iter"&&(indexed||t.name==="Vec"))result=ty("stream",indexed?b:a);
    else if(name==="array_windows"&&t.name==="SmallVec")result=ty("windows",ty("tuple",a,a));
    else if(name==="rev"&&["windows","Range"].includes(t.name))result=ty("stream",a);
    else throw SyntaxError("unknown "+t.name+" method "+name);
    return value(code+"()",result);
  }
  fnCall(fn:Fn,rows:Row[],env:Scope){
    const {params}=fn.fn;
    need(params.length===rows.length,"wrong function arity");
    const vars:Generics=new Map(),borrowed=new Set<string>();
    const args=params.map((p,i)=>{
      let r=rows[i];
      const raw=p.type,reference=raw[0]==="&",mut=reference&&raw[1]==="mut";
      const explicit=r[0]==="&",exclusive=explicit&&r[1]==="mut";
      need(!explicit||reference&&mut===exclusive,"unexpected argument borrow");
      if(explicit)r=r.slice(exclusive?2:1);
      const v=this.expr(r,env);
      need(!reference||explicit||v.reference,"missing argument borrow");
      if(mut){
        need(v.mut&&!borrowed.has(v.code),"invalid mutable reference");
        borrowed.add(v.code);
      }
      const name=raw[reference?(mut?2:1):0],bound=fn.vars.get(name);
      if(bound&&!vars.has(name)){
        const t=root(v.t);
        need(bound.graph?!!t.graph:bound.key&&numeric(t),"unsatisfied generic bound");
        vars.set(name,t);
      }
      unify(v.t,this.type(raw,vars));
      return v.code;
    });
    return value(id(fn.fn.name)+"("+args.join(", ")+")",this.type(fn.fn.result,vars));
  }
  construct(name:string,op:string,rows:Row[],env:Scope){
    const result=ty("IndexVec",fresh(),fresh()),[k,e]=result.args;
    const count=()=>this.expr(rows[1],env,ty("usize")).code;
    if(name==="IndexVec"){
      let args:string,explicit=true;
      if(op==="with_capacity"&&rows.length===1){
        explicit=false;
        args=this.expr(rows[0],env,ty("usize")).code+this.later(()=>{
          need(root(k).name===this.c.idx.name,"unverified index constructor");
          return ", "+show(k);
        });
      }else if(op==="from_elem_n"&&rows.length===2){
        args=this.expr(rows[0],env,e).code+", "+count();
      }else if(op==="from_fn_n"&&rows.length===2&&rows[0].join("")==="std::convert::identity"){
        unify(k,e);
        args="identity, "+count()+", "+this.later(()=>{
          need(root(k).name===this.c.idx.name,"unknown ordered identity key");
          return show(k);
        });
      }else if(op==="from_elem"&&rows.length===2){
        const exemplar=this.expr(rows[0],env,e),u=this.expr(rows[1],env);
        need(["IndexVec","IndexSlice"].includes(root(u.t).name)&&u.reference,"expected index universe");
        unify(k,root(u.t).args[0]);explicit=false;
        args=exemplar.code+", "+u.code;
      }else throw SyntaxError("unsupported indexed allocation");
      const prefix=this.later(()=>{
        const type=show(result),pos=type.indexOf("<");
        return type.slice(0,pos)+"."+op+(explicit?type.slice(pos):"");
      });
      return value(prefix+"("+args+")",result);
    }
    if(name==="Vec"&&op==="new"&&!rows.length)return value("Vec.new"+this.later(()=>params([e]))+"()",ty("Vec",e));
    if(op==="new"&&rows.length===1){
      const n=this.expr(rows[0],env,ty("usize"));
      if(name===this.c.idx.name)return value(name+".new("+n.code+")",{...ty(name),key:true});
      const t=this.current.vars.get(name);
      need(name==="Idx"||t?.key,"unknown key constructor");
      const target=t??fresh();
      return value("Idx.new"+this.later(()=>params([target]))+"("+n.code+")",target);
    }
    if(op==="default"&&!rows.length&&this.c.types.get(name)?.defaults)return value(name+".default()",ty(name));
    const info=this.c.types.get(name),variant=info?.variants.get(op);
    need(info&&variant?.tuple?.length===1&&rows.length===1,"unknown associated operation "+name+"::"+op);
    const t=ty(name,...[...info.vars.keys()].map(fresh)),vars=substitute(info.vars,t.args);
    const v=this.expr(rows[0],env,this.type(variant.tuple[0],vars));
    return value(name+"."+op+"("+v.code+")",t);
  }
  expr(r:Row,env:Scope,expected?:Ty):Value{
    const output=this.read(r,env);
    if(expected)unify(output.t,expected);
    return output;
  }
  private read(r:Row,env:Scope):Value{
    const name=r[0];
    need(r.length,"missing expression");
    if(r.length===1){
      const v=env.get(name);if(v)return v;
      if(name==="None")return value(name,ty("Option",fresh()));
      if(name==="true"||name==="false")return value(name,ty("bool"));
      const n=typedIntegerText(name,"usize");need(n!==undefined,"unknown binding "+name);
      return value(n,{...fresh(),literal:true});
    }
    if(name==="if"){
      const i=outside(r,"{"),j=groupEnd(r,i);
      need(r[j]==="else"&&r[j+1]==="{"&&groupEnd(r,j+1)===r.length,"incomplete conditional value");
      const test=this.expr(r.slice(1,i),env,ty("bool")),yes=this.expr(r.slice(i+1,j-1),env);
      const no=this.expr(r.slice(j+2,-1),env,yes.t);
      return value(test.code+" ? "+yes.code+" : "+no.code,yes.t);
    }
    if(name==="("&&groupEnd(r,0)===r.length){
      const x=this.expr(r.slice(1,-1),env);return {...x,code:"("+x.code+")"};
    }
    const binary=operator(r);
    if(binary>0){
      const sign=r[binary]+(r[binary+1]==="="?"=":""),left=this.expr(r.slice(0,binary),env);
      const right=this.expr(r.slice(binary+1+Number(r[binary+1]==="=")),env,left.t);
      if(sign==="..")return value("Range("+left.code+", "+right.code+")",ty("Range",left.t));
      if(sign==="&&"||sign==="||")unify(left.t,ty("bool"));
      else need(root(left.t).name==="?"||numeric(left.t),"non-numeric comparison");
      const text=left.code+" "+(sign==="=="||sign==="!="?sign+"=":sign)+" "+right.code;
      if(sign==="+"||sign==="-")return value(text,left.t);
      return value(text,ty("bool"));
    }
    if(name==="!")return value("!"+this.expr(r.slice(1),env,ty("bool")).code,ty("bool"));
    if(name==="&"){
      const mut=r[1]==="mut",v=this.expr(r.slice(mut?2:1),env);
      need(!mut||v.mut,"invalid mutable borrow");return {...v,mut,reference:true};
    }
    if(name==="*"&&r.length===2){
      const x=this.expr(r.slice(1),env);need(x.reference&&numeric(x.t),"unverified dereference");
      return value(x.code,x.t);
    }
    if(name==="vec"&&r[1]==="!"&&r[2]==="["&&groupEnd(r,2)===r.length){
      if(r.length===4)return value("Vec.new()",ty("Vec",fresh()));
      const frame=this.expr(r.slice(3,-1),env);
      need(this.c.types.has(root(frame.t).name),"unsupported stack frame");
      return value("Stack.of"+this.later(()=>params([frame.t]))+"("+frame.code+")",ty("Stack",frame.t));
    }
    if(r.slice(0,5).join("")==="smallvec::smallvec!["&&groupEnd(r,4)===r.length){
      const item=this.expr(r.slice(5,-1),env);
      return value("smallvec.smallvec("+item.code+")",ty("SmallVec",item.t,fresh()));
    }
    if(r.slice(-8).join("")===".try_into().unwrap()"){
      const x=this.expr(r.slice(0,-8),env,ty("u32"));
      return value("usize("+x.code+")",ty("usize"));
    }
    if(name==="assert"&&r[1]==="!"&&r[2]==="("&&groupEnd(r,2)===r.length)
      return value("assert("+this.expr(r.slice(3,-1),env,ty("bool")).code+")",ty("void"));
    if(r[1]==="{"&&groupEnd(r,1)===r.length){
      const info=this.c.types.get(name);
      need(info&&info.fields.size,"unknown record "+name);
      const t=ty(name,...[...info.vars.keys()].map(fresh)),vars=substitute(info.vars,t.args);
      const entries=recordInitializer(r.slice(2,-1),info.fields.keys());
      need(!entries.base,"unverified record base");
      const fields=entries.fields.map(f=>{
        const x=this.expr(f.value,env,this.type(info.fields.get(f.key)!.type,vars));
        return f.shorthand&&x.code===f.key?f.key:f.key+": "+x.code;
      });
      const data="{ "+fields.join(", ")+" }";
      return value(info.impl?"new "+name+"("+data+")":data,t);
    }
    const open=outside(r,"(");
    if(open<r.length&&groupEnd(r,open)===r.length){
      const args=parts(r.slice(open+1,-1),true);
      if(open===1){
        if(name==="Some"&&args.length===1){
          const x=this.expr(args[0],env);return value("Some("+x.code+")",ty("Option",x.t));
        }
        const f=this.c.fns.get(name);
        need(f,"missing local function "+name);return this.fnCall(f,args,env);
      }
      if(open===3&&r[1]==="::")return this.construct(name,r[2],args,env);
      if(r.slice(0,open).join("")==="std::cmp::min"&&args.length===2){
        const a=this.expr(args[0],env),b=this.expr(args[1],env,a.t);
        need(numeric(a.t),"non-integer minimum");
        return value("min("+a.code+", "+b.code+")",a.t);
      }
    }
    if(r.length===3&&r[1]==="::"){
      if(name===this.c.idx.name&&r[2]==="ZERO")return value(name+".ZERO",{...ty(name),key:true});
      const info=this.c.types.get(name),v=info?.variants.get(r[2]);
      need(v&&info&&!v.tuple,"missing unit variant");
      return value(name+"."+r[2],ty(name,...[...info.vars.keys()].map(fresh)));
    }
    let last=-1;
    for(let i=0;i<r.length;){
      if(r[i]==="."||r[i]==="[")last=i;
      i=["(","{","["].includes(r[i])?groupEnd(r,i):i+1;
    }
    need(last>0,"unsupported expression "+r.join(" "));
    const base=this.expr(r.slice(0,last),env),t=root(base.t);
    if(r[last]==="["){
      need(groupEnd(r,last)===r.length&&["IndexVec","IndexSlice"].includes(t.name),"invalid index operand");
      const key=this.expr(r.slice(last+1,-1),env,t.args[0]);
      return {...value(base.code+".at("+key.code+")",t.args[1],base.mut),
        write:(rhs:string)=>base.code+".set("+key.code+", "+rhs+")"};
    }
    const op=r[last+1];
    if(last+2<r.length){
      need(r[last+2]==="("&&groupEnd(r,last+2)===r.length,"malformed call");
      return this.invoke(base,op,parts(r.slice(last+3,-1),true),env);
    }
    if(t.name==="Range"&&["start","end"].includes(op))return value(base.code+"."+op,t.args[0],base.mut);
    const info=this.c.types.get(t.name),field=info?.fields.get(op);
    need(info&&field,"unknown field "+op);
    return value(base.code+"."+op,this.type(field.type,substitute(info.vars,t.args)),base.mut);
  }
}

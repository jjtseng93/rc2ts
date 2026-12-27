// Scalar expressions, mutable collections and slice access in generic,
// const-parameterized builders. Rust iterator parameters keep an open
// interface. Only a literal tuple projection may be mapped in batches.
import {outside,parts,type Row} from "./item-syntax";
import {typedIntegerText} from "./package-constants";
import type {Method} from "./receiver-types";
import {indent} from "./record-code";
import {typeName} from "./record-fields";
import {shape} from "./record-repetitions";
import {groupEnd} from "./rust";
import {need} from "./traversal-model";

export type Layout={type:string;key:string;flag:string;vector:string;fields:Map<string,string>;counts:Set<string>;
                    args:Map<string,Row>};
export type BodyEnv={layout:Layout;fn:Method;args:Row;flag:string;notes:(i:number)=>Row;start:number};
const cursor="Iterator";
type Binding={type:string;mutable:boolean};
function binary(r:Row){
  let i=0,pos=-1;
  while(i<r.length){
    const k=r[i];
    if(k==="<"||k==="<=")return i;
    if(k==="+"||k==="-"||k==="*"||k==="/"){
      if(pos<0||k==="+"||k==="-"||r[pos]==="*"||r[pos]==="/")pos=i;
    }
    i=["(","[","{"].includes(k)?groupEnd(r,i):i+1;
  }
  return pos;
}
export function indexedBody(env:BodyEnv){
  const {layout,fn,args,flag,notes,start}=env,{key,vector,fields,counts}=layout;
  const vars=new Map<string,Binding>(),consumed=new Set<string>(),built=new Set<string>();
  const inputs=new Set<string>(),body=fn.body!;
  const vec="Vec<"+key+">",pairs="Vec<["+key+", "+key+"]>",indices=vector+"<"+key+", usize>";
  function bind(name:string,type:string,mutable=false){
    need(!vars.has(name)&&![flag,key,"self","I","usize","Math","assert","assert_eq"].includes(name),"ambiguous builder binding");
    vars.set(typeName(name),{type,mutable});
  }
  fn.params.forEach((p,i)=>{
    const type=args[i];
    bind(p.name,type,p.mutable||p.type[0]==="&"&&p.type[1]==="mut");
    if(type===cursor+"<"+key+">")inputs.add(p.name);
  });
  function consume(id:string,depth:number){
    need(!depth&&inputs.has(id)&&!consumed.has(id),"partial or repeated iterator consumption");
    consumed.add(id);
  }
  function scalar(r:Row,test=false):string{
    const name=r[0];
    if(r.length===1&&!test){
      if(vars.get(name)?.type==="usize")return name;
      const n=typedIntegerText(name,"usize");
      need(n!==undefined,"unresolved scalar "+name);
      return n;
    }
    const op=binary(r);
    if(op>0){
      const sign=r[op]==="<"&&r[op+1]==="="?"<=":r[op];
      need(test===(sign==="<"||sign==="<="),"incorrect scalar type");
      const left=scalar(r.slice(0,op)),right=scalar(r.slice(op+(sign==="<="&&r[op]==="<"?2:1)));
      const text=left+" "+sign+" "+right;
      if(sign==="/"){
        need(/^[1-9][0-9]*$/.test(right),"unverified divisor");
        return "Math.floor("+text+")";
      }
      return text;
    }
    need(!test,"expected scalar comparison");
    if(name==="("&&groupEnd(r,0)===r.length)return "("+scalar(r.slice(1,-1))+")";
    if(name==="match"&&flag&&r[1]===flag&&r[2]==="{"&&groupEnd(r,2)===r.length){
      const arms=parts(r.slice(3,-1),true);
      need(arms.length===2&&arms.every(a=>["true","false"].includes(a[0])&&a[1]==="=>")&&arms[0][0]!==arms[1][0],"non-exhaustive bool");
      return (arms[0][0]==="false"?"!":"")+flag+" ? "+scalar(arms[0].slice(2))+" : "+scalar(arms[1].slice(2));
    }
    const index=shape(r,"@n.index()");
    if(index&&vars.get(index.n)?.type===key)return "I("+index.n+").index()";
    const field=shape(r,"self.@f.len()");
    if(field&&fn.receiver&&fields.has(field.f))return "self."+field.f+".len()";
    const call=shape(r,"self.@count()");
    if(call&&fn.receiver&&counts.has(call.count))return "this."+call.count+"()";
    const len=shape(r,"@v.len()");
    if(len&&[vec,pairs,indices].includes(vars.get(len.v)?.type??""))return len.v+".len()";
    throw SyntaxError("unverified integer expression "+r.join(" "));
  }
  function project(r:Row){
    need(r[0]==="&"&&r[1]==="mut"&&vars.get(r[2])?.type===pairs&&r.slice(3,10).join("")===".iter().map(","expected tuple projection");
    const a=r.slice(10,-1),arm=shape(a.slice(0,8),"|&(@id,_)|")??shape(a.slice(0,8),"|&(_,@id)|");
    need(arm&&groupEnd(r,9)===r.length&&!vars.has(arm.id),"unverified pair member");
    const arg=a.slice(8),id=typeName(arm.id),prefix=r[2]+".iter().",params="((["+a[3]+", "+a[5]+"]) => ";
    if(arg.length===1&&arg[0]===id)return prefix+"map"+params+id+")";
    // Checked conversions may panic. Keep each application at its
    // original point in the iterator, including during early unwinding.
    need(arg[0]===key&&arg[1]==="::"&&arg[2]==="new"&&arg[3]==="("&&groupEnd(arg,3)===arg.length,"invalid index mapping");
    bind(id,key);
    const code=scalar(arg.slice(4,-1));
    vars.delete(id);
    return prefix+"map_checked"+params+key+".new("+code+"))";
  }
  function letBinding(stmt:Row){
    const mut=stmt[1]==="mut",at=mut?2:1,id=typeName(stmt[at]),r=stmt.slice(at+2);
    need(stmt[at+1]==="=","unsupported local");
    let type="usize",code:string;
    if(r[1]==="::"&&r[2]==="with_capacity"&&r[3]==="("&&groupEnd(r,3)===r.length){
      need(r[0]===vector||r[0]==="Vec","unknown allocation");
      type=r[0]===vector?indices:vec;
      code=r[0]+".with_capacity"+type.slice(r[0].length)+"("+scalar(r.slice(4,-1))+(r[0]===vector?", "+key:"")+")";
    }else if(r[0]==="self"&&r[1]==="."&&fields.get(r[2])===indices&&r[3]==="["&&groupEnd(r,3)===r.length){
      need(fn.receiver&&vars.get(r[4])?.type===key,"expected key");
      const plus=shape(r.slice(4,-1),"@k.plus(1)");
      need(r.length===6||plus,"unsupported key offset");
      code="self."+r[2]+".at("+(plus?"I("+plus.k+").plus(1)":r[4])+")";
    }else if(r[0]===key&&r[1]==="::"&&r[2]==="new"&&r[3]==="("&&groupEnd(r,3)===r.length){
      need(fn.receiver&&vars.get(id)?.type===key&&!mut,"expected reindexed key");
      code="this."+key+".new("+scalar(r.slice(4,-1))+")";
      return id+" = "+code+";";
    }else code=scalar(r);
    bind(id,type,mut);
    return "let "+id+" = "+code+";";
  }
  function stmtCode(stmt:Row,depth:number){
    const name=stmt[0];
    if(name==="let")return letBinding(stmt);
    if(stmt[1]==="!"&&stmt[2]==="("&&groupEnd(stmt,2)===stmt.length){
      const args=parts(stmt.slice(3,-1),true);
      need(name==="assert"&&args.length===1||name==="assert_eq"&&args.length===2,"unknown assertion");
      return name+"("+args.map(a=>scalar(a,name==="assert")).join(", ")+");";
    }
    const expected=layout.args.get(name);
    if(expected&&stmt[1]==="("&&groupEnd(stmt,1)===stmt.length){
      const args=parts(stmt.slice(2,-1),true),seen=new Set<string>();
      need(args.length===expected.length,"wrong builder arity");
      const actual=args.map((a,i)=>{
        if(expected[i]==="usize")return scalar(a);
        if(expected[i]===cursor+"<"+key+">")return project(a);
        const ref=shape(a,"&mut @x"),v=ref&&vars.get(ref.x);
        need(ref&&v?.type===expected[i]&&v.mutable&&!seen.has(ref.x),"invalid exclusive argument");
        seen.add(ref.x);built.add(ref.x);
        return ref.x;
      });
      return name+"("+actual.join(", ")+(stmt.at(-2)===","?",":"")+");";
    }
    const v=vars.get(name),op=stmt[2];
    need(v?.mutable&&stmt[1]==="."&&stmt[3]==="("&&groupEnd(stmt,3)===stmt.length,"invalid vector operation");
    const input=stmt.slice(4,-1);
    let arg="";
    if(v.type===pairs&&op==="sort_by_key"){
      const s=shape(input,"|&(@a,@b)|(@x,@y)");
      need(s&&s.a!==s.b&&[s.x,s.y].every(k=>k===s.a||k===s.b),"nonlocal sort key");
      arg="(["+typeName(s.a)+", "+typeName(s.b)+"]) => ["+s.x+", "+s.y+"]";
    }else if(v.type===indices&&op==="push")arg=scalar(input);
    else if(v.type===vec&&op==="extend"&&input.length===1){
      consume(input[0],depth);arg=input[0];
    }else need(!input.length&&(v.type===pairs&&op==="sort"||v.type===indices&&op==="pop"),"unknown operation "+op);
    return name+"."+op+"("+arg+");";
  }
  function tail(r:Row){
    if(fn.result.join("")==="Self"){
      need(r[0]==="Self"&&r[1]==="{"&&groupEnd(r,1)===r.length&&flag,"invalid constructor result");
      const items=parts(r.slice(2,-1)),names=items.map(a=>a.join(""));
      need(names.length===fields.size&&new Set(names).size===names.length&&names.every(id=>
        built.has(id)&&vars.get(id)?.type===fields.get(id)),"invalid field initialization");
      return "new "+layout.type+"({ "+names.join(", ")+" }, "+key+", "+flag+")";
    }
    if(fn.result.join("")==="usize")return "usize("+scalar(r)+")";
    const a=shape(r,"&self.@v[@lo..@hi]");
    need(a&&fields.get(a.v)===vec&&[a.lo,a.hi].every(k=>vars.get(k)?.type==="usize"),"invalid slice");
    return "self."+a.v+".slice("+a.lo+", "+a.hi+")";
  }
  function block(i:number,end:number,depth:number):string{
    const lines:Row=[],before=new Set(vars.keys());
    let returned=false;
    while(i<end){
      lines.push(...notes(start+i+1));
      const op=body[i];
      if(["if","for","while"].includes(op)){
        const open=outside(body,"{",i),close=groupEnd(body,open);
        need(open<end&&close<=end,"incomplete builder block");
        let prefix:string,locals:Row=[];
        if(op==="for"){
          const a=shape(body.slice(i,open),"for (@index,@item) in @iter.enumerate()");
          need(a,"unknown loop");
          consume(a.iter,depth);bind(a.index,"usize");bind(a.item,key);
          locals=[a.index,a.item];prefix="for (const ["+a.index+", "+a.item+"] of "+a.iter+".enumerate())";
        }else if(op==="if"){
          need(i+2===open&&body[i+1]===flag,"expected const condition");
          prefix="if ("+flag+")";
        }else prefix="while ("+scalar(body.slice(i+1,open),true)+")";
        lines.push(prefix+" {",indent(block(open+1,close-1,depth+1)),"}");
        for(const k of locals)vars.delete(k);
        i=close;
      }else{
        const next=outside(body,";",i);
        if(next>=end){
          need(!depth&&fn.result.length,"missing semicolon");
          lines.push("return "+tail(body.slice(i,end))+";");
          returned=true;break;
        }
        lines.push(stmtCode(body.slice(i,next),depth));
        i=next+1;
      }
    }
    need(depth||returned===!!fn.result.length,"missing return");
    for(const name of vars.keys())if(!before.has(name))vars.delete(name);
    return lines.join("\n");
  }
  const result=block(0,body.length,0);
  need(consumed.size===inputs.size,"unused or partially consumed iterator");
  return result;
}

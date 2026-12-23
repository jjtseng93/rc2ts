// Scalar locals and checked indexed places. Read the register that contains
// the index at the point of use. Assignments never copy the row itself.
import type {IndexedModel} from "./indexed-schema";
import {parts,type Row} from "./item-syntax";
import {typedIntegerText} from "./package-constants";
import {statementEnd} from "./receiver-control";
import type {Method} from "./receiver-types";
import {indent} from "./record-code";
import {typeName} from "./record-fields";
import {shape} from "./record-repetitions";
import {groupEnd} from "./rust";

type Value={text:string;type:string;mutable?:boolean;place?:{key:string;field:string}};
type Locals=Map<string,Value>;

export function indexedMethod(model:IndexedModel,fn:Method,offset:number,debug:boolean){
  const {name,key,table,vec,element,entry,methods,used,ty,imports,scope}=model;
  const {notes}=model.plan,vars:Locals=new Map(),body=fn.body!,result=ty(fn.result),target="self."+table;
  function local(id:string){
    if(!id||model.names.has(id)||["self","Ord","debug_assert","debug_assert_eq"].includes(id)||typeName(id)!==id)
      throw SyntaxError("invalid indexed binding "+id);
    return id;
  }
  function prelude(id:string){
    if(!scope.prelude(id)||model.names.has(id))throw SyntaxError("shadowed prelude item "+id);
    used.add(id);
    return id;
  }
  const args=fn.params.map(({name:id,type})=>{
    local(id);
    if(vars.has(id))throw SyntaxError("duplicate indexed parameter");
    // A Rust local can shadow a parameter. Give only shadowed parameters
    // a private JS spelling and keep the original binding on the local.
    const shadow=body.some((t,i)=>t==="let"&&body[i+(body[i+1]==="mut"?2:1)]===id);
    const text=(shadow?"$":"")+id;
    vars.set(id,{text,type:ty(type)});
    return text+": "+ty(type);
  }).join(", ");
  function value(r:Row,env:Locals,expected?:string):Value{
    if(r.length===1){
      const v=env.get(r[0]);
      if(v)return v;
      if(expected==="u32"||expected==="usize"){
        const text=typedIntegerText(r[0],expected);
        if(text!==undefined)return {text,type:expected};
      }
    }
    if(fn.receiver){
      const p=shape(r,"self.@table[@index].@field",{table});
      if(p){
        const i=env.get(p.index),f=entry.fields.get(p.field);
        if(i?.type===key&&f)return {text:target+".at("+i.text+")."+p.field,type:ty(f.type),
          mutable:true,place:{key:i.text,field:p.field}};
      }
      const m=r[0]==="self"&&r[1]==="."&&r[2]&&r[3]==="("&&groupEnd(r,3)===r.length?methods.get(r[2]):undefined;
      if(m?.receiver){
        const given=parts(r.slice(4,-1),true);
        if(m.params.length!==given.length)throw SyntaxError("wrong indexed method arity");
        const call=given.map((a,i)=>checked(a,env,ty(m.params[i].type)));
        return {text:"self."+m.name+"("+call.join(", ")+")",type:ty(m.result)};
      }
      const map=shape(r,"self.@table.indices().map(|@i|self.@method(@i)).collect()",{table});
      if(map){
        const callee=methods.get(map.method),id=local(map.i);
        if(callee?.receiver&&callee.params.length===1&&ty(callee.params[0].type)===key&&ty(callee.result)===key)
          return {text:target+".indices().map("+id+" => self."+callee.name+"("+id+")).collect()",type:model.snapshot};
      }
    }
    throw SyntaxError("unsupported indexed value "+r.join(" "));
  }
  function checked(r:Row,env:Locals,t:string):string{
    const v=value(r,env,t);
    if(v.type!==t)throw SyntaxError("expected "+t+", received "+v.type);
    return v.text;
  }
  function construct(r:Row){
    if(!shape(r.slice(0,8),"Self { @table: @vec::from_fn_n(",{table,vec})||r.at(-1)!=="}"||
       groupEnd(r,7)!==r.length-1-Number(r.at(-2)===","))throw SyntaxError("unsupported indexed construction");
    const [closure,n,...rest]=parts(r.slice(8,groupEnd(r,7)-1),true);
    const c=closure&&shape(closure.slice(0,5),"|@i| @element {",{element});
    if(!c||!n||rest.length||groupEnd(closure,4)!==closure.length)throw SyntaxError("unsupported indexed initializer");
    const id=local(c.i),env=new Map(vars),fields=new Map(entry.fields);
    env.set(id,{text:id,type:key});
    const values=parts(closure.slice(5,-1),true).map(field=>{
      const f=fields.get(field[0]);
      if(!f||field.length>1&&field[1]!==":")throw SyntaxError("unknown indexed initializer field");
      fields.delete(f.name);
      const expr=checked(field.length===1?field:field.slice(2),env,ty(f.type));
      return field.length===1&&expr===f.name?expr:f.name+": "+expr;
    });
    if(fields.size)throw SyntaxError("incomplete indexed initializer");
    return "new "+name+"("+vec+".from_fn_n(("+id+": "+key+"): "+element+"<"+key+"> => ({ "+
      values.join(", ")+" }), "+checked(n,vars,"usize")+"))";
  }
  function comparison(r:Row,env:Locals,invert=false){
    const i=r.findIndex(t=>["==","!=",">","<"].includes(t)),op=r[i];
    if(i<1)throw SyntaxError("unsupported indexed comparison");
    const a=value(r.slice(0,i),env),b=checked(r.slice(i+1),env,a.type);
    if(!model.types.has(a.type)||a.type===key&&!["==","!="].includes(op))throw SyntaxError("unsupported indexed order");
    const out=op==="=="?invert?"!==":"===":op==="!="?invert?"===":"!==":invert?op===">"?"<=":">=":op;
    return a.text+" "+out+" "+b;
  }
  function action(r:Row,env:Locals){
    const eq=r.indexOf("=");
    if(eq>0){
      const add=r[eq-1]==="+",a=value(r.slice(0,eq-Number(add)),env);
      if(!a.mutable||!model.types.has(a.type))throw SyntaxError("immutable indexed place");
      const right=checked(r.slice(eq+1),env,a.type);
      if(!add)return a.text+" = "+right+";";
      if(a.place&&a.type==="u32")return target+".add("+a.place.key+", "+JSON.stringify(a.place.field)+", "+right+");";
      throw SyntaxError("unchecked indexed arithmetic");
    }
    const swap=shape(r,"@mem::swap(&mut @a,&mut @b)");
    if(swap&&swap.mem===imports.get("mem")&&swap.a!==swap.b){
      const a=env.get(swap.a),b=env.get(swap.b);
      if(a?.mutable&&b?.mutable&&a.type===b.type&&model.types.has(a.type)){
        used.add("mem");
        return "["+a.text+", "+b.text+"] = "+swap.mem+".swap("+a.text+", "+b.text+");";
      }
    }
    if(r[1]==="!"&&r[2]==="("&&groupEnd(r,2)===r.length){
      const [a,b,...rest]=parts(r.slice(3,-1),true);
      if(!a||rest.length)throw SyntaxError("unsupported indexed assertion");
      if(r[0]==="debug_assert"&&!b)return prelude(r[0])+"("+comparison(a,env)+");";
      if(r[0]==="debug_assert_eq"&&b){
        const left=value(a,env);
        if(model.types.has(left.type))return prelude(r[0])+"("+left.text+", "+checked(b,env,left.type)+");";
      }
    }
    throw SyntaxError("unsupported indexed action "+r.join(" "));
  }
  function ordering(r:Row,arms:Row,env:Locals){
    const order=imports.get("Ordering");
    if(!order||!shape(r.slice(0,4),"Ord::cmp(")||groupEnd(r,3)!==r.length)
      throw SyntaxError("unsupported indexed match");
    const [a,b,...rest]=parts(r.slice(4,-1),true);
    if(a?.[0]!=="&"||b?.[0]!=="&"||rest.length)throw SyntaxError("unexpected order operands");
    const left=value(a.slice(1),env);
    if(!["u32","usize"].includes(left.type))throw SyntaxError("unverified ordered type");
    const right=checked(b.slice(1),env,left.type),remaining=new Set(["Less","Equal","Greater"]),lines:Row=[];
    used.add("Ordering");
    for(const arm of parts(arms,true)){
      const h=shape(arm.slice(0,4),"@order::@variant=>",{order});
      if(!h||!remaining.delete(h.variant))throw SyntaxError("unexpected ordering variant");
      const expr=arm.slice(4),empty=shape(expr,"{}");
      if(expr[1]==="!")throw SyntaxError("macro in indexed match arm");
      const body=empty?"{}":action(expr,env);
      lines.push("case "+order+"."+h.variant+": "+body+(remaining.size?" break;":""));
    }
    if(remaining.size)throw SyntaxError("non-exhaustive ordering match");
    return "switch ("+prelude("Ord")+".cmp("+left.text+", "+right+")) {\n"+indent(lines.join("\n"))+"\n}";
  }
  function statements(r:Row,env:Locals,at:number,tail:boolean){
    const lines:Row=[];
    for(let i=0;i<r.length;){
      lines.push(...notes(at+i+1));
      const kind=r[i];
      if(["while","if","match"].includes(kind)){
        const open=r.indexOf("{",i+1);
        if(open<0)throw SyntaxError("missing indexed block");
        const end=groupEnd(r,open),cond=r.slice(i+1,open),inner=r.slice(open+1,end-1);
        if(kind==="match")lines.push(ordering(cond,inner,env));
        else{
          const nested=new Map(env),pre:Row=[];
          let test:string;
          if(kind==="while"&&cond[0]==="let"&&cond[2]==="="){
            const id=local(cond[1]),cut=cond.indexOf("&&",3);
            if(cut<4||env.has(id))throw SyntaxError("unsupported indexed loop binding");
            const binding=value(cond.slice(3,cut),env);
            nested.set(id,{text:id,type:binding.type});
            pre.push("let "+id+" = "+binding.text+";","if ("+comparison(cond.slice(cut+1),nested,true)+") break;");
            test="true";
          }else test=comparison(cond,env);
          lines.push(kind+" ("+test+") {\n"+indent([...pre,...statements(inner,nested,at+open+1,false)].join("\n"))+"\n}");
        }
        i=end;
        if(r[i]===";"){lines[lines.length-1]+=";";i++;}
        continue;
      }
      const end=statementEnd(r,i);
      if(end<0){
        if(!tail)throw SyntaxError("unexpected indexed block tail");
        lines.push("return "+(fn.receiver?checked(r.slice(i),env,result):construct(r.slice(i)))+";");
        return lines;
      }
      const expr=r.slice(i,end);
      if(kind==="let"){
        const mutable=expr[1]==="mut",j=1+Number(mutable),id=local(expr[j]);
        if(expr[j+1]!=="="||env.get(id)?.text===id)throw SyntaxError("unsupported indexed local");
        const init=value(expr.slice(j+2),env);
        if(!model.types.has(init.type))throw SyntaxError("non-scalar indexed local");
        lines.push("let "+id+" = "+init.text+";");
        env.set(id,{text:id,type:init.type,mutable});
      }else if(kind==="return"){
        lines.push("return "+checked(expr.slice(1),env,result)+";");
      }else{
        const text=action(expr,env);
        if(debug||expr[1]!=="!")lines.push(text);
      }
      i=end+1;
    }
    if(tail)throw SyntaxError("missing indexed return value");
    return lines;
  }
  const lines=statements(body,vars,offset,true);
  if(fn.receiver)lines.unshift("let self = this;");
  const head=fn.receiver?fn.name+"("+args+"): "+result:"static "+fn.name+model.params+"("+args+")";
  return head+" {\n"+indent(lines.join("\n"))+"\n}";
}

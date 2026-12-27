import {outside,parts,type Row} from "./item-syntax";
import {bindings,direct,fieldName,instance,read,show,type Context,type RecordType} from "./linked-model";
import {verifyEvent} from "./linked-schema";
import {value,type Scope,type Value} from "./ordered-expr";
import {fresh,root,ty,unify,type Ty} from "./ordered-types";
import {typedIntegerText} from "./package-constants";
import {stringToken} from "./record-code";
import {typeName} from "./record-fields";
import {recordInitializer} from "./record-syntax";
import {groupEnd} from "./rust";
import {need} from "./traversal-model";

const unit=()=>ty("void"),size=()=>ty("usize");
export function check(a:Ty,b:Ty){
  const x=root(a),y=root(b);
  if(x.name==="ArrayVec"&&y.name==="Slice"||x.name==="Slice"&&y.name==="ArrayVec")return unify(x.args[0],y.args[0]);
  return unify(x,y);
}
export function item(t:Ty,c:Context){
  const x=root(t),m=c.types.get(x.name);
  if(x.name==="Iterator")return x.args[0];
  need(m?.item,"not an iterator: "+x.name);
  return read(m.item,c,bindings(m,x));
}
export function signature(m:RecordType){
  return m.args.length?"<"+m.args.map(a=>a+(m.bounds.has(a)?" extends Debug":"")).join(", ")+">":"";
}
export class Expressions {
  private delayed:(()=>string)[]=[];
  constructor(readonly c:Context,readonly owner?:RecordType){}
  later(render:()=>string){return "\x01"+(this.delayed.push(render)-1)+"\x02";}
  finish(code:string){return code.replace(/\x01(\d+)\x02/g,(_,k)=>this.delayed[+k]());}
  bind(k:string,v:Value,env:Scope){
    need(!["self","Vec","Some","None","IndexVec","DenseBitSet","Stack","Object","debug","assert","assert_eq","usize","at","put","get"].includes(k)&&
      !this.c.types.has(k)&&!this.c.constants.has(k),"shadowed binding "+k);
    const name=typeName(k);
    env.set(k,value(name,v.t,v.mut));return name;
  }
  field(base:Value,key:string){
    const t=root(base.t),m=this.c.types.get(t.name);
    need(m,"no fields on "+t.name);
    if(m.tuple&&key==="0")return value(base.code+"._0",size());
    const f=m.fields.get(key);
    need(f&&(!m.methods.size||direct(m)||base.code==="this"),"unknown or inaccessible field "+key);
    const code=base.code+(m.methods.size&&!direct(m)?".self":"")+"."+fieldName(m,key);
    return value(code,read(f.type,this.c,bindings(m,t),true),!!base.mut);
  }
  index(base:Value,i:Value){
    const t=root(base.t),[a,b]=t.args;
    if(t.name==="IndexVec"||t.name==="IndexSlice"){
      check(a,i.t);return value(base.code+".at("+i.code+")",b,!!base.mut);
    }
    check(i.t,size());
    if(t.name==="ArrayVec"||t.name==="Vec"||t.name==="Slice")return value(base.code+".at("+i.code+")",a);
    if(t.name==="array")return value("at("+base.code+", "+i.code+")",a);
    need(t.name==="tuple"&&t.args.length===2,"not an indexed pair");
    check(a,b);
    const code=base.code.startsWith("this.")?base.code+"["+i.code+"]":"get("+base.code+", "+i.code+")";
    return {...value(code,a,base.mut),write:(rhs:string)=>"put("+base.code+", "+i.code+", "+rhs+")"};
  }
  closure(_r:Row,_env:Scope,_input:Ty,_output:Ty,_split=false):string{throw SyntaxError("expected callback");}
  args(rows:Row[],types:Ty[],env:Scope){
    need(rows.length===types.length,"wrong argument count");
    return rows.map((r,i)=>this.expr(r,env,types[i]).code).join(", ");
  }
  call(base:Value,key:string,rows:Row[],env:Scope,associated=false):Value{
    const t=root(base.t),m=this.c.types.get(t.name),[a,b]=t.args;
    const apply=(result:Ty,...params:Ty[])=>value(base.code+"."+key+"("+this.args(rows,params,env)+")",result);
    const f=m?.methods.get(key)?.fn;
    if(m&&f){
      need(!!f.receiver!==associated&&(!f.receiver||f.receiver!=="mut"||base.mut),"invalid receiver "+key);
      const vars=bindings(m,t),type=(r:Row)=>read(r,this.c,vars);
      const v=apply(type(f.result),...f.params.map(p=>type(p.type)));
      v.mut=f.result[0]==="&"&&f.result[1]==="mut";return v;
    }
    if(associated){
      if(key==="new"||key==="with_capacity"){
        need(["ArrayVec","Vec","IndexVec"].includes(t.name),"unsupported constructor");
        return apply(t,...key==="new"?[]:[size()]);
      }
      if(key==="new_empty"&&t.name==="DenseBitSet")return apply(t,size());
    }else if(t.name==="IndexVec"&&key==="ensure_contains_elem"){
      need(base.mut&&rows.length===2&&rows[1][0]==="||","expected indexed fill closure");
      const idx=this.expr(rows[0],env,a),v=this.expr(rows[1].slice(1),env,b);
      return value(base.code+"."+key+"("+idx.code+", () => ("+v.code+"))",b,true);
    }else if(["IndexVec","ArrayVec","Vec","Slice","IndexSlice","array"].includes(t.name)){
      if(key==="len"){
        if(t.name==="array"){need(!rows.length,"unexpected length argument");return value(base.code+".length",size());}
        return apply(size());
      }
      if(key==="iter")return apply(ty("Items",b??a));
      if(key==="push"&&base.mut)return apply(unit(),a);
      if(key==="pop"&&base.mut)return apply(ty("Option",a));
    }else if(t.name==="Stack"&&base.mut&&key==="push")return apply(unit(),a);
    else if(t.name==="DenseBitSet"){
      if(key==="insert"&&base.mut)return apply(ty("bool"),a);
      if(key==="count")return apply(size());
    }else if(t.name==="Slot"||t.name==="Borrow"){
      if(key==="replace"&&base.mut)return apply(t,a);
      if(key==="is_none")return apply(ty("bool"));
      if(key==="as_mut"&&base.mut)return apply(ty("Borrow",ty("Ref",a)));
      if(key==="as_ref")return apply(t);
      if(key==="unwrap")return apply(a);
    }else if(t.name==="Option"&&key==="into_iter"){
      need(!rows.length,"invalid option iterator");return value("into_iter("+base.code+")",ty("Once",a));
    }else if(t.name==="Once"&&key==="chain")return apply(ty("Iterator",a),ty("Iterator",a));
    else if(t.name==="Items"&&key==="enumerate")return apply(ty("Enumerate",ty("tuple",size(),a)));
    else if((t.name==="Iterator"||t.name==="Enumerate"||m?.item)&&rows.length===1&&["map","all"].includes(key)){
      const input=t.name==="Enumerate"?a:item(t,this.c),output=key==="map"?fresh():ty("bool");
      const callback=this.closure(rows[0],env,input,output,t.name==="Enumerate");
      return value(base.code+"."+key+"("+callback+")",key==="map"?ty("Iterator",output):output);
    }
    throw SyntaxError("unknown storage operation "+t.name+"."+key);
  }
  macro(key:string,r:Row,env:Scope):Value{
    const args=parts(r,true);
    if(key==="debug"){
      verifyEvent(this.c.scope,key,r);
      const pattern=stringToken(args[0][0]);
      need(args[0].length===1&&pattern!==undefined&&pattern.split("{:?}").length===args.length,"unsupported debug pattern");
      return value("debug("+JSON.stringify(pattern)+")?.("+args.slice(1).map(a=>this.expr(a,env).code).join(", ")+")",unit());
    }
    if(key==="assert_eq"){
      const x=fresh();return value(key+"("+this.args(args,[x,x],env)+")",unit());
    }
    if(key==="assert"||key==="debug_assert")return value(key+"("+this.args(args,[ty("bool")],env)+")",unit());
    need(key==="vec"&&args.length<=1,"unsupported storage macro "+key);
    if(!args.length){
      const a=fresh();
      return value(this.later(()=>"Stack.new<"+show(a)+">()"),ty("Stack",a));
    }
    const x=this.expr(args[0],env);
    return value("Vec.of("+x.code+")",ty("Vec",x.t));
  }
  create(info:RecordType,r:Row,env:Scope,expected?:Ty):Value{
    const t=instance(info,true);
    if(expected)check(expected,t);
    const vars=bindings(info,t),p=recordInitializer(r,info.fields.keys()),plain=direct(info);
    need(!p.base,"unsupported update");
    const fields=p.fields.map(({key,value,shorthand},i)=>{
      const f=info.fields.get(key)!,x=this.expr(value,env,read(f.type,this.c,vars,true));
      if(plain){need([...info.fields.keys()][i]===key,"constructor argument order");return x.code;}
      return shorthand&&x.code===key?key:key+": "+x.code;
    });
    const code=fields.join(", ");
    if(plain)return value("new "+info.name+"("+code+")",t);
    return value(info.methods.size?"new "+info.name+"({ "+code+" })":"{ "+code+" }",t);
  }
  associated(k:string,name:string,rows:Row[],env:Scope,want?:Ty){
    const info=this.c.types.get(k);
    let t:Ty;
    if(info)t=instance(info,true);
    else if(k==="Vec"){
      const type=want?root(want).name:"Vec";
      need(type==="Vec"||type==="ArrayVec","unexpected vector type");
      t=ty(type,fresh());
    }else if(k==="IndexVec")t=ty(k,fresh(),fresh());
    else if(k==="DenseBitSet")t=ty(k,size());
    else throw SyntaxError("unresolved type "+k);
    const result=this.call(value(t.name,t),name,rows,env,true);
    if(!want&&k==="Vec")result.code=result.code.replace("(",this.later(()=>"<"+show(t.args[0])+">("));
    return result;
  }
  invoke(k:string,rows:Row[],env:Scope,expected?:Ty):Value{
    const m=this.c.types.get(k);
    if(m?.tuple)return value("new "+k+"("+this.args(rows,[size()],env)+")",instance(m));
    if(k==="Some"){
      const a=fresh(),t=ty("Option",a);if(expected)check(t,expected);
      return value("Some("+this.args(rows,[a],env)+")",t);
    }
    const fn=env.get(k),t=fn&&root(fn.t);
    need(fn&&t?.name==="FnMut","unexpected callee "+k);
    return value(fn.code+"("+this.args(rows,t.args.slice(0,-1),env)+")",t.args.at(-1)!);
  }
  comparison(x:Value,y:Value,op:string){
    check(x.t,y.t);
    const t=root(x.t),m=this.c.types.get(t.name),js=op==="=="?"===":op;
    if(!m)return x.code+" "+js+" "+y.code;
    need(op==="=="&&m.derives.has("PartialEq")&&(m.tuple||m.fields.size===1&&[...m.fields.values()][0].type.join("")==="usize"),"unsupported comparison");
    const k=m.tuple?"._0":"."+[...m.fields.keys()][0];
    return m.wide?"Object.is("+x.code+k+", "+y.code+k+")":x.code+k+" === "+y.code+k;
  }
  expr(r:Row,env:Scope,expected?:Ty):Value{
    need(r.length,"empty expression");
    const v=this.parse(r,env,expected);
    if(expected)check(v.t,expected);
    return v;
  }
  parse(r:Row,env:Scope,expected?:Ty):Value{
    const k=r[0],info=k==="Self"?this.owner:this.c.types.get(k);
    if(k==="&")return this.expr(r.slice(r[1]==="mut"?2:1),env,expected);
    for(const op of ["==","<","-"]){
      const pos=outside(r,op);
      if(pos===r.length)continue;
      const x=this.expr(r.slice(0,pos),env),y=this.expr(r.slice(pos+1),env,x.t);
      if(op==="-"){check(x.t,size());return value(x.code+" - "+y.code,size());}
      return value(this.comparison(x,y,op),ty("bool"));
    }
    let x:Value,i=1;
    if(k==="("||k==="["){
      need(groupEnd(r,0)===r.length,"unexpected group tail");
      const args=parts(r.slice(1,-1),true),t=expected?root(expected):undefined;
      const a=args.map((arg,j)=>this.expr(arg,env,t?.name==="tuple"?t.args[j]:undefined));
      return value("["+a.map(v=>v.code).join(", ")+"]",ty("tuple",...a.map(v=>v.t)));
    }else if(r[1]==="!"&&["[","("].includes(r[2])){
      need(groupEnd(r,2)===r.length,"unexpected macro tail");
      return this.macro(k,r.slice(3,-1),env);
    }else if(r[1]==="{"&&info){
      need(groupEnd(r,1)===r.length,"unexpected record tail");return this.create(info,r.slice(2,-1),env,expected);
    }else if(r[1]==="::"){
      if(r.length===3&&k==="usize"&&r[2]==="MAX")return value("usize.MAX",size());
      need(r[3]==="(","unknown associated item");i=groupEnd(r,3);
      x=this.associated(k,r[2],parts(r.slice(4,i-1),true),env,i===r.length?expected:undefined);
    }else if(r[1]==="("){
      i=groupEnd(r,1);x=this.invoke(k,parts(r.slice(2,i-1),true),env,i===r.length?expected:undefined);
    }else if(k==="None"){
      if(expected&&root(expected).name==="Slot")return value("Slot.none()",expected);
      x=value("None",ty("Option",fresh()));
    }else if(this.c.constants.has(k))x=value(k,this.c.constants.get(k)!);
    else if(env.has(k))x=env.get(k)!;
    else if(["true","false"].includes(k))x=value(k,ty("bool"));
    else{
      const scalar=typedIntegerText(k,"usize"),s=stringToken(k);
      if(scalar!==undefined)x=value(scalar,size());
      else if(s!==undefined)x=value(JSON.stringify(s),ty("string"));
      else throw SyntaxError("unknown binding "+k);
    }
    while(i<r.length){
      if(r[i]==="["){
        const end=groupEnd(r,i);
        x=this.index(x,this.expr(r.slice(i+1,end-1),env));i=end;
      }else{
        need(r[i]==="."&&i+1<r.length,"unknown postfix "+r.slice(i).join(""));
        const key=r[i+1];i+=2;
        if(r[i]==="("){
          const end=groupEnd(r,i);
          const args=r.slice(i+1,end-1);
          x=this.call(x,key,args[0]==="|"?[args]:parts(args,true),env);i=end;
        }else x=this.field(x,key);
      }
    }
    return x;
  }
}

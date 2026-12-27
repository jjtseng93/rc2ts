// Emit arithmetic on unsigned words, fixed ASCII buffers and borrowed
// string views. Keep numeric literals in the domain of their operands.
import {ensure} from "./body-inputs";
import {BodyReader,type Expr,type Statement} from "./body-syntax";
import {parts,type Row} from "./item-syntax";
import {indent} from "./record-code";
import {typeName} from "./record-fields";

export const bits=(t:string)=>/^u(32|64|128)$/.test(t)?Number(t.slice(1)):0;
export type BufferType={name:string;fields:Map<string,string>;size:number};
export type Table={name:string;limit:string;size:number};
export type Op={name:string;result:string;receiver:boolean};
type Value={ts:string;type:string;mutable?:boolean};
export const literal=(x:string)=>/^\d+$/.test(x)&&Number.isSafeInteger(Number(x));
export function simple(e:Expr){
  ensure(e.kind==="path"&&!e.path.qualifier&&!e.path.args.some(a=>a.length),"expected simple path");
  return e.path.segments.join("::");
}
export function variable(e:Expr|undefined){
  ensure(e&&e.kind==="path"&&e.path.segments.length===1,"expected local");
  return typeName(simple(e));
}
export function argName(r:Row){
  ensure(r.length===1,"expected a simple binding");return typeName(r[0]);
}

export class RadixBody {
  private readonly locals=new Map<string,Value>();
  private loops=0;
  constructor(private data:BufferType,private tables:Map<string,Table>,private methods:Map<string,Op>,
    private word:string,private result:string,private valueReceiver:boolean,private fixed:boolean){}
  argument(name:string){
    this.local(name,{ts:name,type:"usize"});
  }
  private local(name:string,v:Value){
    ensure(!this.locals.has(name)&&!this.tables.has(name)&&!["self","Self","BigInt","radix","usize","ascii","assert_eq"].includes(name)&&
      !bits(name),"shadowed numeric helper "+name);
    this.locals.set(name,v);
  }
  private typed(e:Expr,type:string){
    const v=this.value(e,type);
    ensure(v.type===type,"expected "+type+" got "+v.type);
    return v.ts;
  }
  private cast(e:Expr,word:string,max?:string){
    ensure(e.kind==="cast"&&e.target.join("")===word&&bits(word)&&e.value.kind==="path","expected unsigned divisor");
    return "radix("+this.typed(e.value,"usize")+(max?", "+max:"")+")";
  }
  private value(e:Expr,want?:string):Value{
    switch(e.kind){
      case "group":return this.value(e.inner,want);
      case "literal":{
        const t=want??"usize";
        ensure((t==="usize"||bits(t))&&literal(e.token)&&(t==="usize"||BigInt(e.token)<1n<<BigInt(bits(t))),"bad integer literal");
        return {ts:e.token+(bits(t)?"n":""),type:t};
      }
      case "path":{
        const path=simple(e);
        const local=this.locals.get(path);
        if(local)return local;
        if(path===this.word+"::MAX"&&bits(this.word))return {ts:this.word+".MAX",type:this.word};
        ensure(path==="ascii::Char::Digit0","unknown constant "+path);
        return {ts:path.replaceAll("::","."),type:"char"};
      }
      case "array":{
        ensure(e.count?.kind==="literal"&&Number(e.count.token)===this.data.size&&e.items.length===1,"buffer width differs");
        return {ts:"ascii.repeat("+this.typed(e.items[0],"char")+", "+e.count.token+")",type:"array"};
      }
      case "index":{
        if(e.index.kind==="range"){
          const r=e.index;
          ensure(r.start&&!r.stop&&r.op==="..","expected ASCII suffix");
          return {ts:this.typed(e.base,"array")+".slice("+this.typed(r.start,"usize")+")",type:"slice"};
        }
        const table=this.tables.get(simple(e.base)),idx=e.index;
        ensure(table&&idx.kind==="cast"&&idx.target.join("")==="usize","expected numeric table index");
        const rem=idx.value.kind==="group"?idx.value.inner:idx.value;
        ensure(rem.kind==="binary"&&rem.op==="%"&&rem.lhs.kind==="path","expected digit remainder");
        const value=this.value(rem.lhs),base=this.cast(rem.rhs,value.type,table.limit);
        return {ts:table.name+"[usize("+value.ts+" % "+base+")]",type:"char"};
      }
      case "field":{
        ensure(!e.types.length,"type arguments on field");
        const receiver=e.base.kind==="path"&&simple(e.base)==="self"&&this.valueReceiver&&this.fixed?
          {type:this.data.name,ts:"self",mutable:false}:this.value(e.base);
        const type=this.data.fields.get(e.key);
        ensure(receiver.type===this.data.name&&type,"unknown field");
        return {ts:receiver.ts+"."+e.key,type,mutable:receiver.mutable};
      }
      case "call":{
        const f=e.callee;
        if(f.kind==="field"){
          ensure(!f.types.length,"generic call");
          if(f.base.kind==="path"&&simple(f.base)==="self"){
            ensure(this.valueReceiver&&!this.fixed,"invalid self");
            if(f.key==="into"&&!e.args.length)return {ts:"BigInt(this.into())",type:this.word};
            const op=this.methods.get(f.key);
            ensure(op?.receiver&&e.args.length===1,"unresolved method "+f.key);
            return {ts:"this."+op.name+"("+this.typed(e.args[0],"usize")+")",type:op.result};
          }
          ensure(!e.args.length,"unexpected argument");
          if(f.key==="len")return {ts:this.typed(f.base,"array")+".length",type:"usize"};
          if(f.key==="as_str")return {ts:"ascii.as_str("+this.typed(f.base,"slice")+")",type:"str"};
        }else if(f.kind==="path"){
          const op=this.methods.get(f.path.segments[1]);
          ensure(op&&!op.receiver&&simple(f)==="Self::"+op.name&&e.args.length===1&&!this.fixed,"unresolved associated function");
          return {ts:"this."+op.name+"("+this.typed(e.args[0],"usize")+")",type:op.result};
        }
        throw SyntaxError("unknown numeric call");
      }
      case "binary":{
        ensure(["-","==",">"].includes(e.op),"unverified numeric operation");
        const a=this.value(e.lhs);
        ensure(e.op==="-"?a.type==="usize":bits(a.type),"wrong operands");
        return {ts:a.ts+(e.op==="=="?" === ":" "+e.op+" ")+this.typed(e.rhs,a.type),type:e.op==="-"?"usize":"bool"};
      }
      case "struct":{
        ensure(!e.base&&!e.defaults&&!e.path.qualifier&&!e.path.args.some(a=>a.length)&&
          e.path.segments.join("::")===this.data.name,"unsupported record update");
        const rest=new Map(this.data.fields);
        const fields=e.fields.map(f=>{
          const type=rest.get(f.name);
          ensure(type&&!f.attrs.length,"unknown record field");rest.delete(f.name);
          if(f.value)return f.name+": "+this.typed(f.value,type);
          ensure(this.locals.get(f.name)?.type===type,"mismatched field shorthand");
          return f.name;
        });
        ensure(!rest.size,"missing buffer field");
        return {ts:"{ "+fields.join(", ")+" }",type:this.data.name};
      }
    }
    throw SyntaxError("unknown numeric expression: "+e.kind);
  }
  private update(e:Extract<Expr,{kind:"binary"}>){
    if(e.lhs.kind==="index"){
      const v=this.value(e.lhs.base);
      ensure(v.mutable&&v.type==="array"&&e.op==="=","immutable array");
      return v.ts+"["+this.typed(e.lhs.index,"usize")+"] = "+this.typed(e.rhs,"char")+";";
    }
    const target=this.value(e.lhs);
    ensure(target.mutable,"assignment to non-place");
    if(e.op==="/="&&bits(target.type))return target.ts+" /= "+this.cast(e.rhs,target.type)+";";
    ensure(target.type==="usize"&&["=","+=","-="].includes(e.op),"unexpected assignment");
    return target.ts+" "+e.op+" "+this.typed(e.rhs,target.type)+";";
  }
  private nested(body:Expr){
    ensure(body.kind==="block"&&!body.modifier&&!body.label,"expected unlabelled block");
    return "{\n"+indent(this.statements(body.statements,false))+"\n}";
  }
  private effect(e:Expr):string{
    if(e.kind==="binary")return this.update(e);
    if(e.kind==="loop"){
      ensure(!e.label&&!e.pattern&&(e.op==="loop"||e.op==="while"&&e.input),"expected loop or while");
      const prefix=e.input?"while ("+this.typed(e.input,"bool")+")":"for (;;)";
      this.loops++;const ts=prefix+" "+this.nested(e.body);this.loops--;return ts;
    }
    if(e.kind==="jump"&&this.loops&&e.op==="break"&&!e.value&&!e.label)return "break;";
    if(e.kind==="if"&&!e.no)return "if ("+this.typed(e.test,"bool")+") "+this.nested(e.yes);
    if(e.kind==="macro"&&e.path.segments.join("")==="assert_eq"&&!e.path.qualifier&&!e.path.args.some(a=>a.length)){
      const args=parts(e.input);
      ensure(args.length===2&&args.every(a=>a.length===1),"unsupported assertion arguments");
      const lhs=this.locals.get(args[0][0]);
      ensure(lhs&&bits(lhs.type)&&args[1][0]==="0","expected zero assertion");
      return "assert_eq("+lhs.ts+", 0n);";
    }
    throw SyntaxError("unknown numeric statement: "+e.kind);
  }
  private statements(stmts:Statement[],top:boolean){
    const out:Row=[];
    ensure(!top||!!stmts.length,"missing return");
    for(const [i,s] of stmts.entries()){
      ensure(!s.attrs.length,"unsupported numeric attribute");
      if(i+1===stmts.length&&top){
        ensure(s.kind==="expr"&&!s.semi,"expected tail expression");
        out.push("return "+this.typed(s.value,this.result)+";");
      }else if(s.kind==="let"){
        ensure(top&&s.value&&!s.otherwise,"unexpected binding");
        const mut=s.pattern[0]==="mut",key=argName(s.pattern.slice(Number(mut)));
        const type=s.annotation?.join(""),v=this.value(s.value,type);
        ensure(!type||type===v.type&&!!bits(type),"wrong annotation");
        this.local(key,{ts:key,type:v.type,mutable:mut});
        out.push((mut&&["usize","u32","u64","u128"].includes(v.type)?"let ":"const ")+key+(type?": "+type:"")+" = "+v.ts+";");
      }else{
        ensure(s.kind==="expr","unexpected local item");
        out.push(this.effect(s.value));
      }
    }
    return out.join("\n");
  }
  emit(body:Row){return this.statements(new BodyReader(body).read(),true);}
}

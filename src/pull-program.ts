// Translation for a static method over an arbitrary Iterator and a slice
// callback. Rust's T is unconstrained here, so neither null nor undefined
// can be used as an end marker. Each call and each ? is evaluated once.
import type {FnItem,ImplItem,TraitItem} from "./body-declarations";
import {ensure} from "./body-inputs";
import type {Expr,Statement} from "./body-syntax";
import {ident} from "./body-values";
import {indent} from "./record-code";
import type {RecordScope} from "./record-index";
import {shape,type Capture} from "./record-repetitions";

type Value={ts:string;type:string};

function path(e:Expr){
  if(e.kind==="path"&&e.path.segments.length===1&&!e.path.qualifier&&!e.path.args[0].length)
    return e.path.segments[0];
}
function identifiers(a:Capture){
  const seen=new Set<string>();
  for(const name of Object.values(a)){
    ensure(name===ident(name)&&!seen.has(name)&&!["Result","Iterator","Ok","Err","Some","Vec","FnOnce","into_iter","Iter","Cursor",
      "Sized","Self","OutputOf"].includes(name),"conflicting iterator symbol "+name);
    seen.add(name);
  }
}
class Program{
  private readonly args=new Map<string,Value>();
  private readonly locals=new Set<string>();
  private readonly lines:string[]=[];
  private serial=0;
  private consumed=false;
  private called=false;
  private readonly input:string;
  private readonly result:string;
  constructor(private readonly scope:RecordScope,private readonly n:Capture,private readonly fallible:boolean){
    this.input=fallible?"Result<"+n.t+", "+n.e+">":n.t;
    this.result=fallible?"Result<"+n.r+", "+n.e+">":n.r;
  }
  private save(ts:string){
    const id="$"+this.serial++;
    this.lines.push("const "+id+" = "+ts+";");
    return id;
  }
  private read(e:Expr,want?:string):Value{
    const v=this.expr(e,want);
    ensure(!want||v.type===want,"unexpected iterator element "+v.type);
    return v;
  }
  private expr(e:Expr,want?:string):Value{
    const n=this.n,items=n.t+"[]";
    const p=path(e);
    if(p){
      const local=this.args.get(p);
      ensure(local,"unknown iterator variable "+p);
      this.args.delete(p);
      return local;
    }
    if(e.kind==="group")return this.read(e.inner,want);
    if(e.kind==="unary"&&e.op==="&"){
      const arr=this.read(e.value,items);
      return {type:"&"+items,ts:arr.ts};
    }
    if(e.kind==="array"&&!e.count){
      const type=want===this.input+"[]"?this.input:n.t;
      const values=e.items.map(i=>this.read(i,type));
      return {type:type+"[]",ts:"["+values.map(v=>v.ts).join(", ")+"]"};
    }
    if(e.kind==="try"&&this.fallible){
      const arg=this.read(e.value);
      const t=arg.type===this.input?n.t:arg.type==="Result<"+items+", "+n.e+">"?items:undefined;
      ensure(t,"unexpected ? operand");
      const tmp=path(e.value)?arg.ts:this.save(arg.ts);
      this.lines.push("if (!"+tmp+".ok) return "+tmp+";");
      return {type:t,ts:tmp+".value"};
    }
    if(e.kind==="call"){
      const name=path(e.callee);
      if(name===n.f&&e.args.length===1){
        ensure(!this.called,"callback was already consumed");
        this.called=true;
        const arg=this.read(e.args[0],"&"+items);
        return {type:n.r,ts:n.f+"("+arg.ts+")"};
      }
      if(name==="Ok"&&this.fallible&&e.args.length===1){
        const arg=this.read(e.args[0]);
        ensure(arg.type===n.t||arg.type===n.r,"unsupported Result payload");
        return {type:"Result<"+arg.type+", "+n.e+">",ts:"Ok("+arg.ts+")"};
      }
      if(e.callee.kind==="field"){
        const {base,key,types}=e.callee;
        if(key==="into_iter"&&!types.length&&!e.args.length&&base.kind==="array"){
          const array=this.read(base,this.input+"[]");
          const source=this.fallible?"Iter.results<"+n.t+", "+n.e+">":"into_iter<"+this.input+">";
          return {ts:source+"("+array.ts+")",type:"array iterator"};
        }
        if(key==="chain"&&!types.length&&e.args.length===1&&path(e.args[0])===n.it){
          const first=this.read(base,"array iterator");
          ensure(!this.consumed,"second iterator moved twice");
          this.consumed=true;
          return {ts:first.ts+".chain("+n.it+")",type:"chain"};
        }
        if(key==="collect"&&types.length===1&&!e.args.length){
          const rest=this.read(base,"chain");
          ensure(shape(types[0],this.fallible?"Result<Vec<_>,_>":"Vec<_>"),"unexpected collection target");
          if(this.fallible)return {ts:rest.ts+".collect_result()",type:"Result<"+items+", "+n.e+">"};
          return {ts:rest.ts+".collect()",type:items};
        }
      }
    }
    throw SyntaxError("unsupported iterator expression "+e.kind);
  }
  private bind(name:string,value:Value){
    const key=ident(name);
    ensure(name===key&&!Object.values(this.n).includes(key)&&!["Some","Ok","into_iter","Iter"].includes(key)&&
      !this.scope.find([name]),"ambiguous iterator binding "+name);
    const id=this.locals.has(name)?key+"$"+this.serial++:key;
    this.locals.add(name);
    this.lines.push("const "+id+" = "+value.ts+";");
    this.args.set(name,{ts:id,type:value.type});
  }
  private statement(s:Statement,last:boolean){
    ensure(!s.attrs.length,"unsupported iterator attribute");
    if(s.kind==="expr"&&last&&!s.semi){
      this.lines.push("return "+this.read(s.value,this.result).ts+";");
      return;
    }
    ensure(s.kind==="let"&&s.value&&!last&&!s.annotation,"unsupported iterator statement");
    if(!s.otherwise){
      const b=shape(s.pattern,"@x");
      ensure(b,"unsupported iterator binding");
      this.bind(b.x,this.read(s.value));
      return;
    }
    const b=shape(s.pattern,"Some(@x)"),e=s.value;
    ensure(b&&!this.consumed&&e.kind==="call"&&!e.args.length&&e.callee.kind==="field"&&e.callee.key==="next"&&
      !e.callee.types.length&&path(e.callee.base)===this.n.it,"unsupported iterator test");
    const step=this.save(this.n.it+".next()");
    const block=s.otherwise;
    ensure(block.kind==="block"&&block.statements.length===1,"unsupported iterator fallback");
    const ret=block.statements[0];
    ensure(ret.kind==="expr"&&!ret.attrs.length&&ret.value.kind==="jump"&&ret.value.op==="return"&&ret.value.value&&
      !ret.value.label,"missing iterator fallback");
    const at=this.lines.length,prior=this.consumed,called=this.called,live=new Map(this.args);
    const result=this.read(ret.value.value,this.result);
    const extra=this.lines.splice(at);
    this.consumed=prior;
    this.called=called;
    for(const [k,v] of live)this.args.set(k,v);
    const out="return "+result.ts+";";
    this.lines.push("if ("+step+(this.fallible?" === null":".done")+") "+(extra.length?"{\n"+indent([...extra,out].join("\n"))+"\n}":out));
    this.bind(b.x,{ts:this.fallible?step:step+".value",type:this.input});
  }
  method(fn:FnItem){
    ensure(fn.body?.length,"missing iterator body");
    for(const [i,s] of fn.body.entries())this.statement(s,i===fn.body.length-1);
    const {m,t,r,e,it,f}=this.n;
    return m+"<"+[t,r,...this.fallible?[e]:[]].join(", ")+">("+it+": "+(this.fallible?"Cursor":"Iterator")+"<"+this.input+">, "+f+
      ": (_: readonly "+t+"[]) => "+r+"): "+this.result+" {\n"+indent(this.lines.join("\n"))+"\n}";
  }
}

export function pullProgram(scope:RecordScope,d:TraitItem,impls:ImplItem[]){
  const c=shape(d.row,`pub trait @name<@t,@r>: Sized {
    type @output;
    fn @m<@i,@cb>(@it:@i,@f:@cb)-> Self::@output where @i:Iterator<Item=Self>, @cb:FnOnce(&[@t])->@r;
  }`);
  ensure(c&&impls.length===2&&["Sized","Iterator","FnOnce","Some","Ok","Vec","Result"].every(k=>scope.prelude(k)),
    "unsupported iterator contract");
  identifiers(c);
  const {name,t,r,m,output,i,cb,it,f}=c;
  const lines=[
    "export interface $"+name+"<"+t+", "+r+"> {",
    "    readonly "+output+": unknown;",
    "    "+m+"<"+i+" extends Iterator<this>, "+cb+" extends (_: readonly "+t+"[]) => "+r+">("+it+": "+i+", "+f+
      ": "+cb+"): this["+JSON.stringify(output)+"];",
    "}",
    "export type "+name+"<T, R> = T | Result<T, unknown> | $"+name+"<T, R>;",
    "export type OutputOf<S, T, R> = [S] extends [T] ? R : [S] extends [Result<T, infer E>] ? Result<R, E> :",
    "    S extends $"+name+"<T, R> ? S["+JSON.stringify(output)+"] : never;"
  ];
  const seen=new Set<boolean>();
  for(const impl of impls){
    const [slot,fn]=impl.items,fallible=impl.params.length===3;
    ensure(impl.items.length===2&&slot.kind==="type"&&fn.kind==="fn"&&!seen.has(fallible),
      "missing iterator implementation");
    const input=fallible?"Result<@t,@e>":"@t",out=fallible?"Result<@r,@e>":"@r";
    const a:Capture={name,m,output};
    ensure(shape(impl.row.slice(0,impl.row.indexOf("{")+1),`impl<@t,@r${fallible?",@e":""}> @name<@t,@r> for ${input}{`,a)&&
      shape(slot.row,"type @output="+out+";",a)&&
      shape(fn.row.slice(0,fn.row.indexOf("{")+1),`fn @m<@i,@cb>(mut @it:@i,@f:@cb)-> ${out}
        where @i:Iterator<Item=${input}>, @cb:FnOnce(&[@t])->@r, {`,a),"incompatible iterator implementation");
    identifiers(a);
    seen.add(fallible);
    lines.push("","export class impl"+name+(fallible?"Result":"")+" {",
      indent("static "+new Program(scope,a,fallible).method(fn)),"}");
  }
  return lines.join("\n");
}

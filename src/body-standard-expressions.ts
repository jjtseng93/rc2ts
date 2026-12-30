import {BodyExpressions,parseArg} from "./body-expressions";
import {StandardBindings,word} from "./body-standard-bindings";
import {canCopy,derivedCall} from "./body-derives";
import {ensure} from "./body-inputs";
import {rustLiteral} from "./body-operators";
import {term,value,unit,bool,str,plain,ident,same,integer,big,type Value,type Term,type Variables} from "./body-values";
import {parts,type Row} from "./item-syntax";
import type {Pattern} from "./body-pattern";
import type {Expr,Path} from "./body-syntax";
import {displayTemplate} from "./body-template";
import {stringToken} from "./record-code";
import type {MatchOps} from "./body-match";

const order=term("Ordering"),atomic=term("AtomicUsize");
const formatter=term("std.fmt.Formatter"),builder=term("std.fmt.DebugStruct"),written=term("std.fmt.Result");
const basic=(t:Term)=>native(t)&&(t.word||t.name==="String"||t.name==="str"||t.name==="bool");
const clean=(p:Path)=>!p.qualifier&&p.args.every(a=>!a.length);
const native=(t:Term)=>!t.def&&!t.binding&&!t.parameter;
export class StandardExpressions extends BodyExpressions{
  constructor(override readonly space:StandardBindings,vars:Variables,result:Term){super(space,vars,result);}
  protected override create(result:Term):BodyExpressions{return new StandardExpressions(this.space,this.vars,result);}
  protected override available(id:string){
    return super.available(id)&&!["Array","Number","Math","BigInt","Vec","Iter","IntoIterator","index","format_str","usize","std","Ord","Debug","format","debug_assert_failed"].includes(id);
  }
  override pattern(p:Pattern,init:Value,annotation?:Term){
    // A new Copy binding owns its own scalar fields, even if the source
    // is a field projection that will outlive the new local.
    if(p.kind==="binding"&&!p.byRef&&!init.type.borrow&&!init.type.binding&&this.space.derives.get(init.type.name)?.has("Copy")&&canCopy(this.space,init.type)&&
      (p.mutable||[...this.locals.values()].some(v=>v.ts===init.ts||init.ts.startsWith(v.ts+"."))&&!init.ts.endsWith(")"))){
      init={...init,ts:derivedCall(this.space,"clone",init.type,init.ts)};
    }
    return super.pattern(p,init,annotation);
  }
  override ops():MatchOps<Term>{
    const ops=super.ops();
    return {...ops,resolve:(p,t)=>{
      const v=this.space.io.constant(p,this.vars);
      if(!v)return ops.resolve(p,t);
      ensure(same(t,v.type),"mismatched I/O pattern");
      return {kind:"constant",ts:v.ts};
    }};
  }
  protected override path(p:Path,want?:Term):Value{
    const special=this.space.io.constant(p,this.vars);
    if(special)return special;
    const ns=p.segments.slice(0,-1),name=p.segments.at(-1)!;
    if(clean(p)&&ns.length){
      const key=ns.join("::");
      if(this.space.wide&&key==="usize"&&this.space.ctx.scope.primitive(key)&&["MAX","MIN"].includes(name))
        return value(word,this.space.useNative("usize")+"."+name);
      if(this.space.native.has("Ordering")&&this.space.runtime(ns)==="std::sync::atomic::Ordering"){
        ensure(["Relaxed","Acquire","Release","AcqRel","SeqCst"].includes(name),"invalid memory ordering");
        return value(order,this.space.useNative("Ordering")+"."+name);
      }
      const owner=key==="Self"?this.vars.get(key)?.name:key;
      const t=owner&&this.space.constantsOf.get(owner)?.get(name);
      if(owner&&t)return value(t,ident(owner)+"."+name);
    }
    return super.path(p,want);
  }
  protected override call(p:Path,args:Expr[],out:Row,want?:Term):Value{
    const ns=p.segments.slice(0,-1),name=p.segments.at(-1)!,key=ns.join("::"),scope=this.space.ctx.scope;
    if(clean(p)&&name==="default"&&ns.length&&!args.length){
      const type=key==="Self"?this.vars.get(key):key==="Default"&&scope.prelude("Default")&&!scope.find(ns)?
        want:want?.name===key?want:this.space.derives.has(key)?this.space.named(ns,[],this.vars):undefined;
      if(type&&!type.binding&&this.space.derives.get(type.name)?.has("Default"))
        return value(type,derivedCall(this.space,"default",type,""));
    }
    if(clean(p)&&key==="u64"&&scope.primitive(key)&&!this.vars.has(key)&&name==="from"&&scope.prelude("From")&&!scope.find(["From"])){
      ensure(args.length===1&&!this.space.used.has("BigInt"),"invalid u64 conversion");
      const arg=this.expr(args[0],out);
      ensure(native(arg.type)&&!arg.type.borrow&&["u8","u16","u32","bool"].includes(arg.type.name),"invalid From for u64");
      return value(term("u64"),"BigInt("+arg.ts+")");
    }
    if(this.space.wide&&clean(p)&&ns.length){
      if(name==="new"&&this.space.runtime(ns)==="std::sync::atomic::AtomicUsize"){
        ensure(args.length===1,"expected atomic value");
        return value(atomic,this.space.useNative("AtomicUsize")+".new("+this.expr(args[0],out,word).ts+")");
      }
      if(key==="Ord"&&scope.prelude(key)&&!scope.find(ns)&&["min","max"].includes(name)){
        ensure(args.length===2,"Ord argument count");
        return value(word,this.space.useNative("Ord")+"."+name+"("+args.map(a=>this.expr(a,out,word).ts).join(", ")+")");
      }
    }
    if(!this.locals.has(p.segments[0])){
      const emit=(x:Expr,o:Row,t?:Term)=>this.expr(x,o,t);
      const native=this.space.paths.call(p,this.vars,args,out,emit)??this.space.io.call(p,this.vars,args,out,emit);
      if(native)return native;
    }
    return super.call(p,args,out,want);
  }
  protected override method(input:Value,name:string,args:Expr[],typeArgs:Row[],out:Row,want?:Term):Value{
    const {ts,type:t}=input;
    if(!typeArgs.length){
      const call=(result:Term,...params:Term[])=>{
        ensure(args.length===params.length,"incorrect argument count for "+name);
        return value(result,ts+"."+name+"("+args.map((a,i)=>this.expr(a,out,params[i]).ts).join(", ")+")");
      };
      if(native(t)&&same(t,atomic)){
        if(name==="load")return call(word,order);
        if(name==="store")return call(unit,word,order);
        if(["fetch_add","fetch_sub","fetch_min","fetch_max"].includes(name))return call(word,word,order);
        if(name==="compare_exchange")return call(term("Result",word,word),word,word,order,order);
      }
      if(native(t)&&!t.borrow&&integer(t.name)&&!big(t.name)&&(name==="min"||name==="max")&&
          this.space.ctx.scope.prelude("Ord")&&!this.space.ctx.scope.find(["Ord"])){
        ensure(args.length===1&&!this.space.used.has("Math"),"invalid Ord arguments");
        const setup:Row=[],rhs=this.expr(args[0],setup,t);
        ensure(!setup.length&&!rhs.type.borrow,"invalid integer argument");
        return value(t,"Math."+name+"("+ts+", "+rhs.ts+")");
      }
      if(native(t)&&!t.word&&t.name==="u64"&&["wrapping_add","wrapping_mul"].includes(name)){
        ensure(args.length===1&&!this.space.used.has("BigInt"),"invalid wrapping operation");
        const setup:Row=[],rhs=this.expr(args[0],setup,plain(t));
        ensure(!setup.length&&!rhs.type.borrow,"invalid wrapping argument");
        return value(plain(t),this.space.helper("u64")+"."+name+"("+ts+", "+rhs.ts+")");
      }
      if(t.word&&["wrapping_add","wrapping_mul"].includes(name)){
        ensure(args.length===1,"invalid wrapping operation");
        return value(word,this.space.useNative("usize")+"."+name+"("+ts+", "+this.expr(args[0],out,word).ts+")");
      }
      const traits=t.def&&!t.binding?this.space.derives.get(t.name):undefined;
      if(name==="clone"&&!args.length&&traits?.has("Clone"))return value(plain(t),derivedCall(this.space,"clone",plain(t),ts));
      if((name==="eq"||name==="ne")&&args.length===1&&traits?.has("PartialEq")){
        const other=this.expr(args[0],out,plain(t));
        const eq=derivedCall(this.space,"eq",plain(t),ts,other.ts);
        return value(bool,name==="eq"?eq:"!("+eq+")");
      }
      if(same(t,formatter)&&name==="debug_struct"){
        ensure(t.borrow==="mut","mutable formatter required");
        return call(builder,str);
      }
      if(same(t,builder)){
        if(name==="finish")return call(written);
        if(name==="field"){
          ensure(args.length===2,"debug field arity");
          const label=this.expr(args[0],out,str),v=this.expr(args[1],out);
          ensure(v.type.borrow&&basic(v.type),"unsupported debug field type");
          return value(builder,ts+".field("+label.ts+", "+v.ts+")");
        }
      }
    }
    return this.space.paths.method(input,name,args,typeArgs,want,(x,o,t)=>this.expr(x,o,t))??
      this.space.io.method(input,name,args,typeArgs,(x,o,t)=>this.expr(x,o,t))??super.method(input,name,args,typeArgs,out,want);
  }
  protected override macro(x:Extract<Expr,{kind:"macro"}>,out:Row,want?:Term):Value{
    const event=this.space.tracing.event(x.path,x.input,this);
    if(event)return event;
    const scope=this.space.ctx.scope,key=x.path.segments.join("::");
    if(!["debug_assert","format"].includes(key))return super.macro(x,out,want);
    ensure(clean(x.path)&&scope.prelude(key)&&!scope.macro(x.path.segments),"shadowed standard macro "+key);
    const items=parts(x.input,true).map(parseArg);
    const condition=key==="debug_assert"&&items.length?this.expr(items.shift()!,out,bool):undefined;
    const msg=items.shift();
    const text=msg?.kind==="literal"?stringToken(msg.token):undefined;
    ensure(text!==undefined,"format literal required");
    if(key==="format"&&!text.includes("{:")){
      const pre:Row=[];
      const ts=displayTemplate(text,items.map(a=>this.expr(a,pre)),this.locals);
      ensure(!pre.length,"nonlocal formatting argument");
      return value(term("String"),this.space.helper("format_str")+ts);
    }
    const holes=text.match(/\{(?::\?|:0[1-9][0-9]?x)?\}/g)??[];
    ensure(!/[{}]/.test(text.replace(/\{(?::\?|:0[1-9][0-9]?x)?\}/g,""))&&holes.length===items.length,
      "unsupported format arguments");
    const args=[JSON.stringify(text)];
    const setup:Row=[];
    for(const [i,a] of items.entries()){
      const v=this.expr(a,setup),hole=holes[i];
      ensure(hole==="{}"?basic(v.type):hole==="{:?}"?this.space.debugging.has(v.type.name):v.type.word,"incorrect formatting type");
      if(hole==="{:?}"&&!v.type.binding&&this.space.derives.get(v.type.name)?.has("Debug")){
        args.push(derivedCall(this.space,"debug",v.type,v.ts));
      }else args.push(v.ts);
    }
    ensure(!setup.length,"nonlocal formatting argument");
    const list="("+args.join(", ")+")";
    if(key==="format")return value(term("String"),this.space.useNative("format")+list);
    ensure(condition&&this.space.cfg.has("debug_assertions"),"expected debug assertion configuration");
    return value(unit,"("+condition.ts+" ? undefined : "+this.space.useNative("debug_assert_failed")+list+")");
  }
  protected override evaluate(x:Expr,out:Row,want?:Term):Value{
    if(x.kind==="literal"&&this.space.wide&&(want?.word||x.token.endsWith("usize"))){
      const n=rustLiteral(x.token.replace(/usize$/,""),word);
      ensure(n.type.name==="u64"&&!x.token.endsWith("u64"),"invalid usize literal");
      return value(word,n.ts);
    }
    return this.space.paths.coerce(super.evaluate(x,out,want),want);
  }
}

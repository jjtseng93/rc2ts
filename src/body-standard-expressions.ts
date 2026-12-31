import {byteLiteral} from "./body-utf8";
import {pathBound} from "./body-path";
import {cowView} from "./body-cow";
import {boundedRange,stepRange} from "./body-ranges";
import {iteration} from "./body-iterator-bounds";
import {containerVector} from "./body-container-calls";
import {BodyExpressions,parseArg} from "./body-expressions";
import {defaultArguments} from "./body-bound-default";
import type {Signature} from "./body-values";
import {standardMacro} from "./body-assertions";
import {StandardBindings,word} from "./body-standard-bindings";
import {canCopy,defaultFor,derivedCall} from "./body-derives";
import {phantom} from "./body-marker";
import {ensure} from "./body-inputs";
import {rustLiteral} from "./body-operators";
import {term,value,unit,bool,str,plain,ident,same,integer,big,type Value,type Term,type Variables} from "./body-values";
import {parts,type Row} from "./item-syntax";
import type {Pattern} from "./body-pattern";
import type {Expr,Path} from "./body-syntax";
import {displayTemplate} from "./body-template";
import {destination,formatter,supportsFormat,writeCall,writer,written} from "./body-write";
import {stringToken} from "./record-code";
import type {MatchOps} from "./body-match";

const order=term("Ordering"),atomic=term("AtomicUsize");
const builder=term("std.fmt.DebugStruct"),tuple=term("std.fmt.DebugTuple");
const basic=(t:Term)=>native(t)&&(t.word||t.name==="String"||t.name==="str"||t.name==="bool");
const clean=(p:Path)=>!p.qualifier&&p.args.every(a=>!a.length);
const native=(t:Term)=>!t.def&&!t.binding&&!t.parameter;
export class StandardExpressions extends BodyExpressions{
  protected override witnesses(sig:Signature,concrete:Variables){
    return defaultArguments(this.space,sig,concrete,this.vars);
  }
  constructor(override readonly space:StandardBindings,vars:Variables,result:Term){super(space,vars,result);}
  protected override constructorName(key:string,t:Term){
    return this.space.io.constructorName(key,t)??super.constructorName(key,t);
  }
  protected override create(result:Term):BodyExpressions{return new StandardExpressions(this.space,this.vars,result);}
  protected override range(first:Value,last:Value,want?:Term){
    return this.space.ranges.literal(first,last,want)??super.range(first,last,want);
  }
  protected override available(id:string){
    return super.available(id)&&!["Array","Number","Math","BigInt","String","Vec","Iter","IntoIterator","utf8","whileSome","File","BufReader","index","setIndex","pushIndexed",
      "format_str","format_args","debug_argument","write_fmt","FormatBuffer","usize","std","Ord","Debug","format","debug_assert_failed",
      "divInt","remInt","divBig","remBig","shiftCount",
      "to_digit","charTest","matchScalar",
      "Uint8Array","indexRef",
      "panic","unreachable","unimplemented","assert","assert_eq","assert_ne","debug_assert","debug_assert_eq"].includes(id);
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
    return {...ops,field:(t,k,p)=>this.space.cow.field(t,k,p)??this.space.flows.field(t,k,p)??ops.field(t,k,p),resolve:(p,t)=>{
      const variant=this.space.cow.pattern(p,t)??this.space.flows.pattern(p,t);
      if(variant)return variant;
      const v=this.space.io.constant(p,this.vars)??this.space.interned.constant(p);
      if(!v)return ops.resolve(p,t);
      ensure(same(t,v.type),"mismatched constant pattern");
      return {kind:"constant",ts:v.ts};
    }};
  }
  protected override emptyCollection(x:Expr,context?:Term,hint?:Term){
    return this.space.hashes.empty(x,this.vars,context,hint)??super.emptyCollection(x,context,hint);
  }
  protected override forSource(v:Value){
    if(v.type.container?.kind==="ThinVec")return v.type.borrow==="mut"?containerVector(v,"into_iter")!:
      this.method(v,"into_iter",[],[],[]);
    return this.space.hashes.forSource(v)??v;
  }
  protected override indexValue(input:Value,index:Expr,out:Row){
    const builtin=this.space.hashes.index(input,index,(x,o,t)=>this.expr(x,o,t))??super.indexValue(input,index,out);
    if(builtin)return builtin;
    const custom=this.space.inputIndex(input.type);
    if(!custom)return;
    const key=this.expr(index,out,custom.key);
    const t=custom.result,read=input.ts+".index("+key.ts+")";
    const checked=t.def?.kind==="struct"&&t.def.form==="struct"&&!t.binding?.indexType&&!t.binding?.symbolType;
    const slot=value(t,checked?this.space.helper("indexRef")+"("+read+")":read);
    slot.write=()=>{throw SyntaxError("mutable indexing requires IndexMut");};
    return slot;
  }
  protected override path(p:Path,want?:Term):Value{
    const special=this.space.io.constant(p,this.vars)??this.space.indices.constant(p,this.vars)??
      (this.shadowed(p)?undefined:this.space.markers.constant(p,this.vars,want)??
        this.space.interned.constant(p)??this.space.hashes.constant(p,this.vars));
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
    if(ns.length&&!this.shadowed(p)&&!this.vars.has(ns[0])){
      const flow=this.space.flows.construct(p,args,this.vars,want,(x,t)=>this.expr(x,out,t));
      if(flow)return flow;
    }
    if(name==="intern"&&ns.length&&clean(p)&&!this.vars.has(key)&&scope.find(ns)?.symbolType){
      ensure(args.length===1,"expected one symbol spelling");
      return this.space.interned.intern(ns,this.expr(args[0],out,{...str,borrow:"shared"}));
    }
    if(clean(p)&&name==="fmt"&&ns.length){
      const trait=this.space.runtime(ns);
      if(trait==="std::fmt::Debug"||trait==="std::fmt::Display"){
        ensure(args.length===2&&args[1].kind==="path","invalid fmt arguments");
        const setup:Row=[],arg=this.expr(args[0],setup),f=this.expr(args[1],setup);
        ensure(!setup.length&&arg.type.borrow,"expected a borrowed format argument");
        return this.delegate(arg,f,trait==="std::fmt::Debug");
      }
    }
    if(clean(p)&&name==="default"&&ns.length&&!args.length){
      const inferred=key==="Default"&&!this.vars.has(key)&&!this.shadowed(p)&&scope.prelude("Default")&&!scope.find(ns);
      const generic=inferred?want:this.vars.get(key);
      if(generic?.parameter&&generic.defaultBound&&this.space.defaultInputs.get(this.vars)?.has(generic.name))
        return value(generic,"$default"+generic.name+"()");
      const type=key==="Self"?this.vars.get(key):inferred?
        want:want?.name===key?want:this.space.derives.has(key)?this.space.named(ns,[],this.vars):undefined;
      if(type&&!type.binding&&this.space.derives.get(type.name)?.has("Default"))
        return value(type,derivedCall(this.space,"default",type,""));
      if(inferred&&type&&!type.parameter&&!type.word&&
          (native(type)||phantom(type)||type.container||this.space.sequenceAlias(type))){
        if(!type.borrow&&type.name==="Vec")
          return value(type,this.space.helper("Vec")+".new<"+this.space.spelling(type.args[0])+">()",true);
        return value(type,defaultFor(this.space,type),!type.borrow);
      }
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
    if(!this.shadowed(p)){
      const emit=(x:Expr,o:Row,t?:Term)=>this.expr(x,o,t);
      const native=this.space.paths.call(p,this.vars,args,out,emit)??this.space.io.call(p,this.vars,args,out,emit)??
        this.space.readers.call(p,this.vars,args,out,emit)??
        this.space.cow.call(p,this.vars,args,out,want,emit)??this.space.utf8.call(p,this.vars,args,out,emit)??this.space.indices.call(p,this.vars,args,out,want,emit)??
        this.space.hashes.call(p,this.vars,args,want,emit)??this.space.nonzero.call(p,this.vars,args,out,want,emit);
      if(native)return native;
    }
    return super.call(p,args,out,want);
  }
  private delegate(input:Value,f:Value,debug:boolean){
    const {type:t,ts}=input;
    ensure(supportsFormat(this.space,t,debug),"unverified format implementation");
    const target=destination(f);
    if(t.def)return value(written,ts+".fmt("+target+")");
    if(t.name==="char")return value(written,target+".write_char("+ts+")");
    const text=t.name==="String"&&t.borrow==="mut"?ts+".text":ts;
    return value(written,this.space.useNative("write_fmt")+"("+target+", "+JSON.stringify(debug?"{:?}":"{}")+", "+text+")");
  }
  protected override method(input:Value,name:string,args:Expr[],typeArgs:Row[],out:Row,want?:Term):Value{
    const {ts,type:t}=input;
    if(boundedRange(t)){
      ensure(stepRange(t),"unsupported range method on record endpoints");
      if(!args.length&&!typeArgs.length&&(name==="clone"||name==="is_empty")){
        return value(name==="clone"?plain(t):bool,ts+"."+name+"()",true);
      }
      if(name==="contains"&&args.length===1&&!typeArgs.length){
        const setup:Row=[],arg=this.expr(args[0],setup,t.args[0]);
        ensure(!setup.length&&arg.type.borrow&&!arg.type.pointee,"expected borrowed Range element");
        return value(bool,ts+".contains("+arg.ts+")");
      }
      ensure(t.borrow!=="shared"||name==="len","shared Range is not an iterator");
      return super.method({...input,type:iteration(t)},name,args,typeArgs,out,want);
    }
    if(t.binding?.symbolType){
      ensure(!args.length&&!typeArgs.length,"unexpected symbol arguments");
      return this.space.interned.method(input,name)!;
    }
    this.space.traits.call(t,name);
    const conversion=this.space.enumConversions.method(input,name,args.length+typeArgs.length,this.names);
    if(conversion)return conversion;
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
      if((same(t,formatter)||native(t)&&t.name==="String")&&(name==="write_str"||name==="write_char")){
        const ch=name==="write_char";
        ensure(args.length===1&&(!ch||this.space.fmtImports.has("Write")),"expected fmt::Write method");
        const target=writer(this.space,input),arg=this.expr(args[0],out,ch?term("char"):{...str,borrow:"shared"});
        return value(written,target+"."+name+"("+arg.ts+")");
      }
      if(same(t,formatter)){
        destination(input);
        if(name==="debug_struct")return call(builder,{...str,borrow:"shared"});
        if(name==="debug_tuple")return call(tuple,{...str,borrow:"shared"});
      }
      if(same(t,builder)||same(t,tuple)){
        if(name==="finish"||name==="finish_non_exhaustive")return call(written);
        if(name==="field"){
          const named=same(t,builder);
          ensure(args.length===(named?2:1),"debug field arity");
          const label=named?this.expr(args[0],out,str).ts+", ":"",v=this.expr(args.at(-1)!,out);
          ensure(v.type.borrow&&supportsFormat(this.space,v.type,true)&&!v.type.def,"unsupported debug field type");
          const text=v.type.name==="String"&&v.type.borrow==="mut"?v.ts+".text":v.ts;
          return value(t,ts+".field("+label+text+")");
        }
      }
      if(name==="fmt"&&args.length===1&&args[0].kind==="path"&&!t.binding){
        const visible=(trait:string)=>this.space.fmtImports.has(trait)||this.space.formatScopes.get(this.vars)===trait;
        const debug=visible("Debug")&&supportsFormat(this.space,t,true);
        const display=visible("Display")&&supportsFormat(this.space,t,false);
        if(debug!==display)return this.delegate(input,this.expr(args[0],out),debug);
        ensure(!debug&&!this.space.debugging.has(t.name)&&!this.space.displaying.has(t.name),"ambiguous or unavailable fmt trait");
      }
    }
    const special=this.space.cow.method(input,name,args,typeArgs,want)??
      this.space.utf8.method(input,name,args,typeArgs,(x,o,t)=>this.expr(x,o,t))??
      this.space.hashes.method(input,name,args,typeArgs,(x,o,t)=>this.expr(x,o,t))??
      this.space.nonzero.method(input,name,args,typeArgs);
    if(special)return special;
    const view=cowView(input);
    if(view)return this.method(view,name,args,typeArgs,out,want);
    const sequence=this.space.indices.sequence(input,name);
    if(sequence)return super.method(sequence,name,args,typeArgs,out,want);
    return this.space.indices.method(input,name,args,typeArgs,out,(x,o,t)=>this.expr(x,o,t))??
      this.space.readers.method(input,name,args,typeArgs)??
      this.space.paths.method(input,name,args,typeArgs,want,(x,o,t)=>this.expr(x,o,t))??
      this.space.io.method(input,name,args,typeArgs,(x,o,t)=>this.expr(x,o,t))??super.method(input,name,args,typeArgs,out,want);
  }
  protected override macro(x:Extract<Expr,{kind:"macro"}>,out:Row,want?:Term):Value{
    const attributes=this.space.attributes.call(x.path,x.input,this);
    if(attributes)return attributes;
    const bug=this.space.bugs.call(x.path,x.input,this.locals,row=>{
      const setup:Row=[],v=this.expr(parseArg(row),setup,undefined,"implicit");
      ensure(!setup.length,"nonlocal diagnostic argument");
      return v;
    });
    if(bug)return bug;
    const event=this.space.tracing.event(x.path,x.input,this);
    if(event)return event;
    const standard=standardMacro(this.space,this,x,out);
    if(standard)return standard;
    const scope=this.space.ctx.scope,key=x.path.segments.join("::");
    if(!["debug_assert","format","write","writeln"].includes(key))return super.macro(x,out,want);
    ensure(clean(x.path)&&scope.prelude(key)&&!scope.macro(x.path.segments),"shadowed standard macro "+key);
    const items=parts(x.input,true).map(parseArg);
    if(key==="write"||key==="writeln"){
      const setup:Row=[],target=items.shift(),msg=items.shift();
      ensure(target,"missing writer");
      const f=writer(this.space,this.expr(target,setup)),newline=key==="writeln";
      const text=msg?.kind==="literal"?stringToken(msg.token):!msg&&newline?"":undefined;
      ensure(text!==undefined,"literal format string required");
      const call=writeCall(this.space,f,text+(newline?"\n":""),items.map(a=>this.expr(a,setup,undefined,"implicit")),this.locals);
      ensure(!setup.length,"nonlocal write argument");
      return value(written,call);
    }
    const condition=key==="debug_assert"&&items.length?this.expr(items.shift()!,out,bool):undefined;
    const msg=items.shift();
    const text=msg?.kind==="literal"?stringToken(msg.token):undefined;
    ensure(text!==undefined,"format literal required");
    const setup:Row=[];
    if(key==="format"&&!items.length&&!/[{}]/.test(text))return value(term("String"),JSON.stringify(text));
    const expressions=items.map(a=>this.expr(a,setup,undefined,"implicit"));
    ensure(!setup.length,"nonlocal formatting argument");
    if(key==="format"){
      const native=this.space.debugValues.template(text,expressions,this.locals);
      if(native!==undefined)return value(term("String"),native);
    }
    if(key==="format"&&!text.includes("{:")){
      const ts=displayTemplate(text,expressions,this.locals);
      return value(term("String"),this.space.helper("format_str")+ts);
    }
    const holes=text.match(/\{(?::\?|:0[1-9][0-9]?x)?\}/g)??[];
    ensure(!/[{}]/.test(text.replace(/\{(?::\?|:0[1-9][0-9]?x)?\}/g,""))&&holes.length===items.length,
      "unsupported format arguments");
    const args=[JSON.stringify(text)];
    for(const [i,v] of expressions.entries()){
      const hole=holes[i];
      ensure(hole==="{}"?basic(v.type):hole==="{:?}"?this.space.debugging.has(v.type.name):v.type.word,"incorrect formatting type");
      if(hole==="{:?}"&&!v.type.binding&&this.space.derives.get(v.type.name)?.has("Debug")){
        args.push(derivedCall(this.space,"debug",v.type,v.ts));
      }else args.push(v.ts);
    }
    const list="("+args.join(", ")+")";
    if(key==="format")return value(term("String"),this.space.useNative("format")+list);
    ensure(condition&&this.space.cfg.has("debug_assertions"),"expected debug assertion configuration");
    return value(unit,"("+condition.ts+" ? undefined : "+this.space.useNative("debug_assert_failed")+list+")");
  }
  protected override evaluate(x:Expr,out:Row,want?:Term):Value{
    if(x.kind==="cast"&&x.target.includes("dyn")){
      const cast=this.space.annotation(x.target,this.vars);
      ensure(pathBound(cast)&&cast.borrow==="shared","unsupported dynamic cast");
      return this.space.paths.coerce(this.expr(x.value,out),cast);
    }
    if(x.kind==="literal"&&x.token.startsWith("b")){
      const bytes=byteLiteral(x.token);
      if(bytes)return bytes;
    }
    if(x.kind==="literal"&&this.space.wide&&(want?.word||x.token.endsWith("usize"))){
      const n=rustLiteral(x.token.replace(/usize$/,""),word);
      ensure(n.type.name==="u64"&&!x.token.endsWith("u64"),"invalid usize literal");
      return value(word,n.ts);
    }
    const evaluated=this.space.cow.coerce(this.space.paths.coerce(super.evaluate(x,out,want),want),want);
    return this.space.indices.coerce(evaluated,want);
  }
}

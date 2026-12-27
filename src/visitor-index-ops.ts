// Visitor expressions can freely combine verified predicates. Keep the
// shared iteration separate from the later mutable borrow of the storage.
import {BodyReader,type Expr,type Statement} from "./body-syntax";
import {parts,type Row} from "./item-syntax";
import {indent} from "./record-code";
import {typeName} from "./record-fields";
import type {RecordScope} from "./record-index";
import {requireShape,type Capture} from "./record-repetitions";
import {variantPatterns} from "./variant-map";
import type {IndexedPolicy} from "./visitor-policy";

type Kind="bool"|"body"|"storage"|"analysis"|"entries"|"filter"|"keys"|"index"|"option"|"rows"|"entry"|"mutable"|
  "header"|"tags"|"edges"|"source"|"items"|"choice"|"element"|"void";
type Value={kind:Kind;code:string;guard?:string};
type Scope=Map<string,Value>;
type Closure=Extract<Expr,{kind:"closure"}>;

export function requireOp(v:unknown,reason:string):asserts v{
  if(!v)throw SyntaxError("invalid indexed visitor "+reason);
}
function typed(v:Value,kind:Kind){
  requireOp(v.kind===kind,"expected "+kind+", got "+v.kind);
  return v.code;
}
function path(x:Expr){
  requireOp(x.kind==="path"&&!x.path.qualifier&&!x.path.args.flat().length,"path");
  return x.path.segments;
}
export function local(env:Scope,name:string,kind:Kind){
  const code=typeName(name);
  requireOp(!env.has(name),"duplicate local "+code);
  env.set(name,{kind,code});
  return code;
}
export function one(row:Row){
  const [expr,...extra]=new BodyReader(row).read();
  requireOp(!extra.length&&expr?.kind==="expr"&&!expr.attrs.length&&!expr.semi,"single expression");
  return expr.value;
}

export class IndexedOps{
  readonly flow=new Set<string>();
  readonly collections=new Set<string>();
  readonly called=new Set<string>();
  private mutable=false;
  private predicate=false;
  constructor(private scope:RecordScope,private p:IndexedPolicy,private a:Capture,
    private helpers:Set<string>,private fields:Set<string>){}
  private prelude(id:string){
    requireOp(this.scope.prelude(id),"shadowed "+id);
    this.flow.add(id);
    return id;
  }
  private field(x:Extract<Expr,{kind:"field"}>,env:Scope):Value{
    const base=this.read(x.base,env),a=this.a;
    requireOp(!x.types.length,"field arguments");
    const code=base.code+"."+typeName(x.key);
    switch(base.kind){
      case "body":if(x.key===a.field)return {kind:"storage",code};break;
      case "mutable":
      case "entry":
        if(base.kind==="mutable"&&x.key===a.items)return {kind:"items",code};
        if(x.key===a.header)return {kind:"header",code};
        break;
      case "header":
        if(x.key===a.kind)return {kind:"tags",code};
        if(x.key===a.source)return {kind:"source",code};
    }
    throw SyntaxError("unsupported visitor field "+code);
  }
  private callback(fn:Expr,kind:"index"|"pair",env:Scope){
    requireOp(fn.kind==="closure"&&!fn.move&&!fn.result&&fn.params.length===1,"closure");
    const nested=new Map(env),params=this.parameters(fn,kind,nested);
    if(kind==="index")return params+" => "+typed(this.read(fn.body,nested),"bool");
    requireOp(fn.body.kind==="block"&&!fn.body.modifier&&!fn.body.label,"filter body");
    return params+" => {\n"+indent(this.emit(fn.body.statements,nested,"option"))+"\n}";
  }
  private parameters(fn:Closure,kind:"index"|"pair",env:Scope){
    const [arg]=fn.params;
    if(kind==="index"){
      requireOp(arg.length===1,"element parameter");
      return local(env,arg[0],"index");
    }
    const pair:Capture={};
    requireShape(arg,"(@key,@value)",pair);
    return "(["+local(env,pair.key,"index")+", "+local(env,pair.value,"entry")+"])";
  }
  private call(x:Extract<Expr,{kind:"call"}>,env:Scope):Value{
    const a=this.a,c=x.callee,args=x.args;
    const values=(kinds:Kind[])=>{
      requireOp(args.length===kinds.length,"arity");
      return "("+kinds.map((k,i)=>typed(this.read(args[i],env),k)).join(", ")+")";
    };
    if(c.kind==="field"){
      const v=this.read(c.base,env),key=typeName(c.key),name=v.code+"."+key;
      requireOp(!c.types.length,"method arguments");
      if(v.kind==="storage"&&!args.length){
        if(key===a.borrow&&!this.mutable){
          this.mutable=true;
          return {kind:"rows",code:name+"()"};
        }
        requireOp(!this.mutable,"read after mutable borrow");
        if(key===a.analysisOp)return {kind:"analysis",code:name+"()"};
        if(key==="iter_enumerated")return {kind:"entries",code:name+"()"};
      }
      if(v.kind==="entries"&&key==="filter_map"&&args.length===1)
        return {kind:"filter",code:name+"("+this.callback(args[0],"pair",env)+")"};
      if(v.kind==="filter"&&key==="collect")return {kind:"keys",code:name+values([])};
      if(v.kind==="analysis"&&(key===a.unary||key===a.binary))
        return {kind:"bool",code:name+values(key===a.unary?["index"]:["index","index"])};
      if(v.kind==="header"&&key===a.edges)return {kind:"edges",code:name+values([])};
      if(v.kind==="edges"&&key==="any"&&args.length===1)
        return {kind:"bool",code:name+"("+this.callback(args[0],"index",env)+")"};
      if(v.kind==="items"&&key==="push")
        return {kind:"void",code:name+values(["element"])};
      throw SyntaxError("unsupported visitor call "+name);
    }
    const names=path(c),[id]=names;
    requireOp(!env.has(id),"shadowed call");
    if(names.length===1){
      if(id==="Some")return {kind:"option",code:this.prelude(id)+values(["index"])};
      if(this.helpers.has(id)){
        this.called.add(id);
        return {kind:"bool",code:id+values(["analysis","index","entry"])};
      }
    }
    if(id===a.element&&names.length===2&&names[1]===a.create)
      return {kind:"element",code:id+"."+a.create+values(["source","choice"])};
    throw SyntaxError("unsupported visitor callee "+names.join("::"));
  }
  private read(x:Expr,env:Scope):Value{
    const a=this.a;
    switch(x.kind){
      case "literal":
        requireOp(x.token==="true"||x.token==="false","boolean literal");
        return {kind:"bool",code:x.token};
      case "path":{
        const names=path(x),[id,variant]=names;
        if(names.length===1){
          const value=env.get(id);
          if(value)return value;
          if(id==="None")return {kind:"option",code:this.prelude(id)};
        }
        if(id===a.variants&&!env.has(id)&&names.length===2){
          const tag=variantPatterns(this.scope,this.p.graph.tags,[id,"::",variant])[0];
          requireOp(this.p.graph.tags.conditions.get(tag.name)==="unit","data-bearing statement");
          return {kind:"choice",code:"{ tag: "+id+"."+variant+" }"};
        }
        break;
      }
      case "group":{
        const v=this.read(x.inner,env);
        return {...v,code:"("+v.code+")"};
      }
      case "field":return this.field(x,env);
      case "call":return this.call(x,env);
      case "unary":{
        if(x.op==="!")return {kind:"bool",code:"!"+typed(this.read(x.value,env),"bool")};
        if(x.op==="& mut"&&x.value.kind==="index"){
          const rows=typed(this.read(x.value.base,env),"rows"),i=typed(this.read(x.value.index,env),"index");
          // Only simple bindings: the range check and access must never
          // re-evaluate a call. Keep invalid JS indices from wrapping.
          requireOp(x.value.base.kind==="path"&&x.value.index.kind==="path","indexed place");
          const guard="if (("+i+" >>> 0) !== "+i+" || "+i+" >= "+rows+".length) throw RangeError();";
          return {kind:"mutable",guard,code:rows+"["+i+" >>> 0]"};
        }
        break;
      }
      case "binary":{
        requireOp(x.op==="||"||x.op==="&&","boolean operator");
        const lhs=typed(this.read(x.lhs,env),"bool"),rhs=typed(this.read(x.rhs,env),"bool");
        return {kind:"bool",code:lhs+" "+x.op+" "+rhs};
      }
      case "macro":{
        const [value,pattern,...more]=parts(x.input);
        requireOp(x.path.segments.join("::")==="matches"&&!x.path.qualifier&&!x.path.args.flat().length&&
          !this.scope.macro(["matches"])&&this.scope.prelude("matches")&&x.delimiter==="("&&pattern&&!more.length,"match");
        const tag=typed(this.read(one(value),env),"tags"),ids=variantPatterns(this.scope,this.p.tags,pattern);
        requireOp(ids.every(v=>v.prefix===a.choices),"variant path");
        this.flow.add("matchTag as matches");
        const cases=ids.map(v=>v.prefix+"."+v.name).join(", ");
        return {kind:"bool",code:"matches("+tag+", ["+cases+"], true, false)"};
      }
    }
    throw SyntaxError("unsupported visitor expression "+x.kind);
  }
  private block(x:Expr,env:Scope,output:Kind){
    requireOp(x.kind==="block"&&!x.label&&!x.modifier,"block");
    return "{\n"+indent(this.emit(x.statements,new Map(env),output))+"\n}";
  }
  private emit(stmts:Statement[],env:Scope,output:Kind):string{
    const lines:Row=[];
    let returns=false;
    for(const [i,stmt] of stmts.entries()){
      requireOp(!stmt.attrs.length&&!returns,"attribute or unreachable statement");
      if(stmt.kind==="let"){
        requireOp(stmt.pattern.length===1&&stmt.value&&!stmt.otherwise,"local");
        const v=this.read(stmt.value,env);
        if(v.guard){
          requireOp(stmt.value.kind==="unary","borrow binding");
          lines.push(v.guard);
        }
        requireOp(["analysis","keys","rows","mutable","source","bool","index"].includes(v.kind),"local value");
        const id=local(env,stmt.pattern[0],v.kind);
        requireOp(!this.fields.has(id),"shadowed import");
        let annotation="";
        if(stmt.annotation){
          requireOp(v.kind==="keys"&&this.scope.prelude("Vec"),"annotation");
          requireShape(stmt.annotation,"Vec<@index>",this.a);
          this.collections.add("Vec");
          annotation=": Vec<"+this.a.index+">";
        }
        lines.push("let "+id+annotation+" = "+v.code+";");
        continue;
      }
      requireOp(stmt.kind==="expr","local item");
      const x=stmt.value,tail=!stmt.semi&&i===stmts.length-1;
      if(x.kind==="loop"){
        requireOp(!x.label&&x.op==="for"&&x.input&&x.pattern?.length===1&&output==="void","loop");
        const data=typed(this.read(x.input,env),"keys"),child=new Map(env),id=local(child,x.pattern[0],"index");
        lines.push("for (const "+id+" of "+data+") "+this.block(x.body,child,"void"));
      }else if(x.kind==="if"){
        const condition=typed(this.read(x.test,env),"bool"),kind=tail&&x.no?output:"void";
        lines.push("if ("+condition+") "+this.block(x.yes,env,kind)+(x.no?" else "+this.block(x.no,env,kind):""));
        returns=kind!=="void";
      }else if(x.kind==="jump"){
        requireOp(x.op==="return"&&!x.label&&x.value&&this.predicate,"return");
        lines.push("return "+typed(this.read(x.value,env),"bool")+";");
        returns=true;
      }else{
        returns=tail&&output!=="void";
        lines.push((returns?"return ":"")+typed(this.read(x,env),returns?output:"void")+";");
      }
    }
    requireOp(returns||output==="void","missing result");
    return lines.join("\n");
  }
  visit(stmts:Statement[],env:Scope,output:"void"|"bool"){
    this.mutable=false;
    this.predicate=output==="bool";
    return this.emit(stmts,env,output);
  }
}

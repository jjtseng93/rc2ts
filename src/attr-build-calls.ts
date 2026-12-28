// Type check builder expressions before emitting them. A shadowing let
// starts after its initializer so the previous Path can become an Expr.
import {BuildMethods,thinVector} from "./attr-build-model";
import {parts} from "./fragment";
import type {Row} from "./item-syntax";
import {MethodSyntax} from "./method-syntax";
import {indent} from "./record-code";
import {typeName} from "./record-fields";
import type {RecordScope} from "./record-index";
import {requireShape,shape,type Capture} from "./record-repetitions";
import {need} from "./traversal-model";

export type Value={code:string;type:string};
export type Call=(args:Row[],scope:BuilderBlock)=>Value;
export type BuilderState={scope:RecordScope;methods:BuildMethods;symbols:Map<string,string>;calls:Map<string,Call>;reserved:Set<string>};
export function symbol(state:BuilderState,key:string){
  const value=state.scope.find(["sym",key])?.symbolValue;
  need(value!==undefined,"builder symbol "+key);
  state.symbols.set(key,value);
  return value;
}
function value(type:string,code:string):Value{return {type,code};}
export function expectType(v:Value,type:string){
  need(v.type===type,"expected "+type+", found "+v.type);
  return v.code;
}
export class BuilderBlock{
  readonly locals=new Map<string,Value>();
  readonly emitted=new Set<string>();
  constructor(readonly state:BuilderState){}
  child(){
    const inner=new BuilderBlock(this.state);
    for(const [k,v] of this.locals)inner.locals.set(k,v);
    for(const name of this.emitted)inner.emitted.add(name);
    return inner;
  }
  bind(name:string,type:string){
    typeName(name);
    need(!this.state.reserved.has(name),"shadowed builder import");
    let code=name;
    for(let n=2;this.emitted.has(code);n++)code=name+n;
    this.emitted.add(code);
    this.locals.set(name,value(type,code));
    return code;
  }
  arg(row:Row,type:string){return expectType(this.expr(row),type);}
  invoke(target:string,args:Row[],types:Row,result:string){
    need(args.length===types.length,"builder arity "+target);
    const values=args.map((r,i)=>this.arg(r,types[i]));
    return value(result,target+"("+values.join(", ")+")");
  }
  expr(row:Row):Value{
    const a:Capture={};
    if(this.state.reserved.has("Delimiter")&&shape(row,"Delimiter::Parenthesis"))return value("Delimiter","Delimiter.Parenthesis");
    if(this.state.reserved.has("TokenStream")&&shape(row,"TokenStream::default()"))return value("TokenStream","TokenStream.default()");
    if(shape(row,"sym::@key",a)){
      symbol(this.state,a.key);
      return value("Symbol","sym."+a.key);
    }
    if(this.state.reserved.has("TyKind")&&shape(row,"TyKind::Never"))return value("TyKind","TyKind.Never");
    if(this.state.reserved.has("Mutability")&&shape(row,"Mutability::Mut"))return value("Mutability","Mutability.Mut");
    if(shape(row,"Generics::default()"))
      return value("Generics","{ params: [], where_clause: { has_where_token: false, predicates: [], span: DUMMY_SP }, span: DUMMY_SP }");
    if(shape(row,"FnHeader{safety:Safety::Unsafe(@sp),..FnHeader::default()}",a)){
      const span=this.arg([a.sp],"Span");
      return value("FnHeader","{ safety: Safety.Unsafe("+span+"), coroutine_marker: null, constness: Const.No, ext: Extern.None }");
    }
    if(row[0]==="FnSig"&&row[1]==="{"){
      requireShape(row,"FnSig{decl,header,span}",{});
      const fields=["decl","header","span"].map((f,i)=>{
        const v=this.arg([f],["FnDecl","FnHeader","Span"][i]);
        return v===f?f:f+": "+v;
      });
      return value("FnSig","{ "+fields.join(", ")+" }");
    }
    const c=new MethodSyntax(row);
    if(c.accept("&")){
      const args=parts(c.group("["));c.done();
      return value("Symbol[]","["+args.map(r=>this.arg(r,"Symbol")).join(", ")+"]");
    }
    if(c.accept("thin_vec","!")){
      const args=parts(c.group("["));c.done();thinVector(this.state.scope,args.length);
      const values=args.map(r=>this.expr(r));
      need(values.every(v=>v.type===values[0].type),"heterogeneous thin vector");
      return value(values[0].type+"[]","thin_vec("+values.map(v=>v.code).join(", ")+")");
    }
    let name=typeName(c.take());
    const local=this.locals.get(name);
    if(local){
      if(c.rest().length===0)return local;
      c.need(".");const id=typeName(c.take());
      if(!c.rest().length){
        const type=local.type==="AllocatorMethod"&&id==="name"?"Symbol":local.type==="AllocatorMethodInput"&&id==="name"?"str":"";
        need(type,"builder field "+id);
        return value(type,local.code+"."+id);
      }
      const args=parts(c.group("("));c.done();
      if(local.type==="Ty"&&id==="clone"&&!args.length)return value("Ty",local.code+".clone()");
      need(local.type==="ExtCtxt","builder receiver");
      const method=this.state.methods.method(id);
      return this.invoke(local.code+"."+id,args,method.types,method.result);
    }
    while(c.accept("::"))name+="."+typeName(c.take());
    if(name==="ALLOC_ERROR_HANDLER"&&!c.rest().length&&this.state.reserved.has(name))return value("Symbol",name);
    const args=parts(c.group("("));c.done();
    switch(name){
      case "Some":return this.invoke(name,args,["Block"],"Block | null");
      case "ast.FnRetTy.Ty":return this.invoke("FnRetTy.Ty",args,["Ty"],"FnRetTy");
      case "ItemKind.Fn":return this.invoke(name,args,["Fn"],"ItemKind");
      case "global_fn_name":return this.invoke(name,args,["Symbol"],"str");
      case "Symbol.intern":need(this.state.scope.find(["Symbol"])?.owner.id==="rustc_span::symbol","unbound symbol");return this.invoke(name,args,["str"],"Symbol");
      case "Ident.from_str_and_span":{
        need(args.length===2&&args[0][0]==="&","borrowed ident name");
        return value("Ident","Ident.new(Symbol.intern("+this.arg(args[0].slice(1),"str")+"), "+this.arg(args[1],"Span")+")");
      }
    }
    const call=this.state.calls.get(name);
    need(call,"unknown builder function "+name);
    return call(args,this);
  }
  letBinding(row:Row,extra?:(rhs:Row)=>Value|undefined){
    const [keyword,name,eq,...rhs]=row;
    need(keyword==="let"&&eq==="=","simple builder binding");
    const v=extra?.(rhs)??this.expr(rhs);
    const annotation=["FnHeader","FnSig"].includes(v.type)?": "+v.type:"";
    return "let "+this.bind(name,v.type)+annotation+" = "+v.code+";";
  }
  block(row:Row,result:string){
    const rows=parts(row,";"),tail=rows.pop();
    need(tail&&row.at(-1)!==";","builder return");
    return indent([...rows.map(r=>this.letBinding(r)),"return "+this.arg(tail,result)+";"].join("\n"));
  }
}

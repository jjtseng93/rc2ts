import {BodyReader,type Expr,type Path,type Statement} from "./body-syntax";
import {parts,type Row} from "./item-syntax";
import {stringToken} from "./record-code";
import {typeName} from "./record-fields";
import {shape} from "./record-repetitions";
import {expectKind,generic,SyntaxModel,type Env,type Handler,type Value,value} from "./syn-model-types";
import {need} from "./traversal-model";

export function path(p:Path){
  need(!p.qualifier&&p.args.every(a=>!a.length),"unsupported syntax path");
  return p.segments.join("::");
}
export function block(e:Expr):Statement[]{
  need(e.kind==="block"&&!e.modifier&&!e.label,"expected syntax block");
  return e.statements;
}
function single(e:Expr){
  const body=block(e);
  need(body.length===1&&body[0].kind==="expr"&&!body[0].attrs.length&&!body[0].semi,"expected a syntax expression");
  return body[0].value;
}
export function bind(env:Env,name:string,slot:Value,mutable=false){
  const used=new Set([...env.values()].map(x=>x.code));
  const id=typeName(name);
  let code=id;
  while(used.has(code))code+="_";
  env.set(name,{...slot,code,mutable});
  return code;
}
export function requireLocal(env:Env,key:string){
  const x=env.get(key);
  need(x&&x.kind!=="pending","unresolved syntax value "+key);
  return x;
}
export function macroArg(p:Row){
  const [s,...rest]=new BodyReader(p).read();
  need(!rest.length&&s?.kind==="expr"&&!s.attrs.length&&!s.semi,"invalid format argument");
  return s.value;
}
export function itemType(kind:string){
  const punct=generic(kind,"Punctuated");
  if(punct)return punct.slice(0,punct.indexOf(","));
  return generic(kind,"Vec")??generic(kind,"Iterator");
}
export class ModelValues {
  protected offset:number;
  constructor(readonly m:SyntaxModel,readonly handler:Handler){
    this.offset=m.view.locate(handler.fn);
  }
  protected api(name:string){return this.m.use(name);}
  protected expr(e:Expr,env:Env,hint?:string):Value{
    switch(e.kind){
      case "path":{
        const p=path(e.path),[owner,tag]=e.path.segments;
        if(e.path.segments.length===2&&this.m.variants.get(owner)?.get(tag)?.length===0)
          return value(owner,this.api("Variant")+"("+JSON.stringify(tag)+")");
        return requireLocal(env,p);
      }
      case "literal":{
        const s=stringToken(e.token);
        if(s!==undefined)return value("str",JSON.stringify(s));
        if(/^\d+$/.test(e.token)&&Number.isSafeInteger(+e.token)&&+e.token<=0x7fffffff)return value("i32",e.token);
        if(/^'[\x20-\x7e]'$/.test(e.token))return value("char",e.token);
        throw SyntaxError("unsupported syntax literal");
      }
      case "struct":{
        const name=path(e.path),fields=this.m.records.get(name);
        need(fields&&!this.m.defaults.has(name)&&!e.defaults&&!e.base&&fields.size===e.fields.length,"invalid syntax constructor "+name);
        const args:Row=[];
        for(const [i,[key,t]] of [...fields].entries()){
          const f=e.fields[i];
          need(!f.attrs.length&&f.name===key,"unexpected syntax construction order");
          const code=expectKind(f.value?this.expr(f.value,env,t):requireLocal(env,key),t);
          args.push(this.m.byValue(name)&&code!==key?key+": "+code:code);
        }
        return value(name,this.m.byValue(name)?"{ "+args.join(", ")+" }":"new "+name+"("+args.join(", ")+")");
      }
      case "tuple":{
        need(!e.count&&e.items.length>=2,"unsupported tuple");
        const values=e.items.map(x=>this.expr(x,env));
        const kind="("+values.map(x=>x.kind).join(",")+")";
        if(kind==="(TokenStream,Vec<syn::Error>)"){
          const output=values[0].code==="output"?"output":"output: "+values[0].code;
          const errors=values[1].code==="errors"?"errors":"errors: "+values[1].code;
          return value(kind,"{ "+output+", "+errors+" }");
        }
        return value(kind,"["+values.map(x=>x.code).join(", ")+"]");
      }
      case "unary":{
        const x=this.expr(e.value,env,hint);
        if(e.op==="!")return value("bool","!("+expectKind(x,"bool")+")");
        need(e.op==="&"||e.op==="& mut"&&x.mutable,"invalid syntax borrow");
        return {...x,mutable:e.op==="& mut",borrow:e.op==="& mut"?"mut":"shared"};
      }
      case "group":return this.expr(e.inner,env,hint);
      case "range":{
        need(e.op==="..="&&e.start&&e.stop,"unsupported input range");
        const first=this.expr(e.start,env),last=this.expr(e.stop,env);
        need(first.kind===last.kind&&(first.kind==="char"||first.kind==="i32"),"incompatible range");
        return {kind:"Iterator<"+first.kind+">",code:this.api("inclusive")+"("+first.code+", "+last.code+")",sequence:true};
      }
      case "binary":{
        need(e.op==="+","unsupported arithmetic");
        const left=expectKind(this.expr(e.lhs,env),"usize"),right=expectKind(this.expr(e.rhs,env),"usize");
        return value("usize",left+" + "+right);
      }
      case "macro":return this.macro(e,env);
      case "call":return this.call(e,env,hint);
      case "field":{
        need(!e.types.length,"unexpected field parameters");
        const x=this.expr(e.base,env),key=x.kind+"."+e.key;
        const field=this.m.records.get(x.kind)?.get(e.key)??
          (key==="ExprLit.lit"?"Lit":key==="ExprMacro.mac"?"Macro":key==="Macro.path"?"path":undefined);
        need(field,"unknown syntax field "+key);
        return {kind:field,code:x.code+"."+typeName(e.key),mutable:x.mutable};
      }
      case "index":{
        const x=this.expr(e.base,env),entry=generic(x.kind,"IndexMap");
        need(entry?.startsWith("String,"),"unsupported syntax index");
        return value(entry!.slice(7),x.code+".index("+expectKind(this.expr(e.index,env),"str")+")");
      }
      case "try":return this.tryExpr(e.value,env,hint);
      case "if":{
        need(e.no,"missing syntax alternative");
        const test=expectKind(this.expr(e.test,env),"bool");
        const yes=this.expr(single(e.yes),env,hint),no=this.expr(single(e.no),env,yes.kind);
        return value(yes.kind,test+" ? "+yes.code+" : "+expectKind(no,yes.kind));
      }
    }
    throw SyntaxError("unsupported syntax model expression "+e.kind);
  }
  private macro(e:Extract<Expr,{kind:"macro"}>,env:Env,fragment=false):Value{
    const key=path(e.path);
    if(key==="quote"){
      this.m.api.check(key);this.api(fragment?key:"TokenStream");
      const code=this.m.view.template(this.offset+e.end,e.input,(name,list)=>{
        const v=requireLocal(env,name);
        if(list)return expectKind(v,"Vec<TokenStream>");
        if(v.kind==="u32")return v.code;
        if(v.kind==="String"||v.kind==="str")return this.api("quoted")+"("+v.code+")";
        need(["Ident","TokenStream","LitStr","Macro","Expr"].includes(v.kind),"nonquotable syntax "+v.kind);
        return v.code;
      },!fragment,name=>requireLocal(env,name).kind==="u32"?"u32":"");
      return value(fragment?"Quoted":"TokenStream",code);
    }
    if(key==="braced"){
      const p=shape(e.input,"@target in @parent");
      need(p&&this.handler.parser,"unsupported brace parser");
      this.m.api.check(key);
      const target=env.get(p.target),parent=requireLocal(env,p.parent);
      need(target?.kind==="pending"&&parent.kind==="ParseStream","invalid group cursors");
      target.kind="ParseStream";
      return value("()","let "+target.code+" = "+this.api("braced")+"("+parent.code+")");
    }
    this.m.standard(key);
    if(key==="format"){
      const text=e.input.length===1&&stringToken(e.input[0]);
      need(typeof text==="string","expected a format string");
      const args:Row=[];
      let at=0;
      for(const hit of text.matchAll(/\{([\p{ID_Start}_]\p{ID_Continue}*)\}/gu)){
        const before=text.slice(at,hit.index);
        need(!/[{}]/.test(before),"unsupported format directive");
        args.push(JSON.stringify(before),expectKind(requireLocal(env,hit[1]),"str"));
        at=hit.index+hit[0].length;
      }
      need(!/[{}]/.test(text.slice(at)),"unsupported format directive");
      return value("String",[...args,JSON.stringify(text.slice(at))].join(" + "));
    }
    if(key==="file"&&!e.input.length){
      need(this.m.ctx.sourcePath,"missing source-relative path");
      return value("str",JSON.stringify(this.m.ctx.sourcePath));
    }
    if(key==="concat"){
      const items=parts(e.input).map(p=>expectKind(this.expr(macroArg(p),env),"str"));
      return value("str",items.join(" + "));
    }
    throw SyntaxError("unresolved model macro "+key);
  }

  private tryExpr(e:Expr,env:Env,hint?:string):Value{
    need(this.handler.parser&&e.kind==="call","unsupported parser result propagation");
    const c=e.callee;
    if(c.kind==="path"&&path(c.path)==="Punctuated::parse_terminated"){
      const t=hint&&generic(hint,"Punctuated");
      need(t&&hint&&e.args.length===1,"unconstrained list parser");
      const element=itemType(hint)!,sep=t.slice(element.length+8,-1);
      this.m.type(hint);
      const arg=this.expr(e.args[0],env);
      need(arg.borrow==="shared"&&this.m.parsers.has(element),"unverified list element");
      return value(hint,this.api("Punctuated")+".parse_terminated("+expectKind(arg,"ParseStream")+", "+
        JSON.stringify(sep)+", p => p.end("+element+".parse(p)))");
    }
    need(c.kind==="field"&&c.key==="parse"&&!e.args.length&&c.types.length<=1,"unverified parser input");
    const name=expectKind(this.expr(c.base,env),"ParseStream");
    const kind=c.types[0]?.join("")??hint;
    need(kind,"unconstrained parser");
    const kw=kind.split("::");
    if(kw.length===2&&this.m.keywords.get(kw[0])?.has(kw[1]))
      return value("()",name+".token("+kw.join(".")+")");
    if(kind.startsWith("Token![")&&kind.endsWith("]")){
      const token=kind.slice(7,-1);
      this.m.api.token(token);
      return value("()",name+".token("+JSON.stringify(token)+")");
    }
    const optional=generic(kind,"Option");
    if(optional?.startsWith("Token![")&&optional.endsWith("]")){
      this.m.standard("Option");
      const token=optional.slice(7,-1);
      this.m.api.token(token);
      return value(kind,name+".optional("+JSON.stringify(token)+")");
    }
    if(this.m.parsers.has(kind))return value(kind,kind+".parse("+name+")");
    need(["Ident","LitStr","Expr"].includes(kind),"unknown parse type "+kind);
    this.m.api.check(kind);
    return value(kind,name+"."+(kind==="LitStr"?"lit_str":kind.toLowerCase())+"()");
  }
  protected invoke(h:Handler,env:Env,args:Expr[],receiver?:Value){
    const entry=h.fn.receiver;
    need(!!entry===!!receiver&&(entry?.kind!=="mut"||receiver?.mutable)&&h.args.length===args.length&&!h.parser,
      "invalid syntax function call "+h.name);
    const params=h.args.map((formal,i)=>{
      const actual=this.expr(args[i],env,formal.kind);
      need(formal.borrow===actual.borrow||formal.borrow==="shared"&&actual.kind==="str",
        "invalid syntax parameter borrow "+formal.name);
      if(formal.borrow==="shared"&&formal.kind.startsWith("[")&&formal.kind.endsWith("]"))
        return expectKind(actual,"Vec<"+formal.kind.slice(1,-1)+">");
      return expectKind(actual,formal.kind);
    });
    const owner=receiver?.code??h.owner;
    return value(h.result,(owner?owner+".":"")+h.name+"("+params.join(", ")+")");
  }
  private call(e:Extract<Expr,{kind:"call"}>,env:Env,hint?:string):Value{
    const {callee:c,args}=e;
    if(c.kind==="path"){
      const key=path(c.path);
      need(!env.has(key),"shadowed syntax callee");
      const f=this.m.methods.get(key);
      if(f)return this.invoke(f,env,args);
      const [owner,id]=c.path.segments;
      const variant=c.path.segments.length===2&&this.m.variants.get(owner)?.get(id);
      if(variant){
        need(args.length===variant.length&&variant.length,"invalid payload arity");
        return value(owner,this.api("Variant")+"("+[JSON.stringify(id),...args.map((a,i)=>expectKind(this.expr(a,env,variant[i]),variant[i]))].join(", ")+")");
      }
      if(key==="Ok"&&this.handler.parser&&args.length===1){
        this.m.standard(key);
        return value(this.handler.result,expectKind(this.expr(args[0],env,this.handler.result),this.handler.result));
      }
      if(key==="Span::call_site"&&!args.length){
        this.m.api.check("Span");return value("Span",this.api("Span")+".call_site()");
      }
      if(key==="Default::default"&&!args.length&&hint&&generic(hint,"Punctuated")){
        this.m.standard("Default");return value(hint,"[]");
      }
      if(id==="default"&&!args.length&&this.m.defaults.has(owner))return value(owner,"new "+owner+"()");
      if(key==="IndexMap::with_capacity"&&hint&&generic(hint,"IndexMap")&&args.length===1){
        this.m.type(hint);
        return value(hint,"IndexMap.with_capacity("+expectKind(this.expr(args[0],env),"usize")+")");
      }
      if((key==="syn::Error::new"||key==="syn::Error::new_spanned")&&args.length===2){
        this.m.api.check("syn::Error");this.api("syn");
        const site=this.expr(args[0],env),msg=this.expr(args[1],env);
        need(key.endsWith("::new")?site.kind==="Span":site.kind==="Expr"||site.kind==="Macro","invalid syntax error site");
        need(["str","String","VarError"].includes(msg.kind),"invalid syntax error message");
        return value("syn::Error",key.replaceAll("::",".")+"("+site.code+", "+msg.code+")");
      }
      if(key==="u32::try_from"&&args.length===1){
        this.m.standard("TryFrom");need(this.m.ctx.scope.primitive("u32"),"shadowed u32");
        return value("TryU32",this.api("u32")+".try_from("+expectKind(this.expr(args[0],env),"usize")+")");
      }
      if(key==="proc_macro::is_available"||key==="proc_macro::tracked::env_var"){
        const b=this.m.ctx.scope.find(c.path.segments);
        need(b?.external===key&&b.kind==="fn"&&!b.owner.local,"unverified macro bridge");
        this.api("proc_macro");
        if(key.endsWith("is_available")&&!args.length)return value("bool","proc_macro.is_available()");
        if(key.endsWith("env_var")&&args.length===1)
          return value("EnvResult","proc_macro.tracked.env_var("+expectKind(this.expr(args[0],env),"String")+")");
      }
      if(key==="syn::parse2"&&hint&&this.m.parsers.has(hint)&&args.length===1){
        this.m.api.check(key);
        const input=expectKind(this.expr(args[0],env),"TokenStream");
        return value("Parsed<"+hint+">",this.api("syn")+".parse2("+input+", "+hint+".parse)");
      }
      throw SyntaxError("unknown syntax helper "+key);
    }
    need(c.kind==="field"&&!c.types.length,"unsupported syntax invocation");
    const x=this.expr(c.base,env),k=x.kind+"."+c.key,name=x.code;
    const f=this.m.methods.get(x.kind+"::"+c.key);
    if(f)return this.invoke(f,env,args,x);
    const entry=generic(x.kind,"IndexMap")?.slice(7),item=itemType(x.kind);
    if(!args.length){
      if(k==="Ident.span")return value("Span",name+".span()");
      if(k==="LitStr.value")return value("String",this.api("valueOf")+"("+name+")");
      if(k==="LitStr.clone"||k==="Macro.clone")return value(x.kind,name+".clone()");
      if(k==="Macro.parse_body")return value("ParsedBody",name+".parse_body()");
      if(k==="str.to_owned"||k==="str.to_string"||k==="String.to_string")return value("String",name);
      if(k==="Ident.to_string")return value("String",name+".to_string()");
      if(k==="i32.to_string"||k==="char.to_string")return value("String","String("+name+")");
      if(k==="syn::Error.to_compile_error")return value("TokenStream",name+".to_compile_error()");
      if(entry&&c.key==="len")return value("usize",name+".len()");
      if(item&&!x.sequence&&c.key==="len")return value("usize",name+".length");
      if(item&&!x.sequence&&(c.key==="iter"||c.key==="into_iter"))return value("Iterator<"+item+">",name);
      if(item&&x.sequence&&c.key==="clone")return {...x,code:name+".clone()"};
      if(item&&x.sequence&&c.key==="count")return value("usize",name+".count()");
      if(generic(x.kind,"Option")?.startsWith("Token![")&&c.key==="is_some")return value("bool",name+".is_some()");
    }
    if(entry&&c.key==="insert"&&args.length===2){
      need(x.mutable,"immutable map insertion");
      return value("()",name+".insert("+expectKind(this.expr(args[0],env),"String")+", "+expectKind(this.expr(args[1],env),entry)+")");
    }
    need(args.length===1,"unsupported syntax call "+k);
    const a=args[0];
    if(item&&x.kind.startsWith("Iterator")&&c.key==="map"){
      need(a.kind==="closure"&&!a.result&&!a.move&&a.params.length===1&&a.params[0].length===1,"invalid syntax map callback");
      const nested=new Map(env),param=bind(nested,a.params[0][0],value(item,""));
      // A materialized map may only run a pure projection. A closure with
      // observable effects would need a lazy iterator, including on break.
      const invoke=a.body.kind==="call"&&!a.body.args.length&&a.body.callee;
      need(invoke&&invoke.kind==="field"&&invoke.base.kind==="path"&&path(invoke.base.path)===a.params[0][0]&&
        (x.sequence&&(item==="i32"||item==="char")&&invoke.key==="to_string"||
         !x.sequence&&item==="syn::Error"&&invoke.key==="to_compile_error"),"unsupported syntax iterator effects");
      const result=this.expr(a.body,nested);
      need(result.kind==="String"||result.kind==="TokenStream","unsupported iterator projection");
      return {kind:"Iterator<"+result.kind+">",code:name+".map("+param+" => "+result.code+")",sequence:x.sequence};
    }
    const arg=k==="TokenStream.extend"&&a.kind==="macro"&&path(a.path)==="quote"?this.macro(a,env,true):this.expr(a,env);
    if(k==="TryU32.expect")return value("u32",name+".expect("+expectKind(arg,"str")+")");
    if(k==="path.is_ident")return value("bool",name+" === "+expectKind(arg,"str"));
    if(k==="TokenStream.extend"){
      need(x.mutable,"immutable token stream");
      if(arg.kind==="TokenStream")return value("()",name+".extend_stream("+arg.code+")");
      need(arg.kind==="Quoted"||arg.kind==="Iterator<TokenStream>"&&!arg.sequence,"expected quoted tokens");
      return value("()",name+".extend("+arg.code+")");
    }
    if(item&&x.sequence&&arg.sequence&&c.key==="chain")
      return {kind:x.kind,code:name+".chain("+expectKind(arg,x.kind)+")",sequence:true};
    if(item&&x.kind.startsWith("Vec")&&c.key==="push"){
      need(x.mutable,"immutable syntax vector");
      return value("()",name+".push("+expectKind(arg,item)+")");
    }
    if(entry&&c.key==="get")return value("Option<"+entry+">",name+".get("+expectKind(arg,"str")+")");
    throw SyntaxError("unsupported syntax method "+k);
  }
}

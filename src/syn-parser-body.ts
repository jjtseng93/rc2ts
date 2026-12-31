import type {FnItem} from "./body-declarations";
import {readPattern} from "./body-pattern";
import type {Expr,Path,Statement} from "./body-syntax";
import type {Row} from "./item-syntax";
import {indent,stringToken} from "./record-code";
import {memberName,typeName} from "./record-fields";
import {shape} from "./record-repetitions";
import {tsName} from "./rust";
import type {SynApi} from "./syn-parser-api";
import type {SynSource} from "./syn-source";
import {need} from "./traversal-model";

type Kind="ParseStream"|"Visibility"|"Expr"|"Ident"|"Attr"|"Attrs"|"Path"|"Ident?"|"Meta"|"ExprLit"|"Lit"|"Lit?"|
  "Option<Lit>"|"Span"|"bool"|"str"|"Tokens"|"Fragments"|"TokenStream"|"Parsed"|"Product"|"Result"|"unit"|"never"|"pending"|"moved";
type Value={kind:Kind;code:string;mutable?:boolean;record?:string};
class Env extends Map<string,Value>{
  readonly declared:Set<string>;
  constructor(outer?:Env){super(outer);this.declared=new Set(outer?.declared);}
}
// A Rust type, macro and local can occupy distinct namespaces. Escape locals
// when the generated code also needs that name as a runtime value.
const runtime=new Set(("parse quote panic parse_macro_input attributeTokens mapTokens AttrPath "+
  "TokenStream ParseStream Attribute Visibility Ident Expr Option Span Lit Ok proc_macro2 Result").split(" "));
export function parserName(id:string){return runtime.has(id)?"$"+id:tsName(id);}
type Body=Statement[];
const val=(kind:Kind,code:string):Value=>({kind,code});
function checked(v:Value,kind:Kind){
  need(v.kind===kind||v.kind==="never","expected "+kind+", got "+v.kind);
  return v.code;
}
function path(p:Path){
  need(!p.qualifier&&p.args.every(a=>!a.length),"generic parser path");
  return p.segments.join("::");
}
function branches(e:Expr){
  need(e.kind==="block"&&!e.modifier&&!e.label,"expected ordinary parser block");
  return e.statements;
}
const brace=(s:string)=>"{\n"+indent(s)+"\n}";
const local=(e:Expr,env:Env)=>{
  need(e.kind==="path","expected parser local");
  const id=path(e.path),v=env.get(id);
  need(v&&v.kind!=="pending"&&v.kind!=="moved","missing binding "+id);
  return v;
};
function bind(env:Env,id:string,v:Value,mutable=false){
  const raw=memberName(id),name=parserName(raw);
  let code=name;
  while(env.declared.has(code))code+="_";
  env.declared.add(code);
  env.set(raw,{...v,code,mutable});
  return code;
}

export class ParserBody {
  private offset=0;
  private self?:string;
  private loops=0;
  constructor(readonly api:SynApi,readonly source:SynSource,readonly records:Set<string>,
    readonly call:(callee:Row,args:Value[])=>string){}
  body(fn:FnItem,params:Map<string,string>,self?:string){
    this.offset=this.source.locate(fn);
    this.self=self;
    const env=new Env();
    for(const [name,code] of params){
      env.declared.add(code);
      env.set(name,val(self?"ParseStream":"TokenStream",code));
    }
    return this.block(fn.body!,env,self?"Result":"TokenStream");
  }
  private annotation(row:Row):Kind{
    const key=row.join("");
    if(key==="Option<Lit>"){
      this.api.standard("Option");this.api.check("Lit");return key;
    }
    if(key==="bool"){
      need(this.api.scope.primitive(key),"shadowed bool");
      return key;
    }
    need(key==="Visibility"||key==="Expr"||key==="Ident"||key==="Lit","unknown syntax type "+key);
    this.api.check(key);
    this.api.use(key);
    return key;
  }
  private block(body:Body,outer:Env,result:Kind){
    const env=new Env(outer),lines:Row=[];
    let done=false;
    for(const [i,s] of body.entries()){
      need(!s.attrs.length&&s.kind!=="item"&&!done,"unsupported parser statement");
      if(s.kind==="let"){
        if(s.otherwise){
          const pattern=shape(s.pattern,"Meta::NameValue(MetaNameValue{value:Expr::Lit(@name),..})");
          need(pattern&&s.value&&!s.annotation,"unsupported metadata pattern");
          for(const x of ["Meta","MetaNameValue","Expr"])this.api.check(x);
          const attr=checked(this.expr(s.value,env),"Meta");
          const otherwise=this.block(branches(s.otherwise),env,"never");
          const code=bind(env,pattern.name,val("ExprLit",""));
          lines.push("let "+code+" = "+attr+".name_value_literal();",
            "if ("+code+" === null) "+brace(otherwise));
          continue;
        }
        const p=readPattern(s.pattern);
        need(p.kind==="binding"&&!p.byRef&&!p.pinned&&!p.sub,"unsupported parser local");
        if(!s.value){
          need(!p.mutable&&!s.annotation,"uninitialized parser local");
          const id=bind(env,p.name,val("pending",""));
          lines.push("let "+id+": ParseStream;");
          continue;
        }
        const hint=s.annotation&&this.annotation(s.annotation);
        const value=this.expr(s.value,env,hint);
        if(hint)checked(value,hint);
        if(s.value.kind==="path"&&path(s.value.path)!=="None")need(value.kind==="bool","unsupported parser move");
        need(!["unit","never","pending","Meta","Result","Product","Lit?"].includes(value.kind),"invalid syntax initializer");
        const code=bind(env,p.name,value,p.mutable);
        const annotation=hint&&hint!=="Option<Lit>"?": "+(hint==="bool"?"boolean":hint):
          value.kind==="Fragments"?": string[]":"";
        lines.push("let "+code+annotation+" = "+value.code+";");
        if(value.kind==="Parsed")lines.push("if ("+code+" instanceof TokenStream) return "+code+";");
        continue;
      }
      const e=s.value;
      if(e.kind==="loop"){
        need(e.op==="loop"&&!e.input&&!e.pattern&&!e.label&&this.self,"unsupported parser loop");
        this.loops++;
        lines.push("for (;;) "+brace(this.block(branches(e.body),env,"unit")));
        this.loops--;
      }else if(e.kind==="if"&&!e.no){
        if(e.test.kind==="bind"){
          const p=shape(e.test.pattern,"Some(@name)");
          need(p,"unsupported parser if let");
          this.api.standard("Some");
          const subject=checked(this.expr(e.test.value,env),"Lit?");
          const child=new Env(env),code=bind(child,p.name,val("Lit",""));
          lines.push(brace("let "+code+" = "+subject+";\nif ("+code+" !== null) "+brace(this.block(branches(e.yes),child,"unit"))));
        }else{
          const test=checked(this.expr(e.test,env),"bool");
          lines.push("if ("+test+") "+brace(this.block(branches(e.yes),env,"unit")));
        }
      }else if(e.kind==="jump"){
        need(e.op==="break"&&!e.label&&!e.value&&this.loops,"unsupported loop escape");
        lines.push("break;");done=true;
      }else{
        const value=this.expr(e,env);
        const tail=!s.semi&&i===body.length-1&&result!=="unit";
        if(value.kind==="never"||tail){
          lines.push("return "+checked(value,result)+";");done=true;
        }else{
          need(value.kind==="unit","unsupported unused parser expression");
          lines.push(value.code+";");
        }
      }
    }
    need(done||result==="unit","missing parser result");
    for(const v of env.values())need(v.kind!=="pending","unbound parse buffer");
    return lines.join("\n");
  }
  private retained(e:Expr,env:Env):string{
    if(e.kind==="block")return this.block(branches(e),env,"bool");
    if(e.kind!=="match")return "return "+checked(this.expr(e,env),"bool")+";";
    const scrutinee=this.expr(e.value,env);
    const arms=e.arms;
    need(arms.length>=2&&arms.every(a=>!a.attrs.length&&!a.guard)&&arms.at(-1)!.pattern.join("")==="_",
      "nonexhaustive attribute match");
    if(scrutinee.kind==="Ident?"){
      const p=shape(arms[0].pattern,"Some(@ident)");
      need(p&&arms.length===2,"unsupported identifier match");
      this.api.standard("Some");
      const child=new Env(env),code=bind(child,p.ident,val("Ident",""));
      return "let "+code+" = "+scrutinee.code+";\nif ("+code+" !== null) "+
        brace(this.retained(arms[0].body,child))+"\n"+this.retained(arms[1].body,env);
    }
    checked(scrutinee,"str");
    const seen=new Set<string>(),cases:Row=[];
    for(const arm of arms){
      need(arm.pattern.length===1,"invalid attribute name pattern");
      const key=arm.pattern[0];
      if(key==="_")cases.push("default: "+brace(this.retained(arm.body,new Env(env))));
      else{
        const literal=stringToken(key);
        need(literal!==undefined&&!seen.has(literal),"duplicate or invalid attribute name");
        seen.add(literal);
        cases.push("case "+JSON.stringify(literal)+": "+brace(this.retained(arm.body,new Env(env))));
      }
    }
    return "switch ("+scrutinee.code+") "+brace(cases.join("\n"));
  }

  private macro(e:Extract<Expr,{kind:"macro"}>,env:Env):Value{
    const key=path(e.path);
    if(key==="panic"){
      this.api.standard("panic");
      const msg=e.input.length===1?stringToken(e.input[0]):undefined;
      need(msg!==undefined,"invalid parser panic");
      let prior=0;
      const parts:Row=[];
      for(const hit of msg.matchAll(/\{([\p{ID_Start}_]\p{ID_Continue}*):\?\}/gu)){
        const name=env.get(hit[1]);
        need(name?.kind==="Lit","invalid panic binding");
        const text=msg.slice(prior,hit.index);
        need(!/[{}]/.test(text),"unsupported panic format");
        parts.push(JSON.stringify(text),name.code+".debug()");
        prior=hit.index+hit[0].length;
      }
      const tail=msg.slice(prior);
      need(!/[{}]/.test(tail),"unsupported panic format");
      if(tail||!parts.length)parts.push(JSON.stringify(tail));
      return val("never",this.api.use("panic")+"("+parts.join(" + ")+")");
    }
    this.api.check(key);
    if(key==="quote"){
      this.api.use("quote");
      const code=this.source.template(this.offset+e.end,e.input,(id,list)=>{
        const arg=env.get(id);
        need(arg,"missing interpolation "+id);
        if(list){
          if(arg.kind==="Attrs")return this.api.use("attributeTokens")+"("+arg.code+")";
          return checked(arg,"Fragments");
        }
        need(["Visibility","Ident","Lit","Tokens","Expr"].includes(arg.kind),"invalid interpolation "+arg.kind);
        return arg.code;
      });
      if(code.includes("mapTokens("))this.api.use("mapTokens");
      return val("Tokens",code);
    }
    if(key==="braced"){
      const p=shape(e.input,"@child in @parent"),child=p&&env.get(p.child),parent=p&&env.get(p.parent);
      need(p&&child?.kind==="pending"&&parent?.kind==="ParseStream","invalid braced buffer");
      env.set(p.child,val("ParseStream",child.code));
      return val("unit",child.code+" = "+parent.code+".braced()");
    }
    if(key==="parse_macro_input"){
      const p=shape(e.input,"@id as @kind");
      need(!this.self&&p&&this.records.has(p.kind),"missing parser target");
      const input=env.get(p.id);
      need(input?.kind==="TokenStream","expected procedural macro input");
      env.set(p.id,val("moved",input.code));
      need(!env.declared.has(p.kind),"shadowed parser type");
      return {kind:"Parsed",record:p.kind,code:this.api.use(key)+"("+input.code+", $stream => "+p.kind+".parse($stream))"};
    }
    throw SyntaxError("unsupported syntax macro "+key);
  }
  private parsed(e:Expr,env:Env,hint?:Kind):Value{
    need(this.self&&e.kind==="call"&&e.callee.kind==="field","unexpected syntax ?");
    const {base,key,types}=e.callee;
    const name=checked(this.expr(base,env),"ParseStream");
    if(key==="call"){
      need(!types.length&&e.args.length===1&&e.args[0].kind==="path"&&path(e.args[0].path)==="Attribute::parse_outer",
        "unsupported parser callback");
      this.api.check("Attribute");
      return val("Attrs",this.api.use("Attribute")+".parse_outer("+name+")");
    }
    need(key==="parse"&&!e.args.length&&types.length<=1,"unsupported parser invocation");
    const t=types[0];
    if(t?.[0]==="Token"){
      need(t.length===5&&t[1]==="!"&&t[2]==="["&&t[4]==="]"&&
        /^(?:struct|trait|impl|const|type|mod|enum|fn|pub|=|,|;|:|::|=>|->)$/.test(t[3]),"unverified token kind");
      this.api.token(t[3]);
      return val("unit",name+".token("+JSON.stringify(t[3])+")");
    }
    const kind=t?this.annotation(t):hint;
    need(kind==="Visibility"||kind==="Ident"||kind==="Expr","expected parser annotation");
    return val(kind,name+".parse("+kind+")");
  }
  private invoked(e:Extract<Expr,{kind:"call"}>,env:Env):Value{
    const {callee:c,args}=e;
    if(c.kind==="path"){
      const key=path(c.path);
      need(!env.has(key)&&!env.declared.has(c.path.segments.at(-1)!),"shadowed syntax call");
      if(key==="Ok"&&args.length===1){
        this.api.standard(key);
        const product=this.expr(args[0],env);
        need(product.record===this.self&&this.self,"parser output mismatch");
        return val("Result",this.api.use(key)+"("+checked(product,"Product")+")");
      }
      if((key==="Self"||key===this.self)&&this.self&&args.length===1)
        return {kind:"Product",record:this.self,code:"new "+this.self+"("+checked(this.expr(args[0],env),"Tokens")+")"};
      if(key==="Vec::new"&&!args.length){
        this.api.standard("Vec");
        return val("Fragments","[]");
      }
      if(key==="Span::call_site"&&!args.length){
        this.api.check("Span");
        return val("Span",this.api.use("Span")+".call_site()");
      }
      if((key==="Lit::Str"||key==="Lit::Int")&&args.length===1){
        const kind=key.slice(5),inner=args[0];
        this.api.check("Lit");this.api.check("Lit"+kind);
        need(inner.kind==="call"&&inner.callee.kind==="path"&&path(inner.callee.path)==="Lit"+kind+"::new"&&inner.args.length===2,
          "invalid literal constructor");
        const arg=inner.args[0],text=arg.kind==="literal"&&stringToken(arg.token);
        need(typeof text==="string"&&(kind==="Str"||/^(?:0x[\dA-Fa-f_]+|0o[0-7_]+|0b[01_]+|\d[\d_]*)$/.test(text)),"invalid literal input");
        const span=checked(this.expr(inner.args[1],env),"Span");
        return val("Lit",this.api.use("Lit")+"."+kind+"("+JSON.stringify(text)+", "+span+")");
      }
      return val("TokenStream",this.call(c.path.segments,args.map(a=>this.expr(a,env))));
    }
    need(c.kind==="field"&&!c.types.length,"unknown syntax call");
    const x=this.expr(c.base,env),method=x.kind+"."+c.key;
    if(!args.length){
      if(method==="Attr.path")return val("Path",x.code+".path()");
      if(method==="Path.get_ident")return val("Ident?",x.code+".get_ident()");
      if(method==="Ident.to_string")return val("str",x.code);
      if(method==="Lit.clone")return val("Lit",x.code+".clone()");
      if(method==="ParseStream.is_empty")return val("bool",x.code+".is_empty()");
      if(method==="Tokens.into"&&!this.self)return val("TokenStream","new "+this.api.use("TokenStream")+"("+x.code+")");
    }
    need(args.length===1,"unsupported syntax call "+method);
    const arg=args[0];
    if(method==="Option<Lit>.unwrap_or_else"){
      need(arg.kind==="closure"&&!arg.params.length&&!arg.move&&!arg.result,"expected lazy literal");
      const fallback=checked(this.expr(arg.body,env),"Lit");
      return val("Lit",x.code+".unwrap_or_else(() => "+fallback+")");
    }
    need(x.mutable,"expected mutable syntax receiver");
    if(method==="Fragments.push")return val("unit",x.code+".push("+checked(this.expr(arg,env),"Tokens")+")");
    if(method==="Option<Lit>.replace")return val("Lit?",x.code+".replace("+checked(this.expr(arg,env),"Lit")+")");
    if(method==="Attrs.retain"){
      need(arg.kind==="closure"&&!arg.move&&!arg.result&&arg.params.length===1&&arg.params[0].length===1,"expected attribute predicate");
      const nested=new Env(env);
      for(const [key,item] of nested)if(item===x)nested.delete(key);
      const name=bind(nested,arg.params[0][0],val("Attr",""));
      return val("unit",x.code+" = "+x.code+".filter("+name+" => "+brace(this.retained(arg.body,nested))+")");
    }
    throw SyntaxError("unsupported syntax method "+method);
  }

  private expr(e:Expr,env:Env,hint?:Kind):Value{
    switch(e.kind){
      case "group":return this.expr(e.inner,env,hint);
      case "path":{
        if(path(e.path)==="None"){
          this.api.standard("None");this.api.standard("Option");
          this.api.check("Lit");this.api.use("Lit");
          return val("Option<Lit>","new "+this.api.use("Option")+"<Lit>()");
        }
        return local(e,env);
      }
      case "macro":return this.macro(e,env);
      case "try":return this.parsed(e.value,env,hint);
      case "literal":{
        need(e.token==="true"||e.token==="false","unexpected parser literal");
        return val("bool",e.token);
      }
      case "field":{
        need(!e.types.length,"generic syntax field");
        const base=this.expr(e.base,env);
        if(base.kind==="Attr"&&e.key==="meta")return val("Meta",base.code);
        if(base.kind==="ExprLit"&&e.key==="lit")return val("Lit",base.code);
        if(base.kind==="Parsed"&&e.key==="0")return val("Tokens",base.code+".tokens");
        throw SyntaxError("unsupported parser field "+e.key);
      }
      case "unary":{
        if(e.op==="&"&&e.value.kind==="unary"&&e.value.op==="*")
          return val("str",checked(this.expr(e.value.value,env),"str"));
        if(e.op==="&")return val("Meta",checked(this.expr(e.value,env),"Meta"));
        if(e.op==="!")return val("bool","!("+checked(this.expr(e.value,env),"bool")+")");
        throw SyntaxError("unsupported parser unary operation");
      }
      case "binary":{
        need(e.op==="=","unsupported parser binary operator");
        const lhs=local(e.lhs,env);
        need(lhs.mutable&&(lhs.kind==="bool"||lhs.kind==="Tokens"),"invalid parser assignment");
        return val("unit",lhs.code+" = "+checked(this.expr(e.rhs,env,lhs.kind),lhs.kind));
      }
      case "call":return this.invoked(e,env);
      case "if":{
        need(e.no,"missing parser alternative");
        const cond=checked(this.expr(e.test,env),"bool");
        const arm=(branch:Expr)=>{
          const items=branches(branch);
          need(items.length===1&&items[0].kind==="expr"&&!items[0].attrs.length&&!items[0].semi,
            "expected one syntax expression");
          return this.expr(items[0].value,env);
        };
        const yes=arm(e.yes),no=arm(e.no);
        need(yes.kind==="Tokens"||yes.kind==="bool","unsupported conditional result");
        return val(yes.kind,cond+" ? "+yes.code+" : "+checked(no,yes.kind));
      }
    }
    throw SyntaxError("unexpected syntax expression "+e.kind);
  }
}

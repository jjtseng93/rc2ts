import {bodyDeclaration,bodyDeclarations,type FnItem} from "./body-declarations";
import {BodyReader,type Expr,type Statement} from "./body-syntax";
import {TestFunctions} from "./body-tests";
import {sameBinding} from "./input-shapes";
import {parts,type Row} from "./item-syntax";
import {decl} from "./receiver-types";
import {indent,stringToken} from "./record-code";
import {typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {shape} from "./record-repetitions";
import {groupEnd,identifierToken,rustTokens} from "./rust";
import {SynApi} from "./syn-parser-api";
import {SynSource} from "./syn-source";
import {need} from "./traversal-model";
import type {ResolveUse} from "./use";

// An immutable include_str! can be parsed once, at translation time. Locate
// the complete top-level macro token trees after checking every file item.
// Only Item::Macro predicates can use this projection of syn::File.
function checkedFile(source:string){
  const starts:number[]=[],t=rustTokens(source,false,starts),offsets:number[][]=[];
  const declarations=bodyDeclarations(t);
  let i=0;
  for(const d of declarations){
    while(t[i]===";")i++;
    need(d.row.every((v,k)=>t[i+k]===v),"inconsistent Rust file item");
    if(d.kind==="macro"){
      const bang=t.indexOf("!",i+d.start);
      const open=bang+(identifierToken(t[bang+1])?2:1);
      const end=groupEnd(t,open);
      need(bang>i+d.start&&end<=i+d.row.length&&d.row.slice(end-i).every(w=>w===";"),
        "invalid macro item boundary");
      offsets.push([starts[i+d.start],starts[bang],starts[open],starts[end-1]]);
    }
    i+=d.row.length;
  }
  need(t.slice(i).every(w=>w===";"),"unparsed Rust source");
  return offsets;
}
type Value={kind:string;code:string;offsets?:number[][]};
const val=(kind:string,code:string):Value=>({kind,code});
function arg(v:Value,kind:string){
  need(v.kind===kind,"expected "+kind+", got "+v.kind);
  return v.code;
}
type Env=Map<string,Value>;
function path(e:Expr){
  need(e.kind==="path"&&!e.path.qualifier&&e.path.args.every(a=>!a.length),"expected path");
  return e.path.segments.join("::");
}
function single(e:Expr):Expr{
  if(e.kind!=="block")return e;
  const s=e.statements;
  need(!e.label&&!e.modifier&&s.length===1&&s[0].kind==="expr"&&!s[0].attrs.length&&!s[0].semi,"expected predicate result");
  return s[0].value;
}
function signature(fn:FnItem){
  need(fn.body&&!fn.modifiers.length&&!fn.params.length&&!fn.predicates.length&&!fn.receiver&&!fn.variadic&&!fn.result,
    "unexpected test helper signature");
  const env:Env=new Map(),args=fn.args.map(a=>{
    const p=a.pattern,t=a.type.row.join("");
    need(!a.attrs.length&&p.kind==="binding"&&!p.mutable&&!p.sub&&!p.pinned&&!p.byRef&&!env.has(p.name),"test parameter");
    need(t==="TokenStream"||t==="&[&str]","unexpected syntax test input "+t);
    const id=typeName(p.name);
    env.set(id,val(t,id));
    return id+": "+(t==="TokenStream"?t:"readonly string[]");
  });
  return {args,env};
}
class TestBody {
  private at=0;
  readonly api:SynApi;
  readonly parent=new Set<string>();
  readonly files:Row=[];
  constructor(readonly ctx:RecordIndex,readonly source:SynSource,readonly functions:Map<string,FnItem>){
    this.api=new SynApi(ctx.scope,[]);
  }
  private provider(name:string,input:Value){
    const s=this.ctx.scope,b=s.find([name]),owner=s.parent?.();
    need(b?.kind==="fn"&&b.owner===owner&&b.name===name&&sameBinding(s.find(["super",name]),b),"unverified parent helper");
    const f=bodyDeclaration(decl(b));
    need(f.kind==="fn"&&owner&&s.accessible(owner,f.vis)&&!f.attrs.length&&!f.modifiers.length&&!f.params.length&&
      !f.predicates.length&&!f.receiver&&!f.variadic&&f.result?.row.join("")==="(TokenStream,Vec<syn::Error>)"&&
      f.args.length===1&&!f.args[0].attrs.length&&f.args[0].type.row.join("")==="TokenStream"&&
      f.args[0].pattern.kind==="binding","unsupported syntax result");
    const api=new SynApi(owner,[]);
    api.check("TokenStream");api.check("syn::Error");api.standard("Vec");
    const header="export function "+name+"("+typeName(f.args[0].pattern.name)+": TokenStream): { output: TokenStream, errors: syn.Error[] } {";
    need(this.ctx.testExport(owner,name,header,"quote"),"missing parent implementation "+name);
    this.parent.add(name);
    return val("result",name+"("+arg(input,"TokenStream")+")");
  }
  emit(f:FnItem){
    this.at=this.source.locate(f);
    const {args,env}=signature(f);
    if(f.args.some(a=>a.type.row.join("")==="TokenStream"))this.api.use("TokenStream");
    return [...f.notes,(f.attrs.length?"export ":"")+"function "+typeName(f.name)+"("+args.join(", ")+") {",
      indent(this.block(f.body!,env)),"}"].join("\n");
  }
  private define(env:Env,name:string,v:Value){
    const code=typeName(name);
    need(!env.has(code)&&!this.functions.has(code)&&!this.files.some(x=>x.startsWith("import "+code+" ")),"shadowed syntax test binding");
    env.set(name,{...v,code});
    return code;
  }
  private block(stmts:Statement[],env:Env){
    const lines:Row=[];
    for(const s of stmts){
      need(!s.attrs.length,"unsupported syntax test attribute");
      if(s.kind==="item"){
        const [d]=bodyDeclarations(s.row);
        need(d?.kind==="static"&&!d.vis&&!d.mutable&&!d.attrs.length&&d.type.row.join("")==="&str"&&
          d.init?.kind==="macro"&&d.init.path.segments.join("::")==="include_str"&&d.init.input.length===1,
          "expected immutable include_str!");
        this.api.standard("include_str");
        const path=stringToken(d.init.input[0]),dep=path&&this.ctx.includedModule?.(path);
        need(dep&&path,"unavailable syntax input");
        const file={kind:"fileData",code:d.name,offsets:checkedFile(dep.source)};
        this.define(env,d.name,file);
        this.files.push("import "+d.name+" from "+JSON.stringify(this.ctx.includeText(path))+";");
      }else if(s.kind==="let"){
        need(s.value&&!s.otherwise,"uninitialized syntax test binding");
        const v=this.expr(s.value,env);
        if(v.kind==="result"){
          const p=shape(s.pattern,"(@tokens,@errors)");
          need(p&&!s.annotation,"expected token and diagnostic outputs");
          this.define(env,p.tokens,val("TokenStream",p.tokens));this.define(env,p.errors,val("errors",p.errors));
          const tokens=p.tokens==="output"?"output":"output: "+p.tokens;
          const errors=p.errors==="errors"?"errors":"errors: "+p.errors;
          lines.push("let { "+tokens+", "+errors+" } = "+v.code+";");
          continue;
        }
        need(s.pattern.length===1&&v.kind!=="unit","unsupported syntax test pattern");
        const id=this.define(env,s.pattern[0],v);
        const annotation=s.annotation?.join("");
        if(annotation)need(annotation==="syn::Path"&&v.kind==="Path"||annotation==="&syn::ItemMacro"&&v.kind==="ItemMacro",
          "unsupported syntax test annotation");
        lines.push("let "+id+(annotation?": syn."+v.kind:"")+" = "+v.code+";");
      }else if(s.value.kind==="loop"){
        const e=s.value,p=e.pattern&&shape(e.pattern,"(@a,&@b)");
        need(p&&e.op==="for"&&!e.label&&e.input&&e.body.kind==="block"&&!e.body.modifier&&!e.body.label,
          "unexpected syntax test loop");
        const pairs=arg(this.expr(e.input,env),"zip"),inner=new Map(env);
        this.define(inner,p.a,val("error",p.a));this.define(inner,p.b,val("str",p.b));
        lines.push("for (const ["+p.a+", "+p.b+"] of "+pairs+") {",indent(this.block(e.body.statements,inner)),"}");
      }else lines.push(arg(this.expr(s.value,env),"unit")+";");
    }
    return lines.join("\n");
  }

  private expr(e:Expr,env:Env):Value{
    if(e.kind==="path"){
      const name=path(e);
      if(name==="None"){this.api.standard("None");return val("Option","null");}
      const v=env.get(name);
      need(v,"unknown syntax test name "+name);
      return v;
    }
    if(e.kind==="literal"){
      const text=stringToken(e.token);need(text!==undefined,"expected string");
      return val("str",JSON.stringify(text));
    }
    if(e.kind==="unary"&&e.op==="&"&&e.value.kind==="array"&&!e.value.count)
      return val("&[&str]","["+e.value.items.map(x=>arg(this.expr(x,env),"str")).join(", ")+"]");
    if(e.kind==="binary"&&e.op==="==")
      return val("bool",arg(this.expr(e.lhs,env),"Path")+" === "+arg(this.expr(e.rhs,env),"Path"));
    if(e.kind==="if"&&e.no){
      const no=arg(this.expr(single(e.no),env),"Option");
      if(e.test.kind==="bind"){
        const p=shape(e.test.pattern,"syn::Item::Macro(@m)");
        need(p&&no==="null","expected Item::Macro and a None alternative");
        this.api.check("syn::Item");this.api.check("syn::ItemMacro");
        const v=this.expr(e.test.value,env),inner=new Map(env),id=this.define(inner,p.m,val("ItemMacro",p.m));
        const yes=arg(this.expr(single(e.yes),inner),"Option");
        return val("branch","{ let "+id+" = "+arg(v,"item")+"; return "+id+" !== null ? "+yes+" : "+no+"; }");
      }
      const condition=arg(this.expr(e.test,env),"bool");
      return val("Option","("+condition+" ? "+arg(this.expr(single(e.yes),env),"Option")+" : "+no+")");
    }
    if(e.kind==="field"&&!e.types.length){
      const v=this.expr(e.base,env),k=v.kind+"."+e.key;
      if(k==="File.items")return val("items",v.code+".items");
      if(k==="ItemMacro.mac")return val("Macro",v.code+".mac");
      if(k==="Macro.path")return val("Path",v.code+".path");
      if(k==="Macro.tokens")return val("TokenStream",v.code+".tokens");
    }
    if(e.kind==="macro"&&e.path.args.every(a=>!a.length)){
      const key=e.path.segments.join("::");
      if(key==="quote"){
        this.api.check(key);this.api.use("TokenStream");
        return val("TokenStream",this.source.template(this.at+e.end,e.input,(id,list)=>{
          const v=env.get(id);need(!list&&v,"unverified test interpolation");
          return arg(v,"TokenStream");
        },true));
      }
      if(key==="syn::parse_quote"){
        this.api.check(key);this.api.check("syn::Path");
        need(e.input.length===1&&identifierToken(e.input[0]),"expected literal syntax path");
        return val("Path",this.api.use("syn")+".parse_quote("+JSON.stringify(e.input[0])+")");
      }
      this.api.standard(key);
      const args=parts(e.input).map(p=>{
        const rows=new BodyReader(p).read();
        need(rows.length===1&&rows[0].kind==="expr"&&!rows[0].semi&&!rows[0].attrs.length,"expected syntax expression");
        return this.expr(rows[0].value,env);
      });
      if(key==="format"&&args.length===2&&args[0].code==='"{}"')
        return val("str",arg(args[1],"error")+".toString()");
      if(key==="assert_eq"&&(args.length===2||args.length===3)){
        const t=args[0].kind;
        need((t==="usize"||t==="str")&&args[1].kind===t&&(!args[2]||args[2].kind==="str"),"mismatched assertions");
        return val("unit",this.api.use("assert_eq")+"("+args.map(v=>v.code).join(", ")+")");
      }
    }
    if(e.kind==="call"){
      const c=e.callee,args=e.args;
      if(c.kind==="path"&&!c.path.qualifier){
        const key=c.path.segments.join("::");
        if(key==="syn::parse2"){
          this.api.check(key);this.api.check("syn::File");
          need(args.length===1&&!c.path.args[0].length&&c.path.args[1].length===1&&
            c.path.args[1][0].join("")==="syn::File","expected file parser");
          return val("fileResult",this.api.use("syn")+".parse_module("+arg(this.expr(args[0],env),"TokenStream")+")");
        }
        path(c);
        if(key==="syn::parse_file"&&args.length===1){
          this.api.check(key);
          const v=this.expr(args[0],env);need(v.offsets,"expected a checked static input");
          return val("fileResult",this.api.use("syn")+".parse_file("+arg(v,"fileData")+", "+JSON.stringify(v.offsets)+")");
        }
        if(key==="Some"&&args.length===1){
          this.api.standard(key);return val("Option",arg(this.expr(args[0],env),"ItemMacro"));
        }
        const helper=this.functions.get(key);
        if(helper){
          const params=[...signature(helper).env.values()];
          need(params.length===args.length,"incorrect syntax test arity");
          return val("unit",key+"("+args.map((v,i)=>arg(this.expr(v,env),params[i].kind)).join(", ")+")");
        }
        need(args.length===1,"unexpected syntax helper");
        return this.provider(key,this.expr(args[0],env));
      }
      if(c.kind==="field"&&!c.types.length){
        const x=this.expr(c.base,env),method=x.kind+"."+c.key;
        if(!args.length){
          if(method==="fileResult.unwrap")return val("File",x.code+".unwrap()");
          if(method==="items.iter")return val("iter",x.code+".iter()");
          if(method==="errors.iter")return val("errorsIter",x.code);
          if(method==="TokenStream.clone")return val(x.kind,x.code+".clone()");
          if(method==="errors.len"||method==="&[&str].len")return val("usize",x.code+".length");
        }
        need(args.length===1,"invalid syntax operation "+method);
        const a=args[0];
        if(method==="iter.find_map"){
          need(a.kind==="closure"&&!a.move&&!a.result&&a.params.length===1&&a.params[0].length===1,"expected item predicate");
          const inner=new Map(env),id=this.define(inner,a.params[0][0],val("item",""));
          const branch=arg(this.expr(single(a.body),inner),"branch");
          return val("itemResult",x.code+".find_map("+id+" => "+branch+")");
        }
        if(method==="itemResult.expect")return val("ItemMacro",x.code+".expect("+arg(this.expr(a,env),"str")+")");
        if(method==="errorsIter.zip")return val("zip",this.api.use("zip")+"("+x.code+", "+arg(this.expr(a,env),"&[&str]")+")");
      }
    }
    throw SyntaxError("unsupported syntax test expression "+e.kind);
  }
}

export function syntaxModelTests(source:string,tokens:Row,resolver:ResolveUse){
  if(!resolver.cfg?.has("test")||!resolver.recordIndex||!tokens.includes("test")||!tokens.includes("parse2")||
    !tokens.includes("syn")||!tokens.includes("quote"))return;
  const ds=bodyDeclarations(tokens),ctx=resolver.recordIndex(),functions=new Map<string,FnItem>(),tests=new TestFunctions();
  const header:Row=[];
  let parent=false;
  for(const d of ds){
    if(d.kind==="use"){
      need(!parent&&!d.vis&&!d.attrs.length&&d.uses.length===1&&d.uses[0].glob&&d.uses[0].path.join("::")==="super",
        "unsupported syntax test import");
      parent=true;header.push(...d.notes);
      continue;
    }
    need(d.kind==="fn"&&!d.vis&&!functions.has(d.name),"invalid syntax test declaration");
    tests.collect(d,{ctx});
    need(d.attrs.every(a=>tests.attribute(d,a)),"unknown syntax test attribute");
    functions.set(d.name,d);
  }
  const owner=ctx.scope.parent?.();
  need(parent&&owner,"expected a syntax test parent");
  const model=new TestBody(ctx,new SynSource(source),functions);
  const bodies=[...functions.values()].map(fn=>model.emit(fn));
  const calls=tests.main({helper:name=>model.api.use(name)});
  need(model.parent.size&&calls.length,"empty syntax test suite");
  const text=[...header,...model.files,
    "import { "+[...model.parent].join(", ")+" } from "+JSON.stringify(ctx.relative(owner))+";",
    'import { '+[...model.api.imports].join(", ")+' } from "@rc2ts/syn-model";',"",bodies.join("\n\n"),"",
    "if (import.meta.main) {",indent(calls.join("\n")),"}",""].join("\n");
  return text;
}

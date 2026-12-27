// Tests with string-valued records and borrowed pair slices. Bind the
// imported implementation (including private fields visible from a child)
// before admitting any constructor, callback, or iterator operation.
import {implementationItems} from "./associated-impl-syntax";
import {sameBinding} from "./input-shapes";
import {genericBindings,outside,parts,type Row} from "./item-syntax";
import {Body} from "./linked-body";
import {check} from "./linked-expr";
import {bindings,parseModel,read,show,type Context} from "./linked-model";
import {linkedSpecifier} from "./linked-schema";
import {value,type Scope,type Value} from "./ordered-expr";
import {fresh,root,ty,type Ty} from "./ordered-types";
import {method,type Method} from "./receiver-types";
import {indent} from "./record-code";
import {typeName} from "./record-fields";
import {testProviderTokens,type RecordIndex} from "./record-index";
import {shape} from "./record-repetitions";
import {groupEnd} from "./rust";
import {need} from "./traversal-model";
import type {ResolveUse} from "./use";

type Suite=Context&{alias:string;concrete:Ty;functions:Map<string,Method>;notes:(n:number)=>Row};
function fixture(r:Row,s:Suite,vars:Map<string,Ty>){
  if(r.join("")===s.alias)return s.concrete;
  if(r[0]==="&"&&r[1]==="["&&groupEnd(r,1)===r.length)return ty("array",read(r.slice(2,-1),s,vars));
  return read(r,s,vars);
}
class TestBody extends Body {
  constructor(readonly suite:Suite,fn:Method,at:number){
    super(suite,suite.notes,fn,at,undefined,new Map(fn.generics.map(a=>[a[0],ty(a[0])])));
  }
  override type(r:Row){return fixture(r,this.c as Suite,this.vars);}
  override output(){return this.fn.result[0]===this.suite.alias?this.suite.alias:super.output();}
  override associated(k:string,name:string,rows:Row[],env:Scope,want?:Ty){
    const x=super.associated(k,name,rows,env,want);
    need(k===this.suite.concrete.name,"unknown test constructor");
    return {...x,code:x.code.replace("(",this.later(()=>"<"+root(x.t).args.map(show).join(", ")+">("))};
  }
  override invoke(k:string,rows:Row[],env:Scope,expected?:Ty){
    const f=this.suite.functions.get(k);
    if(!f)return super.invoke(k,rows,env,expected);
    const vars=new Map(f.generics.map(a=>[a[0],fresh()])),args=this.args(rows,f.params.map(p=>fixture(p.type,this.suite,vars)),env);
    return value(k+"("+args+")",fixture(f.result,this.suite,vars));
  }
  override call(base:Value,key:string,rows:Row[],env:Scope,associated=false){
    if(rows[0]?.[0]!=="|")return super.call(base,key,rows,env,associated);
    const t=root(base.t),m=this.c.types.get(t.name),fn=m?.methods.get(key)?.fn;
    need(m&&fn?.receiver==="shared"&&fn.params.length===1&&!fn.result.includes("impl")&&rows.length===1,"unsupported callback");
    const vars=bindings(m,t),cb=read(fn.params[0].type,this.c,vars),r=rows[0],end=outside(r,"|",1);
    need(cb.name==="FnMut"&&r[end+1]==="{"&&groupEnd(r,end+1)===r.length,"expected predicate");
    const locals=new Map(env),params=parts(r.slice(1,end));
    need(params.length===cb.args.length-1,"callback arity mismatch");
    const names=params.map((p,i)=>this.pattern(p,cb.args[i],locals));
    const body=this.block(r.slice(end+2,-1),locals,0,cb.args.at(-1));
    return value(base.code+"."+key+"(("+names.join(", ")+") => {\n"+indent(body)+"\n})",read(fn.result,this.c,vars));
  }
  override parse(r:Row,env:Scope,expected?:Ty):Value{
    if(r[0]!=="[")return super.parse(r,env,expected);
    need(groupEnd(r,0)===r.length,"unexpected list tail");
    const elem=fresh(),t=ty("array",elem);
    if(expected)check(t,expected);
    const args=parts(r.slice(1,-1)).map(a=>this.expr(a,env,elem).code);
    return value("["+args.join(", ")+"]",t);
  }
  override localName(k:string,env:Scope){
    const previous=env.get(k);
    return previous?"$"+previous.code:typeName(k);
  }
  override statement(r:Row,env:Scope,pos:number){
    const inc=shape(r,"@v += 1");
    if(!inc)return super.statement(r,env,pos);
    const x=env.get(inc.v);
    need(x?.mut&&root(x.t).name==="usize","unknown counter");
    return x.code+" += 1;";
  }
  override extraStatement(r:Row,env:Scope,pos:number){
    if(r[0]!=="match")return;
    const open=outside(r,"{"),end=groupEnd(r,open),arrow=outside(r,"=>",open+1);
    need(r[arrow+1]==="{"&&groupEnd(r,arrow+1)===end-1,"expected one irrefutable arm");
    const x=this.expr(r.slice(1,open),env),locals=new Map(env),pattern=this.pattern(r.slice(open+1,arrow),x.t,locals);
    const code=this.block(r.slice(arrow+2,end-2),locals,pos+arrow+2);
    return {code:"{\n"+indent("const "+pattern+" = "+x.code+";\n"+code)+"\n}",length:end};
  }
}

export function linkedSuite(tokens:Row,ctx:RecordIndex){
  const p=implementationItems(tokens,["type","fn"],false),first=p?.items[0];
  need(p&&first?.kind==="type"&&!first.d.vis&&!first.d.attrs.length,"expected test alias");
  const a=shape(first.d.row,"type @alias=@graph<&'static str,&'static str>;");
  need(a,"expected string record");
  const {scope}=ctx,record=scope.find([a.graph]),owner=record?.owner;
  need(owner?.local&&owner.child(scope.id.split("::").at(-1)!)===scope&&ctx.load(owner),"unavailable parent module");
  const model=parseModel(testProviderTokens(owner),owner),{notes}=p;
  const s:Suite={...model,scope,notes,alias:typeName(a.alias),concrete:ty(a.graph,ty("string"),ty("string")),functions:new Map()};
  const imports:Row=[];
  need(scope.primitive("str")&&scope.find(["Debug"])?.external==="core::fmt::Debug","unexpected test type");
  for(const key of ["assert","assert_eq","test","PartialEq"])need(scope.prelude(key),"shadowed "+key);
  for(const u of p.groups.flat()){
    const name=u.local;
    need(!u.glob&&u.path.at(-1)===name,"unexpected import");
    if(name==="debug"||name==="Debug"){
      const resolved=scope.find([name]);
      need(resolved&&sameBinding(scope.find(u.path),resolved),"invalid diagnostic import");continue;
    }
    const b=scope.find([name]);
    need(b?.owner===owner&&sameBinding(scope.find(u.path),b)&&s.types.get(name)?.pub&&ctx.testExport(owner,name,"export class "+name),"invalid class import");
    imports.push(name);
  }
  need(imports.includes(a.graph),"missing record class");
  const body:Row=[...notes(first.at+1),"type "+a.alias+" = "+show(s.concrete)+";",""],tests:Row=[];
  const work=p.items.slice(1).map(({d,kind,at})=>{
    const fn=method(d,false,true),test=d.attrs.length===1&&d.attrs[0].join("")==="test";
    need(kind==="fn"&&fn?.body&&!fn.receiver&&!d.vis&&!fn.predicates.length&&!s.functions.has(fn.name),"unsupported test declaration");
    need(!d.attrs.length||test&&!fn.result.length&&!fn.params.length&&!fn.generics.length,"unexpected test attribute");
    genericBindings(fn.generics);
    const args=fn.generics.map(r=>{
      need(shape(r,"@p:PartialEq+Debug"),"unsupported test bound");
      return typeName(r[0])+" extends PartialEq & Debug";
    });
    s.functions.set(fn.name,fn);
    if(test)tests.push(fn.name+"();");
    return {fn,at,test,params:args.length?"<"+args.join(", ")+">":""};
  });
  need(tests.length,"missing test");
  for(const {fn,at,test,params} of work)body.push(new TestBody(s,fn,at).render("",params,test),"");
  return ["import { Debug, PartialEq, debug, assert, assert_eq, at } from "+JSON.stringify(linkedSpecifier)+";",
    "import { "+imports.join(", ")+" } from "+JSON.stringify(ctx.relative(owner))+";","",...body,...notes(Infinity),
    "if (import.meta.main) {",indent(tests.join("\n")),"}",""].join("\n");
}
export function linkedTests(tokens:Row,resolver:ResolveUse){
  if(!resolver.recordIndex||!tokens.includes("debug")||!tokens.includes("PartialEq")||!tokens.includes("type"))return;
  try{return linkedSuite(tokens,resolver.recordIndex());}catch(e){if(!(e instanceof SyntaxError))throw e;}
}

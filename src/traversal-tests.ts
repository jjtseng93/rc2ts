// Translate test calls through their verified defining modules. The graph,
// algorithms and parent adapters are loaded as real runtime dependencies.
import {implementationItems} from "./associated-impl-syntax";
import {hasStaticMethod} from "./associated-functions";
import {collections} from "./collection-types";
import {sameBinding} from "./input-shapes";
import {functionHeader,outside,parts,type Row} from "./item-syntax";
import {typedIntegerText} from "./package-constants";
import {members,method} from "./receiver-types";
import {indent,stringToken} from "./record-code";
import {typeName} from "./record-fields";
import {attributes,testProviderTokens,type RecordBinding,type RecordIndex,type RecordScope} from "./record-index";
import {shape} from "./record-repetitions";
import {groupEnd} from "./rust";
import {traversalContract} from "./traversal-contract";
import {forwardTraversal} from "./traversal-forward";
import {model,need,type Context} from "./traversal-model";
import {readDirective,type Directives,type ResolveUse} from "./use";

export function graphFactories(ctx:RecordIndex,graph:RecordBinding){
  const {scope}=ctx,methods=new Map<string,number>();
  const ts=ctx.load(graph.owner);
  need(ts&&ctx.testExport(graph.owner,graph.name,"export class "+graph.name+" implements "),"missing graph class");
  for(const {row,start} of graph.owner.source().implementations){
    const open=row.indexOf("{",start);
    if(!shape(row.slice(start,open),"impl @type",{type:graph.name}))continue;
    for(const d of members(row,open)){
      const f=method(d);
      if(!f?.body||f.receiver||!scope.accessible(graph.owner,d.vis)||f.result.join("")!=="Self"||f.params.length!==2||
        !shape(f.params[0].type,"usize")||!shape(f.params[1].type,"&[(usize,usize)]")||
        !hasStaticMethod(ts,graph.name,f.name,2))continue;
      methods.set(f.name,2);
    }
  }
  need(methods.size,"unverified graph factory");
  return methods;
}

function adapters(ctx:RecordIndex,dir:Directives){
  const {scope}=ctx;
  const named=dir.uses.find(u=>!u.glob),glob=dir.uses.find(u=>u.glob);
  if(!named||!glob||dir.uses.length!==2||named.vis||glob.vis||named.selfImport||named.extern)return;
  const graph=scope.find(named.path);
  if(!graph||graph.kind!=="struct"||!graph.owner.local||!sameBinding(scope.find([named.local]),graph))return;
  const local=typeName(named.local);
  const decl=graph.owner.source().items.get(graph.name);
  if(!decl||!scope.accessible(graph.owner,decl.vis))return;
  const imports=new Set<string>(),tests:Row=[];
  let provider:RecordScope|undefined,context:Context|undefined;
  const pending=new Set<string>();
  let parent:RecordScope|undefined,ns="";
  function module(name:string){
    const b=scope.find([...glob!.path,name]);
    need(b?.owner.local&&sameBinding(scope.find([name]),b)&&(!provider||provider===b.owner),"inconsistent traversal import");
    if(!provider){
      provider=b.owner;
      const tokens=testProviderTokens(provider),plan=implementationItems(tokens,["fn","struct","impl","trait","enum"]);
      need(plan,"unknown traversal provider");
      context=model(traversalContract({...ctx,scope:provider},plan.groups.flat()),plan.items);
      const actual=ctx.load(provider);
      need(actual?.includes("export type { "+[...context.contract.traits].join(", ")+" };"),"missing projected graph types");
    }
    imports.add(name);
    return context!;
  }
  const methods=graphFactories(ctx,graph);
  function localImport(row:Row){
    const d:Directives={uses:[],modules:[]};
    need(readDirective(row,0,d)===row.length&&d.uses.length===1,"invalid local import");
    const u=d.uses[0],b=scope.find(u.path);
    need(!u.vis&&!u.glob&&!u.extern&&b?.kind==="fn"&&u.local===b.name&&(!parent||parent===b.owner),"unknown traversal adapter");
    const decl=b.owner.source().items.get(b.name);
    need(decl&&method(decl)?.result.join("")==="bool","expected boolean adapter");
    parent=b.owner;
    pending.add(u.local);
    const alias=typeName(b.owner.id.split("::").at(-1)!);
    need(!ns||ns===alias,"ambiguous traversal adapter");
    ns=alias;
    return {alias,name:typeName(u.local)};
  }
  return {module,local,localImport,methods,tests,
    finish(){
      const source=named.local===graph.name?graph.name:graph.name+" as "+named.local;
      need(parent&&provider&&context&&imports.size&&ns,"incomplete traversal test imports");
      const adapter=forwardTraversal(ctx,context,parent);
      for(const name of pending)need(adapter.names.has(name),"unsupported parent function");
      adapter.publish();
      return [
        "import { "+source+" } from "+JSON.stringify(ctx.relative(graph.owner))+";",
        "import { "+[...imports].join(", ")+" } from "+JSON.stringify(ctx.relative(provider))+";",
        "import * as "+ns+" from "+JSON.stringify(adapter.path)+";",
      ];
    }
  };
}
type Provider=NonNullable<ReturnType<typeof adapters>>;
type Value={code:string;type:string;mutable?:boolean};
const value=(code:string,type:string):Value=>({code,type});

function routine(row:Row,p:Provider,helpers:Set<string>){
  const env=new Map<string,Value>(),out:Row=[];
  const scalar=(t:string)=>{
    const text=typedIntegerText(t,"usize");
    need(text!==undefined,"invalid index literal");return text;
  };
  function arg(r:Row){
    need(r.length===2&&r[0]==="&"&&env.get(r[1])?.type==="record","unverified graph borrow");
    return typeName(r[1]);
  }
  function expr(r:Row):Value{
    const key=r[0];
    if(r.length===1&&env.has(key))return value(key,env.get(key)!.type);
    if(r.length===1)return value(scalar(key),"usize");
    if(r[1]==="!"&&key==="vec"&&r[2]==="["&&groupEnd(r,2)===r.length){
      const values=parts(r.slice(3,-1),true).map(a=>{
        need(a.length===1,"expected index literal");return scalar(a[0]);
      });
      return value("["+values.join(", ")+"]","vec");
    }
    if(r[1]==="!"&&key==="format"&&r[2]==="("&&groupEnd(r,2)===r.length){
      helpers.add("format");
      const args=parts(r.slice(3,-1),true),text=args[0]?.length===1?stringToken(args[0][0]):undefined;
      need(text!==undefined,"nonliteral format");
      if(args.length===1&&!/[{}]/.test(text.replaceAll("{{","").replaceAll("}}","")))return value("format("+JSON.stringify(text)+")","str");
      need(args.length===2&&text==="{:?}"&&args[1].length===1&&env.get(args[1][0])?.type.startsWith("iterator:"),"unknown Debug value");
      return value('format("{:?}", '+args[1][0]+")","str");
    }
    if(r[1]==="("&&groupEnd(r,1)===r.length){
      const args=parts(r.slice(2,-1),true);
      if(env.get(key)?.type==="adapter"){
        need(args.length===1,"incorrect adapter arity");
        return value(key+"("+arg(args[0])+")","bool");
      }
      const f=p.module(key).functions.get(key);
      need(f?.decl.vis==="pub"&&f.params.length===2&&f.result[0]==="Vec"&&args.length===2&&args[1].length===1,"unknown traversal function");
      return value(typeName(key)+"("+arg(args[0])+", "+scalar(args[1][0])+")","vec");
    }
    if(key===p.local&&r[1]==="::"&&p.methods.has(r[2])&&r[3]==="("&&groupEnd(r,3)===r.length){
      const args=parts(r.slice(4,-1),true),pairs=args[1];
      need(args.length===2&&args[0].length===1&&pairs[0]==="&"&&pairs[1]==="["&&groupEnd(pairs,1)===pairs.length,"invalid graph literal");
      const items=parts(pairs.slice(2,-1),true).map(pair=>{
        need(pair[0]==="("&&groupEnd(pair,0)===pair.length,"expected borrowed tuple slice");
        const fields=parts(pair.slice(1,-1));
        need(fields.length===2&&fields.every(a=>a.length===1),"invalid edge");
        return "["+fields.map(f=>scalar(f[0])).join(", ")+"]";
      });
      return value(key+"."+r[2]+"("+scalar(args[0][0])+", ["+items.join(", ")+"])","record");
    }
    if(r[1]==="::"&&r[3]==="("){
      const m=p.module(key).types.get(key);
      need(m?.kind==="struct"&&m.impl.some(i=>i.trait==="Iterator"),"missing iterator class");
      const methods=m.impl.flatMap(i=>i.methods);
      const ctor=methods.find(f=>f.name===r[2]&&!f.receiver);
      need(ctor?.decl.vis==="pub"&&ctor.params.length===1,"invalid iterator factory");
      let end=groupEnd(r,3),s=key+"."+r[2]+"("+arg(r.slice(4,end-1))+")";
      while(end<r.length){
        need(r[end]==="."&&r[end+2]==="(","unknown iterator operation");
        const name=r[end+1],start=end+2;
        end=groupEnd(r,start);
        const args=r.slice(start+1,end-1);
        if(name==="collect"&&!args.length&&end===r.length&&!m.methods.has(name))return value(s+".collect()","vec");
        const f=methods.find(f=>f.name===name&&f.receiver==="value");
        need(f?.decl.vis==="pub"&&f.result.join("")==="Self"&&f.params.length===1&&args.length===1,"unverified iterator chain");
        s+="."+name+"("+scalar(args[0])+")";
      }
      return value(s,"iterator:"+key);
    }
    throw SyntaxError("invalid traversal test expression");
  }
  for(let i=0;i<row.length;){
    if(row[i].startsWith("//")){out.push(row[i++]);continue;}
    const end=outside(row,";",i),stmt=row.slice(i,end),key=stmt[0];
    need(end<row.length,"expected complete test statement");
    if(key==="use"){
      const {name,alias}=p.localImport(row.slice(i,end+1));
      need(!env.has(name)&&!env.has(alias),"ambiguous local traversal import");
      env.set(name,value(name,"adapter"));out.push("const { "+name+" } = "+alias+";");
    }else if(key==="let"){
      const mut=stmt[1]==="mut",at=mut?2:1,id=typeName(stmt[at]),eq=outside(stmt,"=",at),item=expr(stmt.slice(eq+1));
      need(!env.has(id)&&id!==p.local,"duplicate test variable");
      let annot="";
      if(eq!==at+1){
        need(shape(stmt.slice(at+1,eq),":Vec<usize>")&&item.type==="vec"&&item.code.endsWith(".collect()"),"unsupported result annotation");
        helpers.add("Vec");helpers.add("usize");annot=": Vec<usize>";
      }
      env.set(id,{...item,mutable:mut});
      out.push("let "+id+annot+" = "+item.code+";");
    }else if(stmt[1]==="!"&&stmt[2]==="("&&groupEnd(stmt,2)===stmt.length){
      const args=parts(stmt.slice(3,-1),true);
      if(key==="assert"&&args.length===1){
        const neg=args[0][0]==="!",test=expr(args[0].slice(Number(neg)));
        need(test.type==="bool","non-boolean assertion");
        helpers.add(key);out.push("assert("+(neg?"!":"")+test.code+");");
      }else{
        need(key==="assert_eq"&&args.length===2,"unsupported traversal assertion");
        const a=expr(args[0]),b=expr(args[1]);
        need(a.type===b.type&&["str","vec"].includes(a.type),"invalid equality assertion");
        helpers.add("check as assert_eq");out.push("assert_eq("+a.code+", "+b.code+");");
      }
    }else{
      const call=shape(stmt,"@id.@method()"),v=call&&env.get(call.id);
      need(call&&v?.mutable&&v.type.startsWith("iterator:"),"unverified mutable iterator call");
      const name=v.type.slice(9);
      const f=p.module(name).types.get(name)?.impl.flatMap(i=>i.methods).find(op=>op.name===call.method);
      need(f?.receiver==="mut"&&!f.params.length&&!f.result.length&&f.decl.vis==="pub","unknown iterator operation");
      out.push(call.id+"."+call.method+"();");
    }
    i=end+1;
  }
  return out.join("\n");
}

export function traversalTests(tokens:Row,resolver:ResolveUse){
  const dir:Directives={uses:[],modules:[]},helpers=new Set<string>(),lines:Row=[],comments:Row=[];
  try{
    let i=0;
    while(tokens[i]==="use"||tokens[i]?.startsWith("//")){
      if(tokens[i]==="use")i=readDirective(tokens,i,dir);
      else comments.push(tokens[i++]);
    }
    if(!resolver.recordIndex||!resolver.standardPrelude?.([],["assert","assert_eq","format","vec","test","Vec","usize"],dir.uses.filter(u=>u.glob)))return;
    const p=adapters(resolver.recordIndex(),dir);
    if(!p)return;
    while(i<tokens.length){
      if(tokens[i].startsWith("//")){lines.push(tokens[i++]);continue;}
      const {attrs,end}=attributes(tokens,i),f=functionHeader(tokens,end);
      if(attrs.length!==1||attrs[0].join("")!=="test"||!f||f.params.length||f.generics.length||f.predicates.length||f.result.length||
        tokens[f.body]!=="{"||f.name==="main"||typeName(f.name)!==f.name||p.tests.includes(f.name+"();"))return;
      i=groupEnd(tokens,f.body);
      lines.push("export function "+f.name+"() {",indent(routine(tokens.slice(f.body+1,i-1),p,helpers)),"}","");
      p.tests.push(f.name+"();");
    }
    const ordered=["assert","check as assert_eq","Vec","usize","format"].filter(h=>helpers.has(h));
    if(!ordered.length||!p.tests.length)return;
    return [...comments,...p.finish(),'import { '+ordered.join(", ")+' } from "'+collections+'";',"",...lines,
      "if (import.meta.main) {",indent(p.tests.join("\n")),"}",""].join("\n");
  }catch(e){if(!(e instanceof SyntaxError))throw e;}
}

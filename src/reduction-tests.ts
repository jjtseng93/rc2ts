import {binding} from "./flow-bindings";
import {implementationItems} from "./associated-impl-syntax";
import {collections} from "./collection-types";
import {indexedConstModel} from "./indexed-const";
import {sameBinding} from "./input-shapes";
import {attributeComment} from "./item-attributes";
import {outside,parts,type Row} from "./item-syntax";
import {typedIntegerText} from "./package-constants";
import {method} from "./receiver-types";
import {indent,stringToken} from "./record-code";
import {typeName} from "./record-fields";
import {testProviderTokens,type RecordIndex} from "./record-index";
import {shape} from "./record-repetitions";
import {formatRows} from "./reduction-format";
import {inputs} from "./reduction-inputs";
import {groupEnd} from "./rust";
import {successorContract} from "./traversal-contract";
import {need} from "./traversal-model";

export function reductionTests(tokens:Row,ctx:RecordIndex){
  const plan=implementationItems(tokens,["fn"],false),{scope}=ctx;
  need(plan&&["Vec","String","Ord","assert_eq","format","vec"].every(n=>scope.prelude(n)),"missing graph test prelude");
  const all=plan.groups.flat().map(u=>{
    const b=scope.find(u.path);
    need(!u.glob&&!u.extern&&!u.selfImport&&!u.vis&&b&&b.name===u.local&&sameBinding(scope.find([u.local]),b),"unresolved import");
    return b;
  });
  const via=all.find(b=>b.kind==="fn")?.owner,it=all.find(b=>b.name==="Itertools");
  need(via?.local&&it&&(it.external==="itertools::Itertools"||it.kind==="trait"&&it.owner.id==="itertools"&&it.owner.registry?.startsWith("itertools-")),
    "unverified iterator join");
  const c=inputs(testProviderTokens(via),{...ctx,scope:via}),direct=all.filter(b=>b.owner===via||b.name===c.p.a.name);
  const g=all.find(b=>b.kind==="mod"),idx=all.find(b=>b.name==="Idx");
  const factory=all.find(b=>b.kind==="struct"&&!direct.includes(b));
  need(g&&idx&&factory&&sameBinding(via.find(["Idx"]),idx)&&sameBinding(via.find([c.graph]),g)&&
    sameBinding(all.find(b=>b.name===c.p.op),binding(via,c.p.op,"enum"))&&direct.length+5===all.length,"missing graph test bindings");
  const api=successorContract(ctx,g.name,idx);
  const model=indexedConstModel(testProviderTokens(factory.owner),factory.owner),vec=factory.name;
  need(vec===model.layout.type&&ctx.testExport(factory.owner,vec,"export class "+vec+"<")&&
    sameBinding(factory.owner.find([model.idx]),idx)&&sameBinding(scope.find([g.name,"Successors"]),binding(factory.owner,"Successors","trait")),
    "mismatched graph implementation");
  const actual=ctx.load(via);
  for(const b of direct){
    need(sameBinding(via.find([b.name]),b),"wrong record identity");
    if(b.kind==="fn")need(c.fns.has(b.name)&&ctx.testExport(via,b.name,"export function "+b.name+"<"),"missing reduction");
    else need(c.records.has(b.name)&&actual?.includes((b.owner===via?"export interface ":"export type { ")+b.name),"missing record");
  }
  type Action={kind:string;input:string;output:string};
  const actions=new Map<string,Action>(),helpers=new Map<string,string>();
  const data=c.p.a.name;
  for(const fn of c.fns.values()){
    if(!direct.some(b=>b.name===fn.name))continue;
    const k=fn.generics[0][0];
    if(shape(fn.result,"@type<@k::Node>",{type:data,k}))actions.set(fn.name,{kind:"graph",input:vec,output:data});
    else if(fn.params.length===2&&shape(fn.params[0].type,"&@data<@k>",{data,k})&&shape(fn.params[1].type,"&[@k]",{k})&&shape(fn.result,"@t<@k>",{k}))
      actions.set(fn.name,{kind:"order",input:data,output:fn.result[0]});
  }
  const {items,notes}=plan,top=notes(items[0].at),tests:Row=[],out:Row=[],scalars=new Set<string>();
  const parsed=items.map(({d,at})=>{
    const f=method(d);
    need(f?.body&&!d.vis&&!f.receiver&&!f.predicates.length&&f.params.every(p=>!p.mutable),"unhandled graph test helper");
    const name=typeName(f.name),p=f.params[0],k=f.generics[0]?.[0];
    need(!actions.has(name)&&!all.some(b=>b.name===name),"shadowed graph test");
    if(d.attrs.length){
      need(d.attrs.length===1&&d.attrs[0].join("")==="test"&&!f.params.length&&!f.result.length&&!f.generics.length,"unsupported test");
      tests.push(name);return {f,at};
    }
    need(f.generics.length===1&&p,"non-generic graph helper");
    const kName=typeName(k),id=typeName(p.name),generic="<"+kName+" extends Idx>";
    const ctor=shape(f.body,"@vec::@method(@n,@pairs)",{vec,n:id});
    const wrapper=shape(f.body,"@run(@arg)",{arg:id});
    let sig:string,code:string;
    if(ctor){
      const a=typeName(ctor.pairs);
      need(f.params.length===2&&f.params[1].name===a&&shape(f.generics[0],"@k:Idx+Ord",{k})&&p.type.join("")==="usize"&&
        shape(f.params[1].type,"Vec<(@k,@k)>",{k})&&shape(f.result,"@vec<@k>",{vec,k})&&model.routines.some(r=>r.mode==="factory"&&r.fn.name===ctor.method),"invalid indexed graph factory");
      actions.set(name,{kind:"factory",input:"",output:vec});
      sig=generic+"("+id+": usize, "+a+": Vec<["+k+", "+k+"]>, "+k+": Key<"+k+">): "+vec+"<"+k+">";
      code="return "+vec+"."+ctor.method+"("+id+", new List("+a+"), "+k+", "+model.def+");";
    }else if(wrapper){
      need(f.params.length===1&&shape(f.generics[0],"@k:@g::Successors",{k,g:g.name})&&p.type.join("")===k&&
        shape(f.result,"@data<@k::Node>",{k,data})&&actions.get(wrapper.run)?.kind==="graph","unverified graph forwarding");
      actions.set(name,actions.get(wrapper.run)!);
      sig="<"+k+" extends "+g.name+".Successors>("+id+": "+k+"): "+data+"<"+k+'["Node"]>';
      code="return "+wrapper.run+"("+id+");";
    }else{
      const a=shape(p.type,"&@table<@k>",{k});
      need(a&&f.params.length===1&&shape(f.generics[0],"@k:Idx",{k})&&shape(f.result,"Vec<String>"),"unknown graph test helper");
      actions.set(name,{kind:"format",input:a.table,output:"strings"});
      sig=generic+"("+id+": "+a.table+"<"+k+">): Vec<string>";
      code=formatRows(c,f.body,a.table,k,id);
    }
    helpers.set(name,"function "+name+sig+" {\n"+indent(code)+"\n}");
    return {f,at};
  });
  function driver(body:Row,offset:number){
    const locals=new Map<string,{code:string;kind:string;scalar:string}>(),lines:Row=[];
    const integer=(r:Row,s="usize")=>{
      const value=r.length===1?typedIntegerText(r[0],s):undefined;
      need(value!==undefined,"invalid numeric test input");return value;
    };
    function call(r:Row,want:string){
      const action=actions.get(r[0]),open=r.indexOf("(");
      need(action&&!locals.has(r[0])&&open>=1&&groupEnd(r,open)===r.length,"unknown test action");
      const args=parts(r.slice(open+1,-1),true),[x,y]=args;
      const kind=action.output;
      if(action.kind==="factory"){
        const scalar=r[3],key=scalar==="usize"?"Usize":"U32";
        need(shape(r.slice(0,open),"@fn::<@scalar>")&&model.supported.has(scalar)&&scope.primitive(scalar)&&args.length===2&&
          y.slice(0,3).join("")==="vec!["&&groupEnd(y,2)===y.length,"expected graph edge vector");
        scalars.add(key);scalars.add(scalar);
        const edges=parts(y.slice(3,-1),true).map(row=>{
          need(row[0]==="("&&groupEnd(row,0)===row.length,"invalid test edge");
          const pair=parts(row.slice(1,-1),true);need(pair.length===2,"invalid edge pair");
          return "["+pair.map(n=>integer(n,scalar)).join(", ")+"]";
        });
        return {code:r[0]+"<"+scalar+">("+integer(x)+", ["+edges.join(", ")+"], "+key+")",kind,scalar};
      }
      const source=x&&locals.get(x[1]);
      need(open===1&&x?.length===2&&x[0]==="&"&&source?.kind===action.input&&args.length===(action.kind==="order"?2:1),"invalid test receiver");
      const {scalar}=source;
      let code=source.code;
      if(action.kind==="graph")code="new Successors("+code+")";
      if(action.kind==="order"){
        need(y[0]==="&"&&y[1]==="["&&groupEnd(y,1)===y.length,"expected priority slice");
        code+=", ["+parts(y.slice(2,-1),true).map(n=>integer(n,scalar)).join(", ")+"]";
      }
      need(!want||kind===want,"unexpected return type");
      return {code:r[0]+"("+code+")",kind,scalar};
    }
    for(let i=0;i<body.length;){
      const j=outside(body,";",i),r=body.slice(i,j);
      need(j<body.length,"missing test semicolon");
      lines.push(...notes(offset+i+1));
      if(r[0]==="let"&&r[2]==="="){
        const v=call(r.slice(3),""),name=typeName(r[1]),code=actions.has(name)?name+"_":name;
        need(!locals.has(name)&&![...locals.values()].some(l=>l.code===code),"shadowed test local");
        locals.set(name,{...v,code});lines.push("let "+code+" = "+v.code+";");
      }else{
        need(r.slice(0,3).join("")==="assert_eq!("&&groupEnd(r,2)===r.length,"unsupported test assertion");
        const args=parts(r.slice(3,-1),true),[a,b]=args;
        need(args.length===2&&b[0]==="&"&&b[1]==="["&&groupEnd(b,1)===b.length,"unsupported expected output");
        const values=parts(b.slice(2,-1),true).map(x=>{
          const s=x.length===1?stringToken(x[0]):undefined;need(s!==undefined,"expected a string");return JSON.stringify(s)+",";
        });
        lines.push("assert_eq("+call(a,"strings").code+", [",indent([...notes(offset+j),...values].join("\n")),"]);");
      }
      i=j+1;
    }
    return lines.join("\n");
  }
  for(const {f,at} of parsed){
    const pos=at+f.decl.row.length-f.body!.length-1;
    out.push(...notes(pos),...f.decl.attrs.map(a=>attributeComment(["#","[",...a,"]"])),
      helpers.get(f.name)??"export function "+f.name+"() {\n"+indent(driver(f.body!,pos))+"\n}","",...notes(at+f.decl.row.length));
  }
  need(tests.length&&scalars.size,"empty graph test");
  c.p.publish(ctx);
  const names=["Idx","usize","Vec","List","Key",...scalars,"join","assert_strings_eq as assert_eq"];
  return [...top,'import type * as '+g.name+' from "'+api.publish()+'";',
    'import { '+vec+', Successors } from "'+ctx.link(factory.owner,factory.owner.id)+'";',
    'import { '+[...new Set(names)].join(", ")+' } from "'+collections+'";',
    'import { '+c.p.op+' } from "'+c.p.spec+'";',
    'import { '+direct.map(b=>b.name).join(", ")+' } from "'+ctx.relative(via)+'";',"",...out,...notes(Infinity),
    "if (import.meta.main) {",...tests.map(n=>"    "+n+"();"),"}",""].join("\n");
}

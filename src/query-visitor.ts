import {implementationItems,type Entry} from "./associated-impl-syntax";
import {parts,type Row} from "./item-syntax";
import {MethodSyntax} from "./method-syntax";
import {bindings,label,pairTransform} from "./query-lattice";
import {indent} from "./query-patterns";
import {visitorInputs,visitorContract} from "./query-visitor-inputs";
import {Walk,type Walker} from "./query-walk";
import {members,method,type Method} from "./receiver-types";
import {typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {shape,requireShape,type Capture} from "./record-repetitions";
import {need} from "./traversal-model";

function structs(items:Entry[],n:Capture){
  const c=new MethodSyntax(items[0].d.row);
  c.need("pub","(","crate",")","struct");
  const context=n.context=typeName(c.take());
  c.need("<","'");n.a=c.take();c.need(",","'");n.region=c.take();c.need(">");
  const fields=parts(c.group("{"));c.done();
  need(fields.length>2,"arena context");
  requireShape(fields[0],"pub @state:@builder<'@a,'@region>",n);
  requireShape(fields.at(-1)!,"pub @output:Vec<@entry<'@a>>",n);
  const cached=fields.slice(1,-1).map(row=>{
    const hit=shape(row.slice(1),":@ptr<'@a>",n);
    need(hit,"cached term");
    return typeName(row[0]);
  });
  requireShape(items[1].d.row,`#[derive(Copy,Clone)] pub(crate) struct @entry<'@a>{
    pub @inferred:@index,pub @value:&'@a @term<'@a>,
  }`,n);
  requireShape(items[2].d.row,"struct @item{@offset:@index,}",n);
  const {state,output,ptr,item,index,offset,entry,inferred,value,term,builder}=n;
  bindings(state,...cached,output);
  return {cached,lines:[
    ["export interface "+context+" {","    "+state+": "+builder+"<TyCtxt>,",
      ...cached.map(name=>"    "+name+": "+ptr+","),"    "+output+": "+entry+"[],","}"],
    ["export interface "+entry+" {","    "+inferred+": "+index+",","    "+value+": "+term+",","}"],
    ["interface "+item+" { "+offset+": "+index+" }"]]};
}

function factory(row:Row,n:Capture,cached:Row){
  const {a,region,context,state,builder,output}=n;
  const c=new MethodSyntax(row);
  c.need("pub","(","crate",")","fn");
  const fn=n.fn=typeName(c.take());
  c.need("<","'",a,",","'",region,">","(",state,":",builder,"<","'",a,",","'",region,">",",",")","->",
    context,"<","'",a,",","'",region,">","{","let");
  const tcx=n.tcx=typeName(c.take());c.need("=",state,".",tcx,";");
  const labels:Row=[];
  const lines=["export function "+fn+"("+state+": "+builder+"<TyCtxt>): "+context+" {",
    "    let "+tcx+" = "+state+"."+tcx+";"];
  for(const name of cached){
    c.need("let",name,"=",state,".","arena",".","alloc","(");
    const constant=typeName(c.take());
    need(!n.constant||n.constant===constant,"term constructor");
    n.constant=constant;
    c.need("(","ty","::");const key=typeName(c.take());c.need(")",")",";");
    labels.push(key);
    lines.push("    let "+name+" = "+state+".arena.alloc({ "+constant+": ty."+key+" });");
  }
  c.need("let","mut");const target=n.target=typeName(c.take());
  c.need("=",context,"{",state,",");
  for(const name of cached)c.need(name,",");
  c.need(output,":","Vec","::","new","(",")",",","}",";","let");
  const list=n.list=typeName(c.take());
  c.need("=",tcx,".","hir_crate_items","(","(",")",")",";");
  const walk=c.rest();
  need(walk.at(-2)===target&&walk.at(-1)==="}","builder return");
  bindings(fn,state,...cached,target,list,tcx,"ty");
  lines.push("    let "+target+": "+context+" = {","        "+state+",",...cached.map(k=>"        "+k+","),
    "        "+output+": [],","    };","    let "+list+" = "+tcx+".hir_crate_items();");
  return {labels,lines,walk:walk.slice(0,-2)};
}

function methods(row:Row,n:Capture,ctx:RecordIndex,cached:Row){
  const open=row.indexOf("{");
  requireShape(row.slice(0,open),"impl<'@a,'@region> @context<'@a,'@region>",n);
  const map=new Map<string,Method>(),getters=new Map<string,string>();
  for(const d of members(row,open)){
    const m=method(d);
    need(m?.body&&m.receiver&&m.receiver!=="value"&&!m.generics.length&&!m.predicates.length&&
      !map.has(m.name)&&!d.vis&&d.row[d.start]==="fn","visitor impl method");
    const name=typeName(m.name);
    map.set(name,m);
    if(shape(m.result,"TyCtxt<'@region>",{...n})){
      need(!n.accessor&&!m.params.length&&shape(m.body,"self.@state.@tcx",{...n}),"context accessor");
      getters.set(name,"get_"+name);
      n.accessor=name;
    }else if(m.result.length){
      requireShape(m.result,"@ptr<'@a>",n);
      if(shape(m.params[0].type,"ty::@param",n)){
        need(!n.lookup&&m.params.length===1,"cached lookup");
        n.lookup=name;
      }else if(m.params.length===2){
        need(!n.transform,"binary transform");
        n.transform=name;
        const [left,right]=m.params.map(p=>p.name);
        n.left=left;n.right=right;
        requireShape(m.body,`match (*@left,*@right){
          (_, @constant(ty::@identity))=>{@left}
          (@constant(@x),@constant(@y))=>self.@lookup(@x.@xform(@y)),
          _=>&*self.@state.arena.alloc(@branch(@left,@right)),
        }`,n);
      }
    }
  }
  need(n.accessor&&n.transform&&n.param,"visitor implementation");
  return {n,scope:ctx.scope,fields:new Set([n.output,n.state,...cached]),methods:map,getters};
}

function parameterType(row:Row,n:Capture){
  const t=row.join("");
  if(t===n.ptr+"<'"+n.a+">")return n.ptr;
  if(t==="&"+n.item)return n.item;
  if(t==="ty::"+n.param)return "ty."+n.param;
  if(t==="u32")return "number";
  if(t==="LocalDefId"||t==="DefId")return t;
  for(const name of ["GenericArgs","Ty","ty::Pattern","ty::Const","ty::PolyFnSig","ty::Region","&ty::TypeAndMut"])
    if(t===name+"<'"+n.region+">")return name.replace(/^&?ty::/,"");
  throw SyntaxError("unsupported visitor parameter "+t);
}

function cacheLookup(model:Walker,m:Method,keys:Set<string>){
  const {n}=model,c=new MethodSyntax(m.body!),left=new Set(keys);
  c.need("match",m.params[0].name);
  const lines=["switch ("+m.params[0].name+") {"];
  for(const arm of parts(c.group("{"))){
    const hit=shape(arm,"ty::@key=>self.@field");
    need(hit&&left.delete(hit.key)&&model.fields.has(hit.field),"invalid cache arm");
    lines.push("    case ty."+hit.key+": return self."+hit.field+";");
  }
  c.done();
  need(!left.size,"nonexhaustive cached terms");
  return [...lines,"}"];
}

function render(model:Walker,m:Method,keys:Set<string>){
  const {n,getters}=model,{name,params,decl}=m;
  const argNames=params.map(p=>p.name);
  bindings("self",...argNames);
  const walk=new Walk(model,new Map(["self",...argNames].map(k=>[k,k])));
  const head=["self: "+n.context,...params.map(p=>p.name+": "+parameterType(p.type,n))];
  const result=m.result.length?name===n.accessor?"TyCtxt":n.ptr:"void";
  const h="function "+(getters.get(name)??name)+"("+head.join(", ")+"): "+result+" {";
  const row=m.body!;
  let body:Row;
  if(name===n.accessor)body=["return self."+n.state+"."+n.tcx+";"];
  else if(name===n.lookup)body=cacheLookup(model,m,keys);
  else if(name===n.transform){
    const {left,right,constant,identity,x,y,lookup,xform,state,branch}=n;
    body=[
      'if ("'+constant+'" in '+right+' && '+right+'.'+constant+' === ty.'+identity+') return '+left+';',
      'if ("'+constant+'" in '+left+' && "'+constant+'" in '+right+') {',
      "    let "+x+" = "+left+"."+constant+", "+y+" = "+right+"."+constant+";",
      "    return "+lookup+"(self, ty."+xform+"("+x+", "+y+"));","}",
      "return self."+state+".arena.alloc({ "+branch+": ["+left+", "+right+"] });"];
  }else if(m.result.length)body=["return "+walk.expression(row)+";"];
  else if(row.includes("push")){
    const c=new MethodSyntax(row);
    c.need("debug","!");
    const log=walk.macro("debug",c.group("("));
    const local={...n};
    requireShape(c.rest(),`;self.@output.push(@entry{
      @inferred:@index(@current.@offset.0+@slot as usize),@value,
    });`,local);
    const {inferred,index,output,value,current,offset,slot}=local;
    need(params.length===3&&argNames.join()===[current,slot,value].join(),"constraint parameters");
    body=[log,"self."+output+".push({","    "+inferred+": "+index+"("+current+"."+offset+" + "+slot+"),","    "+value+",","});"];
  }else body=walk.block(row);
  if(decl.attrs.length){
    need(decl.attrs.length===1&&params.length===3&&m.result.length===0&&
      shape(decl.attrs[0],'instrument(level="debug",skip(self,@id))',{id:params[0].name}),"visitor instrumentation");
    body=['const exit = instrument("'+name+'", { '+argNames.slice(1).join(", ")+' });',
      "try {",...indent(body),"} finally { exit(); }"];
  }
  return [h,...indent(body),"}"];
}

export function visitorQuery(tokens:Row,get:(()=>RecordIndex)|undefined){
  if(!get||!["GenericArgKind","GenericArgs","TypeAndMut","instrument","hir_crate_items"].every(k=>tokens.includes(k)))return;
  const plan=implementationItems(tokens,["struct","fn","impl"]);
  if(plan?.items.map(i=>i.kind).join()!=="struct,struct,struct,fn,impl")return;
  const {items,groups,notes}=plan,ctx=get(),n:Capture={};
  const {cached,lines}=structs(items,n),f=factory(items[3].d.row,n,cached),model=methods(items[4].d.row,n,ctx,cached);
  const inputs=visitorInputs(ctx,groups.flat(),n);
  const {keys,writer,spec}=pairTransform(ctx,inputs.variance,n.xform);
  for(const key of [...f.labels,n.identity])label(ctx.scope,inputs.variance,keys,key);
  const {context,target,state,list,tcx,ptr,builder,term,index}=n;
  bindings(context,n.item,n.entry,n.fn,ptr,builder,term,index,...[...model.methods.keys()].map(k=>model.getters.get(k)??k),
    "debug","instrument","bug","span_bug","index","ty","LocalDefId","DefId","GenericArgs","Ty","TyCtxt",
    "TypeAndMut","Const","Region","Pattern","PolyFnSig");
  const vars=new Map([target,state,list,tcx].map(k=>[k,k]));
  const walker:Walker={...model,domains:inputs.domains};
  const walk=new Walk(walker,vars);
  lines.push([...f.lines,...indent(walk.block(f.walk)),"    return "+target+";","}"]);
  const top=notes(1),declarations=items.slice(0,4).flatMap((item,i)=>[
    ...notes(item.at+item.d.row.length),...lines[i],""]);
  const funcs:Row=[];
  let cursor=items[4].at+items[4].d.row.indexOf("{")+1;
  for(const m of model.methods.values()){
    if(funcs.length)funcs.push("");
    cursor+=m.decl.row.length;
    funcs.push(...notes(cursor),...render(walker,m,keys));
  }
  const input=ctx.inputs(ctx.scope,visitorContract(n,inputs,writer));
  return [...top,'import { debug, instrument, bug, span_bug, index } from "@rc2ts/host";',
    'import * as ty from "'+spec+'";',
    'import type { LocalDefId, DefId, GenericArgs, Ty, TyCtxt, TypeAndMut, Const, Region, Pattern, PolyFnSig } from "'+input+'";',
    'import { '+index+', type '+ptr+', type '+builder+', type '+term+' } from "'+inputs.terms+'";',"",
    ...declarations,...funcs,...notes(Infinity)
  ].join("\n").trimEnd()+"\n";
}

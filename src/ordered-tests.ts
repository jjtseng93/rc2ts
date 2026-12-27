import {indexRangeTests} from "./index-range-tests";
// Test tables carry static borrowed slices of pairs. Resolve the public
// graph, query and trait independently to check both providers and the
// graph type that flows into the generic query.
import {implementationItems} from "./associated-impl-syntax";
import {collections} from "./collection-types";
import {sameBinding} from "./input-shapes";
import {parts,type Row} from "./item-syntax";
import {OrderedBody} from "./ordered-body";
import {value,type Scope,type Value} from "./ordered-expr";
import {externalType,fresh,orderedModel,root,show,substitute,ty,unify,type Generics,type Ty,type Fn,type OrderContext} from "./ordered-types";
import {members,method} from "./receiver-types";
import {indent,stringToken} from "./record-code";
import {structure,typeName} from "./record-fields";
import {testProviderTokens,type RecordIndex} from "./record-index";
import {shape} from "./record-repetitions";
import {groupEnd} from "./rust";
import {need} from "./traversal-model";
import {graphFactories} from "./traversal-tests";
import type {ResolveUse} from "./use";

function fixture(r:Row,c:OrderContext):Ty{
  if(r.slice(0,3).join("")==="&'static"){
    if(r.length===4&&r[3]==="str")return ty("string");
    need(r[3]==="["&&groupEnd(r,3)===r.length&&r[4]==="("&&groupEnd(r,4)===r.length-1,"invalid static tuple slice");
    return ty("slice",ty("tuple",...parts(r.slice(5,-2)).map(a=>externalType(a,c,new Map()))));
  }
  return externalType(r,c,new Map());
}

class TableBody extends OrderedBody {
  constructor(c:OrderContext,f:Fn,private provider:string,private factories:Map<string,number>,
    private imported:Set<string>,private traits:Set<string>){super(c,f);}
  override type(r:Row,vars?:Generics){
    return r.slice(0,3).join("")==="&'static"?fixture(r,this.c):super.type(r,vars);
  }
  override invoke(base:Value,name:string,args:Row[],env:Scope){
    const t=root(base.t),info=this.c.types.get(t.name);
    if(t.graph){
      const op=this.c.api.methods.get(name);
      need(op&&this.traits.has(op.owner),"missing trait import");
    }
    if(info?.impl){
      const f=info.impl.methods.find(m=>m.fn.name===name)?.fn,vars=substitute(info.vars,t.args);
      need(f?.decl.vis==="pub"&&f.receiver==="shared"&&args.length===f.params.length,"invalid query method");
      const actual=args.map((a,i)=>this.expr(a,env,this.type(f.params[i].type,vars)).code);
      return value(base.code+"."+name+"("+actual.join(", ")+")",this.type(f.result,vars));
    }
    return super.invoke(base,name,args,env);
  }
  override expr(r:Row,env:Scope,expected?:Ty):Value{
    const k=r[0];
    if(r.length===1&&k?.startsWith('"')){
      const text=stringToken(k);
      need(text!==undefined,"unknown string");
      const t=ty("string");if(expected)unify(t,expected);
      return value(JSON.stringify(text),t);
    }
    if(k==="("&&groupEnd(r,0)===r.length&&expected&&root(expected).name==="tuple"){
      const fields=parts(r.slice(1,-1),true),items=root(expected).args;
      need(fields.length===items.length,"wrong table dimensions");
      return value("["+fields.map((v,i)=>this.expr(v,env,items[i]).code).join(", ")+"]",expected);
    }
    if(k==="["&&groupEnd(r,0)===r.length){
      const t=ty("slice",fresh());
      if(expected)unify(t,expected);
      const table=this.c.types.has(r[1]);
      let pos=this.expressionStart+1;
      const values=parts(r.slice(1,-1),true).map(a=>{
        const text=this.expr(a,env,t.args[0]).code;
        if(!table)return text;
        const before=this.c.notes(pos+1);
        pos+=a.length+1;
        return [...before,text+",",...this.c.notes(pos)].join("\n");
      });
      const entry=show(t.args[0]),array=values.join(", ");
      if(this.c.types.has(entry)){
        return value("[\n"+indent(values.join("\n"))+"\n]",t);
      }
      return value("["+array+"]",t);
    }
    if(k==="&"&&r[1]==="["){
      const x=this.expr(r.slice(1),env,expected);return {...x,reference:true};
    }
    if(r.slice(-8).join("")===".iter().copied()"){
      const v=this.expr(r.slice(0,-8),env),t=root(v.t);
      need(t.name==="slice"&&root(t.args[0]).name==="tuple","unverified copied slice");
      return value(v.code,ty("copied",t.args[0]));
    }
    if(k===this.provider&&r[1]==="::"&&this.factories.has(r[2])&&r[3]==="("&&groupEnd(r,3)===r.length){
      const args=parts(r.slice(4,-1),true);
      need(args.length===2,"wrong factory arity");
      const start=this.expr(args[0],env,ty("usize")),edges=this.expr(args[1],env,ty("slice",ty("tuple",ty("usize"),ty("usize"))));
      return value(k+"."+r[2]+"("+start.code+", "+edges.code+")",{...ty(k),graph:true,node:ty("usize")});
    }
    if(r[1]==="!"&&r[2]==="("&&groupEnd(r,2)===r.length){
      const args=parts(r.slice(3,-1),true);
      need(args.length===2,"unsupported test macro arguments");
      if(k==="println"&&args[0].join("")==='"{}"')return value("console.log("+this.expr(args[1],env,ty("string")).code+")",ty("void"));
      need(k==="assert_eq","unknown table macro");
      const a=this.expr(args[0],env),b=this.expr(args[1],env,a.t);
      need(["bool","usize","Option"].includes(root(a.t).name),"unverified equality");
      return value("assert_eq("+a.code+", "+b.code+")",ty("void"));
    }
    if(this.c.fns.get(k)?.fn.decl.vis==="pub")this.imported.add(k);
    return super.expr(r,env,expected);
  }
}

function render(tokens:Row,ctx:RecordIndex,resolver:ResolveUse){
  const plan=implementationItems(tokens,["fn","struct"],false);
  if(!plan)return;
  const {scope}=ctx,uses=plan.groups.flat(),glob=uses.find(u=>u.glob);
  if(!glob||uses.length<2||!resolver.standardPrelude?.([],["usize","str","Option","Some","None","assert_eq","println","test"],[glob]))return;
  const traits=new Set<string>();
  let graph;
  for(const u of uses){
    if(u===glob)continue;
    const b=scope.find(u.path);
    if(!b||b.name!==u.local||!b.owner.local||!sameBinding(scope.find([u.local]),b))return;
    if(b.kind==="struct"&&!graph)graph=b;
    else if(b.kind==="trait")traits.add(b.name);
    else return;
  }
  if(!graph||!traits.size)return;
  const {items,notes}=plan,[first,...rest]=items;
  if(first?.kind!=="struct"||first.d.attrs.length||first.d.vis)return;
  const data=typeName(first.d.row[first.d.start+1]),fields=structure(first.d);
  if(!fields||!rest.every(e=>e.kind==="fn"))return;
  const methods=graphFactories(ctx,graph),parsed=rest.map(({d,at})=>{
    const fn=method(d,false,true);
    need(fn?.body&&!d.vis&&!fn.receiver&&!fn.generics.length&&!fn.predicates.length,"invalid table function");
    const test=d.attrs.length===1&&d.attrs[0].join("")==="test";
    need(test?!fn.params.length&&!fn.result.length:!d.attrs.length,"unsupported table attributes");
    return {f:{fn,at,vars:new Map<string,Ty>()},test};
  });
  const arg=parsed.find(e=>!e.test)?.f.fn.params[0],name=arg?.type[1];
  if(!arg||!name||!shape(arg.type,"&@t<usize>"))return;
  const record=scope.find([...glob.path,name]);
  need(record?.owner.local&&record.kind==="struct"&&sameBinding(scope.find([name]),record),"unknown query record");
  const owner=record.owner,actual=ctx.load(owner);
  need(actual&&ctx.testExport(owner,name,"export class "+name+"<"),"missing query module");
  const c=orderedModel(testProviderTokens(owner),{...ctx,scope:owner});
  const type=c.types.get(name),parent=owner.find([c.api.aggregate])?.owner;
  need(type?.impl&&type.pub&&parent,"unverified query record");
  const implemented=new Set<string>();
  for(const d of graph.owner.source().implementations){
    const open=d.row.indexOf("{",d.start),p=shape(d.row.slice(d.start,open),"impl @trait for @graph",{graph:graph.name});
    if(!p||!c.api.traits.has(p.trait))continue;
    const expected=parent.find([p.trait]);
    need(expected&&sameBinding(graph.owner.find([p.trait]),expected),"mismatched graph trait");
    if(traits.has(p.trait))need(sameBinding(scope.find([p.trait]),expected),"wrong method owner");
    for(const m of members(d.row,open)){
      if(m.row[m.start]==="type")need(shape(m.row.slice(m.start),"type @slot=usize;",{slot:c.api.slot}),"expected usize graph");
    }
    implemented.add(p.trait);
  }
  need([...c.api.traits].every(n=>n===c.api.aggregate||implemented.has(n))&&[...traits].every(n=>implemented.has(n)),"missing graph trait");
  for(const [key,f] of c.fns)if(!f.fn.decl.vis)c.fns.delete(key);
  c.notes=notes;
  need(!c.types.has(data),"record shadow");
  c.types.set(data,{name:data,at:first.at,pub:false,fields,variants:new Map(),vars:new Map(),copy:false,defaults:false});
  const imports=new Set([name]),tests:Row=[],body:Row=[...notes(first.at+1),"type "+data+" = {"];
  let position=first.at+first.d.start+3;
  for(const field of fields.values()){
    need(!field.vis&&!field.initial,"unsupported table field");
    body.push(...notes(position+1).map(indent),"    "+field.name+": "+show(fixture(field.type,c))+",");
    position+=field.type.length+3;
  }
  body.push("}","");
  for(const {f,test} of parsed){
    need(!c.fns.has(f.fn.name),"function shadow");
    c.fns.set(f.fn.name,f);
    if(test)tests.push(f.fn.name+"();");
  }
  for(const {f,test} of parsed)body.push(new TableBody(c,f,graph.name,methods,imports,traits).render(test),"");
  need(tests.length&&imports.size>1,"incomplete test suite");
  for(const k of imports){
    const b=scope.find([...glob.path,k]);
    need(b?.owner===owner&&sameBinding(scope.find([k]),b)&&
      (k===name||actual.includes("export function "+k+"<")),"unverified test dependency");
  }
  return ["import { "+graph.name+" } from "+JSON.stringify(ctx.relative(graph.owner))+";",
    "import { "+[...imports].join(", ")+" } from "+JSON.stringify(ctx.relative(owner))+";",
    'import { usize, bool, Optional as Option, Some, None, assert_eq, Range } from "'+collections+'";',"",
    ...body,...notes(Infinity),"if (import.meta.main) {",indent(tests.join("\n")),"}",""].join("\n");
}

export function orderedTests(tokens:Row,resolver:ResolveUse){
  if(tokens.includes("orderable")&&tokens.includes("assert_eq")&&resolver.recordIndex){
    try{return indexRangeTests(tokens,resolver.recordIndex().scope);}catch(e){if(!(e instanceof SyntaxError))throw e;}
  }
  if(!resolver.recordIndex||!tokens.includes("struct")||!tokens.includes("for")||!tokens.includes("assert_eq"))return;
  try{return render(tokens,resolver.recordIndex(),resolver);}catch(e){if(!(e instanceof SyntaxError))throw e;}
}

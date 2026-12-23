// Discover tuple visitors and their free functions independently. A
// function can construct a visitor, traverse a vector and hand back its
// storage. Resolve the visited method and record from each actual call.
import {implementationItems} from "./associated-impl-syntax";
import {bitSetContract,bitSetSpecifier} from "./bit-set-contract";
import {moduleSpec} from "./collection-graph";
import {binding} from "./flow-bindings";
import {indexedStorage} from "./indexed-schema";
import {sameBinding} from "./input-shapes";
import {parts,type Row} from "./item-syntax";
import {decl,members,method,render,resolve,type Method} from "./receiver-types";
import {indent} from "./record-code";
import {typeName} from "./record-fields";
import type {RecordBinding,RecordIndex,RecordScope} from "./record-index";
import {metadata,requireShape,type Capture} from "./record-repetitions";
import {checkSimilarity} from "./similarity";
import {groupEnd} from "./rust";
import {register,remember,visitorBody,type Env} from "./visitor-body";
import {visitorContexts} from "./visitor-contexts";
import {visitorSchema} from "./visitor-schema";
import {visitorRecords} from "./visitor-records";
import {recordWalker} from "./visitor-walker";

function input(scope:RecordScope,fn:Method,a:Capture){
  const env:Env=new Map();
  const args=fn.params.map(p=>{
    const t=resolve(scope,p.type,new Map());
    if(t.borrow==="shared"&&t.args.length===1&&t.args[0].name==="$_"&&t.binding?.kind==="struct"){
      remember(a,"bodyType",t.name);
      register(env,p.name,"body");
    }else if(!t.borrow&&!t.args.length&&t.binding?.indexType&&t.name===a.index){
      register(env,p.name,"index");
    }else if(!t.borrow&&!t.binding&&t.name==="bool"){
      register(env,p.name,"bool");
    }else throw SyntaxError("unverified visitor argument "+p.name);
    return typeName(p.name)+": "+render(t,(_,id)=>typeName(id));
  });
  const result=resolve(scope,fn.result,new Map());
  if(result.borrow||result.name!==a.set||result.args.length!==1||result.args[0].name!==a.index)
    throw SyntaxError("unverified visitor result");
  const body=binding(scope,a.bodyType,"struct"),name=typeName(fn.name);
  const code=visitorBody(a,body,env,fn.body!,"set");
  const header=(fn.decl.vis?"export ":"")+"function "+name+"("+args.join(", ")+"): "+render(result,(_,id)=>typeName(id));
  return header+" {\n"+indent(code)+"\n}";
}

function callback(fn:Method,a:Capture,body:RecordBinding){
  const env:Env=new Map();
  register(env,"self","visitor",true);
  if(fn.receiver!=="mut"||fn.result.length||fn.params.length!==3||fn.decl.vis)
    throw SyntaxError("unsupported visitor override");
  remember(a,"local",fn.name);
  let ignored="";
  const args=fn.params.map(({name,type},i)=>{
    const kind=(["index","context","location"] as const)[i];
    if(type.length!==1)throw SyntaxError("invalid visitor parameter");
    const t=remember(a,kind,type[0]),id=name==="_"?(ignored+="_"):register(env,name,kind);
    return id+": "+(kind==="context"?a.ns+".":"")+t;
  });
  const code=visitorBody(a,body,env,fn.body!,"unit");
  return typeName(fn.name)+"("+args.join(", ")+") {"+(code?"\n"+indent(code)+"\n":"")+"}";
}

function publish(ctx:RecordIndex,trait:RecordBinding,root:RecordScope,a:Capture){
  const schema=visitorSchema(root,trait.owner,a.bodyType),walker=recordWalker(trait,a,schema);
  const data=visitorRecords(ctx,root,a,schema),contexts=visitorContexts(trait.owner,a,walker.used);
  const spec=moduleSpec(root)+"/view",visitSpec=moduleSpec(trait.owner);
  const imports="import { "+[...schema.imports.keys()].join(", ")+" } from "+JSON.stringify(spec)+";";
  const route=trait.owner.source().uses.filter(r=>r.includes("*"));
  const path=["crate",...root.id.split("::").slice(1)].join("::");
  if(route.length!==1||route[0].join("")!=="use"+path+"::*;")throw SyntaxError("unverified visitor glob");
  const code=[imports,'import { Cases, bool, usize } from "@rc2ts/compat";',walker.ts,contexts.ts,data.prefix.ts].join("\n\n")+"\n";
  const source=[route[0].join(" "),walker.source,contexts.source,data.prefix.source].join("\n");
  checkSimilarity(root.id+"::view",data.source,data.ts);
  checkSimilarity(trait.owner.id+"::api",source,code);
  ctx.provide(root,"view",data.ts,spec);
  ctx.provide(trait.owner,"api",code,visitSpec);
  return {spec,visitSpec};
}

export function visitorDefinition(tokens:Row,scope:RecordScope){
  const plan=implementationItems(tokens,["struct","impl","fn"]);
  if(!plan||plan.items.some(e=>!metadata(e.d.attrs)))return;
  const a:Capture=Object.create(null);
  const tuples=plan.items.filter(e=>e.kind==="struct"),impls=plan.items.filter(e=>e.kind==="impl");
  if(tuples.length!==1||impls.length!==1)return;
  const tuple=tuples[0].d,impl=impls[0].d;
  if(impl.vis||tuple.row[tuple.start+2]!=="("||tuple.row.at(-1)!==";"||
     groupEnd(tuple.row,tuple.start+2)!==tuple.row.length-1)return;
  a.struct=typeName(tuple.row[tuple.start+1]);
  const object=binding(scope,a.struct,"struct");
  if(object.owner!==scope||decl(object).row.join(" ")!==tuple.row.join(" "))return;
  const fields=parts(tuple.row.slice(tuple.start+3,-2)).map(r=>resolve(scope,r,new Map()));
  const [storage]=fields,[index]=storage?.args??[];
  if(fields.length!==1||storage.borrow||storage.args.length!==1||!storage.binding||!index?.binding?.indexType)return;
  a.set=storage.name;
  a.index=index.name;
  const open=impl.row.indexOf("{",impl.start);
  requireShape(impl.row.slice(impl.start,open),"impl @visitor<'_> for @struct",a);
  const trait=binding(scope,a.visitor,"trait");
  const uses=plan.groups.flat();
  const owner=uses.filter(u=>u.glob&&sameBinding(scope.find([...u.path,a.visitor]),trait));
  if(owner.length!==1||uses.some(u=>u.selfImport))return;
  a.ns=typeName(owner[0].path.at(-1)!);
  const functions=new Map<string,string>();
  function check(fn:Method|undefined){
    if(!fn?.body||fn.generics.length||fn.predicates.length||fn.receiverLifetime||!metadata(fn.decl.attrs)||
       fn.decl.row[fn.decl.start]!=="fn")throw SyntaxError("unsupported visitor signature");
    return fn;
  }
  for(const {d,kind} of plan.items){
    if(kind!=="fn")continue;
    const fn=check(method(d,true));
    if(fn.receiver||functions.has(fn.name))return;
    functions.set(fn.name,input(scope,fn,a));
  }
  if(!functions.size||!a.sequence||!a.declarations||!a.entry)return;
  const body=binding(scope,a.bodyType,"struct"),root=body.owner;
  const callbacks=[...members(impl.row,open)].map(d=>callback(check(method(d,true)),a,body));
  if(callbacks.length!==1||trait.owner===root)return;
  const names=[a.ns,a.struct,a.set,a.bodyType,a.index,a.location,...functions.keys()];
  if(new Set(names).size!==names.length)return;
  const fieldsTS=fields.map((t,i)=>"readonly _"+i+": "+render(t,(_,id)=>typeName(id)));
  const ctor="constructor("+fieldsTS.join(", ")+") { super(); }";
  const header=(tuple.vis?"export ":"")+"class "+a.struct+" extends "+a.ns+"."+a.visitor+"<unknown>";
  const objectTS=header+" {\n"+indent([ctor,...callbacks].join("\n"))+"\n}";

  const data=[a.bodyType,a.index,a.location],api=[a.visitor,a.context];
  const verified=(path:Row,names:Row)=>names.every(id=>sameBinding(scope.find([...path,id]),binding(scope,id)));
  const imported=uses.filter(u=>!u.glob&&u.local===a.set&&sameBinding(scope.find(u.path),storage.binding!));
  const base=uses.filter(u=>u.glob&&u!==owner[0]&&verified(u.path,data));
  if(uses.length!==3||imported.length!==1||base.length!==1||!verified(owner[0].path,api))return;
  indexedStorage(binding(root,a.vector,"struct"),bitSetContract(storage.binding));
  return {a,plan,owner,uses,imported,data,functions,objectTS,trait,root,set:storage.binding,key:index.binding};
}

function collect(tokens:Row,ctx:RecordIndex){
  const model=visitorDefinition(tokens,ctx.scope);
  if(!model)return;
  const {a,plan,owner,uses,imported,data,functions,objectTS,trait,root}=model;
  const {spec,visitSpec}=publish(ctx,trait,root,a);
  const slot=a.set==="DenseBitSet"?a.set:"DenseBitSet as "+a.set;
  const lines=[...plan.notes(plan.items[0].at),...uses.map(u=>
    u===imported[0]?'import { '+slot+' } from '+JSON.stringify(bitSetSpecifier)+';':
    u===owner[0]?'import * as '+a.ns+' from '+JSON.stringify(visitSpec)+';':
      'import { '+data.join(", ")+' } from '+JSON.stringify(spec)+';')];
  let emitted=false;
  for(const {d,at,kind} of plan.items){
    const notes=plan.notes(at+d.row.length);
    if(kind==="fn")lines.push("",...notes,functions.get(d.row[d.start+1])!);
    else if(!emitted){lines.push("",...notes,objectTS);emitted=true;}
    else lines.push(...notes);
  }
  return [...lines,...plan.notes(Infinity)].join("\n")+"\n";
}

export function collectingVisitor(tokens:Row,index:()=>RecordIndex){
  if(!tokens.includes("new_empty")||!tokens.includes("impl")||!tokens.includes("struct"))return;
  try{return collect(tokens,index());}
  catch(e){if(!(e instanceof SyntaxError))throw e;}
}

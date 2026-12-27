// Rust's type and value namespaces are separate. Import the parent module
// under its own JS name so a let binding can shadow the Rust module name.
import {implementationItems} from "./associated-impl-syntax";
import {collections} from "./collection-types";
import {indexedConstModel} from "./indexed-const";
import {sameBinding} from "./input-shapes";
import {functionHeader,outside,parts,type Row} from "./item-syntax";
import {typedIntegerText} from "./package-constants";
import {method} from "./receiver-types";
import {indent} from "./record-code";
import {typeName} from "./record-fields";
import {attributes,testProviderTokens,type RecordIndex,type RecordScope} from "./record-index";
import {shape} from "./record-repetitions";
import {groupEnd} from "./rust";
import {traversalContract} from "./traversal-contract";
import {forwardTraversal} from "./traversal-forward";
import {model,need} from "./traversal-model";
import {readDirective,type Directives,type ResolveUse} from "./use";

function literal(t:string,scalar="usize"){
  const n=typedIntegerText(t,scalar);
  need(n!==undefined,"invalid integer");
  return n;
}
function partition(tokens:Row){
  let i=0;
  const dir:Directives={uses:[],modules:[]},names=new Set<string>();
  const records:{name:string;result:Row;body:Row;test:boolean;before:Row}[]=[],header:Row=[];
  while(tokens[i]==="use"||tokens[i]?.startsWith("//")){
    if(tokens[i]==="use")i=readDirective(tokens,i,dir);else header.push(tokens[i++]);
  }
  const glob=dir.uses.find(u=>u.glob),named=dir.uses.find(u=>!u.glob);
  if(!glob||!named||dir.uses.length!==2||glob.vis||named.vis||named.extern||named.selfImport)return;
  const comments:Row=[];
  while(i<tokens.length){
    if(tokens[i].startsWith("//")){comments.push(tokens[i++]);continue;}
    const {attrs,end}=attributes(tokens,i),f=functionHeader(tokens,end);
    if(!f||f.generics.length||f.predicates.length||f.params.length||tokens[f.body]!=="{"||names.has(f.name)||f.name==="main")return;
    const test=attrs.length===1&&attrs[0].join("")==="test";
    if(test?f.result.length:attrs.length||!f.result.length)return;
    names.add(typeName(f.name));i=groupEnd(tokens,f.body);
    records.push({name:f.name,result:f.result,body:tokens.slice(f.body+1,i-1),test,before:comments.splice(0)});
  }
  const helpers=records.filter(r=>!r.test),tests=records.filter(r=>r.test);
  if(!helpers.length||!tests.length)return;
  return {glob,named,helpers,tests,header,comments,names};
}

function adapter(ctx:RecordIndex,owner:RecordScope,name:string){
  const decl=owner.source().items.get(name),f=decl&&method(decl);
  need(f&&f.predicates.length===1&&f.result[1]==="::"&&shape(f.predicates[0],"@g:@bound"),"unexpected adapter");
  const child=owner.child(f.result[0]);
  need(child,"missing traversal module");
  const tokens=testProviderTokens(child),plan=implementationItems(tokens,["fn","struct","impl","trait","enum"]);
  need(plan,"missing traversal implementation");
  const context=model(traversalContract({...ctx,scope:child},plan.groups.flat()),plan.items);
  const actual=ctx.load(child);
  need(actual?.includes("export type { "+[...context.contract.traits].join(", ")+" };"),"unavailable traversal types");
  const forward=forwardTraversal(ctx,context,owner);
  need(forward.names.has(name),"unavailable traversal adapter");
  return {forward,bound:f.predicates[0][2]};
}
function emit(tokens:Row,resolver:ResolveUse){
  const plan=partition(tokens);
  if(!plan||!resolver.recordIndex||!resolver.standardPrelude?.([],["assert_eq","vec","test","Vec","usize","u32"],[plan.glob]))return;
  const {glob,named,helpers,tests,header,comments}=plan,ctx=resolver.recordIndex(),{scope}=ctx;
  const type=typeName(helpers[0].result[0]),ns=typeName(named.local),record=scope.find([...glob.path,type]),module=scope.find(named.path);
  if(!module||module.kind!=="mod"||!sameBinding(scope.find([ns]),module)||
    !record||record.kind!=="struct"||!record.owner.local||!sameBinding(scope.find([type]),record))return;
  const owner=module.owner.child(module.name);
  need(owner,"missing parent module");
  const parsed=indexedConstModel(testProviderTokens(record.owner),record.owner);
  const {layout,routines,contracts,supported}=parsed;
  const actual=ctx.load(record.owner);
  need(actual&&layout.type===type&&ctx.testExport(record.owner,type,"export class "+type+"<"),"absent const provider");
  const bodies:Row=[],values=new Map<string,{scalar:string;mode:string}>(),imports=new Set<string>(),types=new Set([type]);
  let call:ReturnType<typeof adapter>|undefined,called="";
  for(const {name,result,body,before} of helpers){
    const f=shape(result,"@type<@scalar>",{type})??shape(result,"@type<@scalar,@value>",{type});
    need(f&&supported.has(f.scalar)&&scope.primitive(f.scalar),"invalid vector key");
    const mode=f.value??parsed.def,scalar=f.scalar;
    need(["true","false"].includes(mode),"invalid bool");
    const key=scalar==="usize"?"Usize":"U32";
    imports.add(scalar);imports.add(key);imports.add("List");
    values.set(name,{scalar,mode});
    const r=body.filter(t=>!t.startsWith("//"));
    need(r[0]===type&&r[1]==="::"&&r[3]==="("&&groupEnd(r,3)===r.length&&
      routines.some(m=>m.mode==="factory"&&m.fn.name===r[2])&&actual.includes("static "+r[2]+"<"),"invalid factory");
    const args=parts(r.slice(4,-1),true),pairs=args[1];
    need(args.length===2&&args[0].length===1&&pairs[0]==="vec"&&pairs[1]==="!"&&pairs[2]==="["&&groupEnd(pairs,2)===pairs.length,"unknown pair vector");
    const edges=parts(pairs.slice(3,-1),true).map(a=>{
      need(a[0]==="("&&groupEnd(a,0)===a.length,"expected pair");
      const items=parts(a.slice(1,-1));
      need(items.length===2&&items.every(v=>v.length===1),"invalid pair");
      return "["+items.map(v=>literal(v[0],scalar)).join(", ")+"]";
    });
    bodies.push(...before,"function "+name+"(): "+type+"<"+scalar+(f.value?", "+mode:"")+"> {",
      indent([...body.filter(t=>t.startsWith("//")),
        "return "+type+"."+r[2]+"("+literal(args[0][0])+", new List<["+scalar+", "+scalar+"]>(["+edges.join(", ")+"]), "+key+", "+mode+");"].join("\n")),"}","");
  }
  const main:Row=[];
  for(const {name,body,before} of tests){
    const env=new Map<string,{scalar:string;mode:string}>(),arrays=new Map<string,{scalar:string;depth:number}>(),lines:Row=[];
    let blocks=0;
    const push=(s:string)=>lines.push("    ".repeat(blocks)+s);
    for(let i=0;i<body.length;){
      if(body[i].startsWith("//")){push(body[i++]);continue;}
      const end=outside(body,";",i),r=body.slice(i,end);
      need(end<body.length,"expected statement");
      const make=shape(r,"let @id=@factory()");
      if(make){
        const id=typeName(make.id),v=values.get(make.factory);
        need(v&&!arrays.has(id)&&!plan.names.has(id),"invalid factory reference");
        if(env.has(id)){push("{");blocks++;}
        env.set(id,v);push("let "+id+" = "+make.factory+"();");
      }else if(r[0]==="let"){
        const open=r.indexOf("("),a=shape(r.slice(0,open),"let @id:Vec<_>=@ns::@call",{ns});
        need(a&&r.slice(open+1,open+2)[0]==="&"&&r[open+3]===","&&r.slice(open+5).join("")===").collect()","invalid traversal");
        const id=typeName(a.id),src=r[open+2],v=env.get(src),b=scope.find([ns,a.call]);
        need(v&&b?.kind==="fn"&&b.owner===owner&&!env.has(id)&&!values.has(id)&&(!called||called===a.call),"unknown traversal adapter");
        called=a.call;call??=adapter(ctx,owner,called);
        const {bound}=call;
        need(contracts.bindings.get(bound)?.owner===owner&&routines.some(m=>m.mode==="view"&&m.trait===bound&&
          (m.flag===layout.flag||m.flag===v.mode))&&actual.includes("export class "+bound+"<"),"unverified trait projection");
        need(arrays.get(id)?.depth!==blocks,"repeated result binding");
        imports.add("Vec");types.add(bound);arrays.set(id,{scalar:v.scalar,depth:blocks});
        push("let "+id+": Vec<"+v.scalar+"> = $"+ns+"."+called+"(new "+bound+"("+src+"), "+literal(r[open+4],v.scalar)+").collect();");
      }else{
        need(r[0]==="assert_eq"&&r[1]==="!"&&r[2]==="("&&groupEnd(r,2)===r.length,"unknown assertion");
        const args=parts(r.slice(3,-1),true),[left,right]=args;
        need(args.length===2,"bad assertion arity");
        let expression:string,expected:string;
        const v=env.get(left[0]);
        if(v){
          need(left[1]==="."&&left[3]==="("&&groupEnd(left,3)===left.length,"unknown method");
          const method=routines.find(m=>m.fn.name===left[2]&&["slice","count"].includes(m.mode)&&
            (m.flag===layout.flag||m.flag===v.mode));
          need(method,"inaccessible method");
          expression=left[0]+"."+left[2]+"(";
          if(method.mode==="count"){
            need(left.length===5&&right.length===1,"expected count");expected=literal(right[0]);
          }else{
            need(left.length===6&&right[0]==="&"&&right[1]==="[","expected slice");
            const close=groupEnd(right,1);
            need(close===right.length||shape(right.slice(close),"as &[@scalar]",{scalar:v.scalar}),"unknown slice cast");
            expression+=literal(left[4],v.scalar);expected=array(right.slice(2,close-1),v.scalar);
          }
          expression+=method.mode==="count"?")":").toArray()";
        }else{
          need(left.length===1&&arrays.has(left[0])&&right[0]==="vec"&&right[1]==="!"&&right[2]==="["&&groupEnd(right,2)===right.length,"invalid result comparison");
          expression=left[0];expected=array(right.slice(3,-1),arrays.get(left[0])!.scalar);
        }
        push("assert_eq("+expression+", "+expected+");");
      }
      i=end+1;
    }
    while(blocks>0){blocks--;push("}");}
    bodies.push(...before,"export function "+name+"() {",indent(lines.join("\n")),"}","");
    main.push(name+"();");
  }
  need(call,"no traversal adapter");
  call.forward.publish();
  return [...header,"import { "+[...types].join(", ")+" } from "+JSON.stringify(ctx.relative(record.owner))+";",
    "import * as $"+ns+" from "+JSON.stringify(call.forward.path)+";",
    "import { "+[...imports,"checkIndexed as assert_eq"].join(", ")+" } from "+JSON.stringify(collections)+";","",
    ...bodies,...comments,"if (import.meta.main) {",indent(main.join("\n")),"}",""].join("\n");
}
function array(row:Row,scalar:string){
  return "["+parts(row,true).map(a=>{
    need(a.length===1,"expected integer vector");return literal(a[0],scalar);
  }).join(", ")+"]";
}
export function indexedConstTests(tokens:Row,resolver:ResolveUse){
  if(!tokens.includes("collect")||!tokens.includes("vec"))return;
  try{return emit(tokens,resolver);}catch(e){if(!(e instanceof SyntaxError))throw e;}
}

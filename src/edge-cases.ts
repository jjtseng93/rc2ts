// Scalar graph examples, including a local extension method, tuple loops,
// shadowing by a frozen value, optional answers and ordered vector equality.
import {implementationItems} from "./associated-impl-syntax";
import {relationProvider} from "./edge-tables";
import {distinct} from "./expansion-bridge";
import {parts} from "./fragment";
import {sameBinding} from "./input-shapes";
import type {Row} from "./item-syntax";
import {MethodSyntax} from "./method-syntax";
import {indent,stringToken} from "./record-code";
import {typeName} from "./record-fields";
import {requireShape,shape,type Capture} from "./record-repetitions";
import {need} from "./traversal-model";
import type {ResolveUse} from "./use";

function example(row:Row,a:Capture,reserved:Row){
  const c=new MethodSyntax(row),code:Row=[],pairs=new Set<string>(),vars=new Map<string,string>();
  const names=[...reserved];
  let key="",builder="",frozen="";
  function literal(token:string){
    const text=stringToken(token);
    const type=text!==undefined?"string":"number";
    need(type==="string"||/^(?:0|[1-9]\d*)$/.test(token)&&Number(token)<=0x7fff_ffff,"unsupported node");
    if(!key)key=type;
    need(key===type,"heterogeneous graph");
    return text===undefined?token:JSON.stringify(text);
  }
  function query(x:MethodSyntax):[string,string]{
    x.need(frozen,".");const op=x.take(),args=parts(x.group("(")).map(r=>{
      need(r.length===1,"key literal");return literal(r[0]);
    });
    const result=frozen+"."+op+"("+args.join(", ")+")";
    if(op===a.extension&&args.length===1)return ["option",op+"("+frozen+", "+args[0]+")"];
    if(args.length===2){
      if(op===a.view_contains)return ["bool",result];
      if(op===a.view_minimal_upper_bounds)return ["list",result];
      if(op===a.view_postdom_upper_bound)return ["option",result];
    }
    if(args.length===1){
      if(op===a.view_reachable_from||op===a.view_parents)return ["list",result];
      if(op===a.view_minimal_scc_representative)return ["key",result];
    }
    throw SyntaxError("unknown graph query "+op);
  }
  function read(row:Row):[string,string]{
    const x=new MethodSyntax(row);
    if(x.accept("!")){
      const [type,v]=read(x.rest());need(type==="bool","boolean query");return ["bool","!"+v];
    }
    if(x.peek()===frozen){
      const q=query(x);
      if(q[0]==="list"&&x.accept(".","is_empty","(",")")){
        x.done();return ["bool","("+q[1]+".length === 0)"];
      }
      x.done();return q;
    }
    if(x.accept("vec","!")){
      const lst=parts(x.group("[")).map(r=>{need(r.length===1,"graph key");return literal(r[0]);});
      x.done();return ["list","["+lst.join(", ")+"]"];
    }
    if(x.accept("Some","(")){const v=literal(x.take());x.need(")");x.done();return ["option","Some("+v+")"];}
    const id=x.take();x.done();
    if(id==="None")return ["option","None"];
    if(vars.has(id))return [vars.get(id)!,id];
    return ["key",literal(id)];
  }
  let init=-1;
  while(c.peek()){
    if(c.accept("let","mut")){
      need(!builder,"duplicate builder");
      const id=c.take();builder=id+"_";names.push(builder);
      c.need("=",a.TransitiveRelationBuilder,"::","default","(",")",";");
      init=code.length;code.push("");continue;
    }
    if(c.accept("let")){
      const id=c.take();names.push(id);c.need("=");
      if(c.accept("vec","!")){
        const data=parts(c.group("[")).map(r=>{
          const p=new MethodSyntax(r);p.need("(");const l=literal(p.take());p.need(",");const h=literal(p.take());
          p.need(")");p.done();return "["+l+", "+h+"]";
        });
        need(data.length,"empty pair list");pairs.add(id);code.push("const "+id+" = ["+data.join(", ")+"];");
      }else if(!frozen){
        need(builder===id+"_","frozen binding");
        c.need(id,".",a.build_freeze,"(",")");
        frozen=id;code.push("let "+id+" = "+builder+"."+a.build_freeze+"();");
      }else{
        const [t,v]=query(c);
        vars.set(id,t);code.push("let "+id+" = "+v+";");
      }
    }else if(c.accept("for","(")){
      const x=c.take();c.need(",");const y=c.take();c.need(")","in");const list=c.take();
      need(builder&&!frozen&&pairs.delete(list),"unknown pair list");
      distinct([x,y,builder]);
      c.need("{",builder.slice(0,-1),".",a.build_add,"(",x,",",y,")",";","}");
      code.push("for (let ["+x+", "+y+"] of "+list+") {",indent(builder+"."+a.build_add+"("+x+", "+y+");"),"}");continue;
    }else if(!frozen){
      need(builder,"not initialized");
      c.need(builder.slice(0,-1),".",a.build_add,"(");const x=literal(c.take());c.need(",");const y=literal(c.take());c.need(")");
      code.push(builder+"."+a.build_add+"("+x+", "+y+");");
    }else{
      const op=c.take();c.need("!");
      const args=parts(c.group("(")).map(read);
      need(op==="assert"&&args.length===1&&args[0][0]==="bool"||op==="assert_eq"&&args.length===2&&args[0][0]===args[1][0],"graph assertion");
      code.push(op+"("+args.map(v=>v[1]).join(", ")+");");
    }
    c.need(";");
  }
  need(key&&builder&&frozen,"unfinished builder");
  distinct(names);
  code[init]="let "+builder+" = "+a.TransitiveRelationBuilder+".default<"+key+">();";
  return code.join("\n");
}
export function edgeCases(tokens:Row,resolve:ResolveUse){
  if(!resolve.recordIndex||!["impl","super","test","assert_eq","default","Hash","Copy","Option"].every(k=>tokens.includes(k)))return;
  const plan=implementationItems(tokens,["impl","fn"]);
  if(!plan||plan.items[0].kind!=="impl")return;
  const uses=plan.groups.flat();
  if(uses.length!==1||!uses[0].glob||uses[0].path.join("::")!=="super")return;
  const ctx=resolve.recordIndex(),s=ctx.scope,parent=s.parent?.();
  const id=tokens[tokens.indexOf("default")-2],b=s.find([id]);
  if(!b||!parent||b.owner!==parent||b.kind!=="struct"||!sameBinding(s.find(["super",id]),b)||
    !parent.source().items.get(id)?.row.includes("FxIndexSet"))return;
  const {a,path,api}=relationProvider(ctx,b);
  const relation=parent.find([a.TransitiveRelation]); need(relation,"missing frozen record");
  need(resolve.standardPrelude?.([],["test","assert","assert_eq","vec","Some","None","Option","Eq","Copy"],uses)&&
    s.find(["Hash"])?.external==="core::hash::Hash"&&sameBinding(s.find([a.TransitiveRelation]),relation),"graph test prelude");
  const [ext,...items]=plan.items;
  requireShape(ext.d.row,`impl<T:Eq+Hash+Copy> @TransitiveRelation<T>{
    fn @extension(&self,@x:T)->Option<T>{self.@view_mutual_immediate_postdominator(self.@view_parents(@x))}
  }`,a);
  distinct([a.x,"self"]);
  need(!Object.keys(a).some(k=>(k.startsWith("view_")||k.startsWith("build_"))&&a[k]===a.extension),"shadowed graph query");
  const reserved=[id,a.extension,"Deref","Some","None","Option","assert","assert_eq","RangeStorage"];
  const tests:Row=[],out=[
    "import { "+id+" } from "+JSON.stringify(path),
    "import { Deref, Some, None, Option } from "+JSON.stringify(api),
    'import * as RangeStorage from "@rc2ts/collections/range";',
    'const { assert, assert_eq } = RangeStorage',"",...plan.notes(ext.at+ext.d.row.length),
    `function ${a.extension}<T>(self:Deref<T>, ${a.x}:T): Option<T> {`,
    `    return self.${a.view_mutual_immediate_postdominator}(self.${a.view_parents}(${a.x}))`,"}",""
  ];
  for(const {d,at} of items){
    need(!d.vis&&d.attrs.length===1&&shape(d.attrs[0],"test"),"graph test");
    const c=new MethodSyntax(d.row.slice(d.start));c.need("fn");const name=typeName(c.take());c.need("(",")");
    tests.push(name);
    out.push(...plan.notes(at+d.row.length),"export function "+name+"() {",indent(example(c.group("{"),a,reserved)),"}","");
    c.done();
  }
  distinct([...reserved,...tests]);
  return [...out,...plan.notes(Infinity),"if (import.meta.main) {",...tests.map(k=>"    "+k+"();"),"}",""].join("\n");
}

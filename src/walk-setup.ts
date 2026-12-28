import {binding} from "./flow-bindings";
import {sameBinding} from "./input-shapes";
import {indexedStorage} from "./indexed-schema";
import {parts,type Row} from "./item-syntax";
import {expandImports,importRules} from "./macro-imports";
import {decl} from "./receiver-types";
import type {RecordBinding,RecordIndex} from "./record-index";
import {shape,requireShape,type Capture} from "./record-repetitions";
import {groupEnd,itemEnd} from "./rust";
import {need} from "./traversal-model";
import {publicField,remember} from "./visitor-body";
import {visitorSchema} from "./visitor-schema";
import {forParts,statements} from "./visitor-syntax";
import {visitorMethods} from "./visitor-trait";
import {unit} from "./walk-types";
import {recordWalker} from "./visitor-walker";

// Expand only the macros visible at the trait invocation, with inner
// macro_rules declarations restricted to their defining block.
export function expand(body:Row,defs:Map<string,Row>,depth=0):Row{
  need(depth<32,"recursive traversal macro");
  const out:Row=[];
  for(let i=0;i<body.length;){
    if(body[i]==="macro_rules"&&body[i+1]==="!"&&body[i+3]==="{"){
      const end=groupEnd(body,i+3);
      need(itemEnd(body,i)===end,"invalid local macro");
      defs.set(body[i+2],body.slice(i+4,end-1));i=end;
    }else if(body[i+1]==="!"&&body[i+2]==="("&&defs.has(body[i])){
      const end=groupEnd(body,i+2),args=body.slice(i+3,end-1);
      const next=expandImports(importRules(defs.get(body[i])!,true),args);
      need(next,"unhandled traversal macro");
      out.push(...expand(next,new Map(defs),depth+1));i=end;
    }else if(body[i]==="{"){
      const end=groupEnd(body,i);
      out.push("{",...expand(body.slice(i+1,end-1),new Map(defs),depth+1),"}");i=end;
    }else out.push(body[i++]);
  }
  return out;
}
export function setup(ctx:RecordIndex,trait:RecordBinding,a:Capture,callbackScope=ctx.scope){
  const {items,head,life,visible}=visitorMethods(trait),body=binding(ctx.scope,a.bodyType,"struct"),root=body.owner;
  const start=items.get(a.entry),cb=items.get(a.local);
  need(start?.body&&start.params.length===1&&cb?.params.length===3,"unverified visitor entry");
  need(cb.receiver==="mut"&&!cb.generics.length&&!cb.predicates.length&&!cb.result.length,"invalid visitor callback");
  for(const [i,key] of ["index","context","location"].entries()){
    const t=cb.params[i].type;
    need(t.length===1&&t[0]===a[key]&&sameBinding(trait.owner.find(t),binding(callbackScope,a[key],i===1?"enum":"struct")),"unexpected callback input");
  }
  need(sameBinding(trait.owner.find([a.bodyType]),body),"shadowed traversal input");
  remember(a,"life",life);
  requireShape(start.params[0].type,"&@bodyType<'@life>",a);
  const route=shape(start.body,"self.@forward(@p);",{p:start.params[0].name}),via=route&&items.get(route.forward);
  need(via?.body&&via.params.length===1,"unexpected traversal forwarder");
  const input=via.params[0].name;
  const expanded=expand(via.body,new Map(visible));
  for(const stmt of statements(expanded)){
    if(stmt.kind!=="for")continue;
    const {value,pattern}=forParts(stmt.head),name=shape(pattern,"@id");
    if(!name)continue;
    const list=shape(value,"&@input.@field",{input});
    if(list){
      const field=publicField(body,list.field);
      if(field.type[0]!=="Vec")continue;
      requireShape(field.type,"Vec<@record<'@life>>",a);
      remember(a,"sequence",list.field);
      const selected=shape(stmt.block!,"self.@visit(@id);",name);
      need(selected,"invalid debug traversal");
      remember(a,"recordEntry",selected.visit);
    }
    const indexed=shape(value,"@input.@field.indices()",{input});
    if(indexed){
      const field=publicField(body,indexed.field);
      requireShape(field.type,"@vector<@index,@localDecl<'@life>>",a);
      remember(a,"declarations",indexed.field);
    }
  }
  need(a.sequence&&a.recordEntry&&a.declarations,"missing traversal inputs");
  const idx=binding(root,a.index,"struct"),vector=binding(root,a.vector,"struct");
  need(idx.indexType&&indexedStorage(vector,binding(vector.owner,"Idx","trait")).has("usize"),"invalid indexed traversal");
  const schema=visitorSchema(root,trait.owner,a.bodyType),projected={...a,entry:a.recordEntry};
  const base=recordWalker(trait,projected,schema,([name,k])=>unit(binding(trait.owner,name,"enum"),k),true);
  Object.assign(a,projected,{entry:start.name});

  const location=binding(root,a.location,"struct");
  need(decl(location).attrs.some(attr=>attr[0]==="derive"&&parts(attr.slice(2,-1)).some(p=>p.join("")==="Ord")),"missing Ord");
  return {a,trait,body,root,base,items,head,life,schema,expanded,forward:via.name};
}
export type Walk=ReturnType<typeof setup>;

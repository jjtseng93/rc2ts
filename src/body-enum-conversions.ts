// An imported unit enum may have an executable scalar conversion in the
// shared receiver graph. Never attach a receiver method to a JS number.
import {ReceiverGraph} from "./receiver-contract";
import {enumFactories} from "./receiver-units";
import {id,implementations} from "./receiver-inputs";
import {members} from "./receiver-types";
import {readDirective,type Directives} from "./use";
import {checkSimilarity} from "./similarity";
import {ensure} from "./body-inputs";
import {copy} from "./body-inference";
import {sameBinding} from "./input-shapes";
import {ident,plain,value,type Term,type Value} from "./body-values";
import type {RecordBinding,RecordIndex} from "./record-index";
import type {StandardBindings} from "./body-standard-bindings";

const concrete=Symbol("scalar conversion");
type Scalar=Term&{[concrete]?:ReadonlySet<string>};

function* roots(binding:RecordBinding,target:RecordBinding){
  const {owner,name}=binding,plan:Directives={uses:[],modules:[]};
  for(const row of owner.source().uses)if(readDirective(row,0,plan)!==row.length)return;
  for(const use of plan.uses){
    if(use.glob||!use.vis)continue;
    const input=owner.find(use.path);
    if(!input?.owner.local||input.kind!=="struct"||input.owner===owner)continue;
    if(sameBinding(input.owner.find([name]),binding)&&sameBinding(input.owner.find([target.name]),target))
      yield input;
  }
}

function candidate(binding:RecordBinding,key:string){
  for(const {row,open,trait} of implementations(binding)){
    if(trait.length||open!==2)continue;
    for(const item of members(row,open)){
      const f=item.row.slice(item.start);
      if(item.vis==="pub"&&f[0]==="fn"&&f[1]===key&&f.slice(2,6).join("")==="(self)->"&&
         f.slice(7,15).join("")==="{use"+binding.name+"::*;matchself")return true;
    }
  }
  return false;
}

function projection(ctx:RecordIndex,b:RecordBinding,key:string,target:RecordBinding,variants:string[]){
  for(const root of roots(b,target)){
    let graph:ReceiverGraph;
    try{graph=new ReceiverGraph({...ctx,scope:root.owner},root);}
    catch(error){
      if(!(error instanceof SyntaxError))throw error;
      continue;
    }
    const table=graph.factories.enums.tables.get(id(b)),part=graph.sections.get(b.owner);
    const cls=graph.classes.get(b.owner)?.get(target.name);
    if(!cls||!part||part.imports.size||table?.mode!=="unit"||
       !sameBinding(table.methods?.get(key)?.binding,target))continue;
    ensure([...table.cases.keys()].join(" ")===variants.join(" "),"conflicting enum discriminants "+b.name);
    const operation=enumFactories(graph,b,table.cases,key);
    ensure(operation.methods.has(key),"missing enum conversion "+key);
    checkSimilarity(id(b)+"::"+key,operation.source,operation.ts);
    const {source,ts}=part.output();
    checkSimilarity(part.spec,source,ts);
    const methods=new Set<string>();
    for(const [k,item] of cls.methods)if(item.instance&&item.type==="u64"&&!item.params.length&&!item.context)
      methods.add(k);
    return {scope:b.owner,spec:part.spec,key:part.key,name:b.name+"_"+key,methods,ts};
  }
}

export class EnumConversions{
  private readonly classes=new Map<string,string>();
  private readonly imports=new Map<string,NonNullable<ReturnType<typeof projection>>&{local:string}>();
  constructor(private readonly space:StandardBindings){}
  method(input:Value,key:string,arity:number,names:ReadonlySet<string>){
    const {type:t,ts}=input,{binding:b}=t;
    const methods=(t as Scalar)[concrete];
    if(methods){
      ensure(!arity&&methods.has(key),"unverified scalar method "+key);
      const op=this.space.infer.method(t,key,{static:false,strict:true});
      ensure(op&&!op.trait&&op.owner===b?.owner&&op.fn.receiver?.kind==="owned"&&!op.args.length&&
        !op.result.borrow&&!op.result.binding&&op.result.name==="u64","unsupported scalar result "+key);
      return value(op.result,ts+"."+key+"()");
    }
    if(arity||t.pointee||t.args.length||!b?.owner.local||b.owner===this.space.ctx.scope||t.def?.kind!=="enum"||b.expanded||
       t.def.cases.some(c=>c.form!=="unit"||c.discriminant)||!candidate(b,key))return;
    const op=this.space.infer.method(t,key,{static:false,strict:true}),target=op?.result.binding;
    if(!op||!target||op.trait||op.owner!==b.owner||op.fn.receiver?.kind!=="owned"||op.args.length||
       op.result.borrow||op.result.args.length||target.owner!==b.owner||target.kind!=="struct")return;
    ensure(copy(plain(t))&&copy(op.result),"non-Copy scalar conversion");
    const code=id(b)+"::"+key;
    let existing=this.imports.get(code);
    if(!existing){
      // A field may be supplied through a borrowed input without the
      // enum itself being in scope. Keep its original receiver contract.
      const imported=this.space.recordCases(t);
      const alias=imported?undefined:[t.name,...this.space.sources.keys()].find(k=>sameBinding(this.space.ctx.scope.find([k]),b));
      if(!imported&&!alias)return;
      const item=projection(this.space.ctx,b,key,target,t.def.cases.map(c=>c.name));
      ensure(item,"unavailable scalar conversion "+code);
      if(alias)ensure(this.space.inputVariant(t,[alias,t.def.cases[0].name]),"unverified scalar receiver "+t.name);
      const classKey=id(target),known=this.classes.get(classKey);
      if(!known){
        this.space.providedStatic(target,()=>item.spec);
        this.classes.set(classKey,item.spec);
      }else ensure(known===item.spec,"ambiguous scalar class "+classKey);
      let local=ident(item.name);
      while(this.space.used.has(local)||names.has(local)||this.space.helpers.has(local))local="$"+local;
      this.space.used.add(local);
      this.imports.set(code,existing={...item,local});
    }
    ensure(!names.has(existing.local),"shadowed scalar conversion "+key);
    const result:Scalar={...op.result,[concrete]:existing.methods};
    return value(result,existing.local+"("+ts+")");
  }
  publish(){
    return [...this.imports.values()].map(({scope,key,ts,spec,name,local})=>{
      const path=this.space.ctx.provide(scope,key,ts,spec);
      return "import { "+name+(local===name?"":" as "+local)+" } from "+JSON.stringify(path)+";";
    });
  }
}

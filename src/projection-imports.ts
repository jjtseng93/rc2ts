// Preserve every named use and namespace in a type projection. Check the
// original route too: a different Rust item can shadow a reexport.
import type {Row} from "./item-syntax";
import {typeName} from "./record-fields";
import type {RecordScope,RecordBinding,RecordIndex} from "./record-index";
import type {Imports} from "./record-code";
import {projectionUses} from "./record-projection";
import {readDirective,type Directives,type Use} from "./use";

export class ProjectionImports {
  private routes=new Map<string,Use[]>();
  private selected=new Map<string,string>();
  private use:Imports=new Map();
  private entries=new Map<string,{spec:string;id:string;namespace:boolean}>();
  constructor(private ctx:RecordIndex,private scope:RecordScope){
    for(const row of scope.source().uses){
      const directives:Directives={uses:[],modules:[]};
      if(readDirective(row,0,directives)!==row.length)continue;
      for(const u of directives.uses){
        if(u.glob||u.local==="_")continue;
        this.routes.set(u.local,[...this.routes.get(u.local)??[],u]);
      }
    }
  }
  add(local:string,spec:string,id=local,namespace=false){
    const previous=this.entries.get(local);
    if(previous&&(previous.spec!==spec||previous.id!==id||previous.namespace!==namespace))
      throw SyntaxError("conflicting imports for "+local);
    this.entries.set(local,{spec,id,namespace});
    return local;
  }
  compat=(name:string)=>this.add(name,"@rc2ts/compat");
  path(path:Row,b:RecordBinding,provider?:{spec:string;name?:string}){
    const [first]=path;
    const choices=this.routes.get(first);
    const matches=choices?.filter(u=>{
      const actual=this.scope.find([...u.path,...path.slice(1)]);
      return actual&&actual.owner===b.owner&&actual.name===b.name&&actual.kind===b.kind;
    });
    if(choices&&matches?.length!==1)throw SyntaxError("ambiguous projection import "+first);
    const route=matches?.[0];
    const qualified=route&&path.length===2;
    if(path.length>1&&!qualified)throw SyntaxError("unsupported type route "+path.join("::"));
    const full=route?[...route.path,...path.slice(1)]:path;
    const actual=this.scope.find(full);
    if(!actual||actual.owner!==b.owner||actual.name!==b.name||actual.kind!==b.kind)
      throw SyntaxError("rebound import "+full.join("::"));
    const spec=provider?.spec??this.ctx.typeImport(this.scope,full,true);
    const local=typeName(first);
    if(route){
      this.use.set(first,{id:first,value:false});
      this.selected.set(first,route.path.join("::"));
    }
    this.add(local,spec,qualified?"*":provider?.name??typeName(full.at(-1)!),qualified);
    return qualified?local+"."+typeName(path[1]):local;
  }
  render(){
    const {lines,order}=projectionUses(this.scope,this.use,u=>this.selected.get(u.local)===u.path.join("::"));
    const specifiers=new Map<string,string[]>();
    for(const name of new Set([...order,...this.entries.keys()])){
      const e=this.entries.get(name);
      if(!e)continue;
      if(e.namespace){
        specifiers.set("*"+name,[`import * as ${name} from ${JSON.stringify(e.spec)};`]);
      }else{
        const slot=e.id===name?name:e.id+" as "+name;
        specifiers.set(e.spec,[...specifiers.get(e.spec)??[],slot]);
      }
    }
    const code=[...specifiers].map(([spec,names])=>spec.startsWith("*")?names[0]:
      "import { "+names.join(", ")+" } from "+JSON.stringify(spec)+";");
    return {lines,code};
  }
}

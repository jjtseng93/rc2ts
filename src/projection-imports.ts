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
  private globs=new Map<string,{use:Use;names:Set<string>}>();
  private forward=new Map<string,boolean>();
  private use:Imports=new Map();
  private entries=new Map<string,{spec:string;id:string;namespace:boolean}>();
  constructor(private ctx:RecordIndex,private scope:RecordScope){
    for(const row of scope.source().uses){
      const directives:Directives={uses:[],modules:[]};
      if(readDirective(row,0,directives)!==row.length)continue;
      for(const u of directives.uses){
        if(u.glob&&directives.uses.length===1)this.globs.set(u.path.join("::"),{use:u,names:new Set()});
        if(u.glob||u.local==="_")continue;
        this.routes.set(u.local,[...this.routes.get(u.local)??[],u]);
      }
    }
  }
  has(local:string){return this.entries.has(local);}
  add(local:string,spec:string,id=local,namespace=false){
    const previous=this.entries.get(local);
    if(previous&&(previous.spec!==spec||previous.id!==id||previous.namespace!==namespace))
      throw SyntaxError("conflicting imports for "+local);
    this.entries.set(local,{spec,id,namespace});
    return local;
  }
  compat=(name:string)=>this.add(name,"@rc2ts/compat");
  route(local:string){
    const choices=this.routes.get(local);
    if(choices?.length!==1)throw SyntaxError("ambiguous or missing named import "+local);
    return choices[0].path;
  }
  macro(local:string,spec:string){
    const route=this.route(local);
    const found=this.scope.macro(route),actual=this.scope.macro([local]);
    if(!found||!actual||found.owner!==actual.owner||found.name!==actual.name)
      throw SyntaxError("unverified macro source "+local);
    this.use.set(local,{id:local,value:true});
    this.selected.set(local,route.join("::"));
    return this.add(local,spec,found.name);
  }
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
  // A field may be supplied by a private or public glob. Keep just the
  // selected name, after checking the module and the resulting binding.
  field(path:Row,b:RecordBinding,provider?:{spec:string;name?:string}){
    const [name]=path;
    if(this.routes.has(name)||path.length!==1||b.owner===this.scope)
      return this.path(path,b,provider);
    const routes=[...this.globs.values()].filter(({use})=>{
      const module=this.scope.find(use.path);
      if(module?.kind!=="mod"||module.owner.child(module.name)!==b.owner)return false;
      const found=this.scope.find([...use.path,name]);
      return found?.owner===b.owner&&found.name===b.name&&found.kind===b.kind;
    });
    if(routes.length!==1)throw SyntaxError("unverified wildcard input "+name);
    const [route]=routes;
    route.names.add(name);
    const spec=provider?.spec??this.ctx.typeImport(this.scope,[...route.use.path,name],true);
    return this.add(name,spec,provider?.name??b.name);
  }
  glob(name:string,b:RecordBinding,reexport?:boolean){
    const matches=[...this.globs.values()].filter(({use})=>{
      if(use.vis!=="pub")return false;
      const path=use.path[0]==="self"?use.path.slice(1):use.path;
      if(path.length!==1||this.scope.child(path[0])!==b.owner)return false;
      const found=this.scope.find([...use.path,name]);
      return found&&found.owner===b.owner&&found.name===b.name&&found.kind===b.kind;
    });
    if(matches.length!==1||this.routes.has(name))throw SyntaxError("unverified wildcard export "+name);
    matches[0].names.add(name);
    if(reexport!==undefined)this.forward.set(name,reexport);
  }
  render(){
    const {lines,order}=projectionUses(this.scope,this.use,u=>this.selected.get(u.local)===u.path.join("::"),
      u=>[...this.globs.get(u.path.join("::"))?.names??[]]);
    const specifiers=new Map<string,string[]>();
    for(const name of new Set([...order,...this.entries.keys()])){
      const e=this.entries.get(name);
      if(!e)continue;
      if(e.namespace){
        specifiers.set("*"+name,[`import * as ${name} from ${JSON.stringify(e.spec)};`]);
      }else{
        const slot=e.id===name?name:e.id+" as "+name;
        const key=(this.forward.has(name)?"+":"")+e.spec;
        specifiers.set(key,[...specifiers.get(key)??[],(this.forward.get(name)===false?"type ":"")+slot]);
      }
    }
    const code=[...specifiers].map(([spec,names])=>spec.startsWith("*")?names[0]:
      (spec.startsWith("+")?"export":"import")+" { "+names.join(", ")+" } from "+JSON.stringify(spec.replace(/^\+/,""))+";");
    return {lines,code};
  }
}

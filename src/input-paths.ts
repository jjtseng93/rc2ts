// The Rust spelling of a source parameter matters: it may be a named
// import, a module alias, or a generic bound. Validate both the spelling
// and the original route before writing a type-only reexport.
import {type Row,parametersAt} from "./item-syntax";
import {pathAt,typeName} from "./record-fields";
import {id} from "./receiver-inputs";
import {type Type,types} from "./receiver-types";
import {type RecordBinding,type RecordIndex} from "./record-index";
import {type Use} from "./use";
import {sameBinding} from "./input-shapes";
import {supplied} from "./input-contracts";
import {flowSpecifier} from "./byte-scans";

type Resolved={spec?:string;binding?:RecordBinding;id:string};
export class InputPaths{
  private routes=new Map<string,Use>();
  private stars=new Map<Use,Map<string,Use>>();
  private selected=new Map<string,Resolved>();
  private external=new Map<string,{path:Row;b:RecordBinding;namespace:boolean|"module"}>();
  private local=new Map<string,string>();
  readonly runtime=new Set<string>();
  constructor(private ctx:RecordIndex,private groups:Use[][]){
    for(const group of groups)for(const u of group){
      if(u.glob&&!u.vis&&!u.extern){
        this.stars.set(u,new Map());
        continue;
      }
      typeName(u.local);
      if(this.routes.has(u.local)||u.vis||u.extern)throw SyntaxError("unsupported receiver import "+u.local);
      this.routes.set(u.local,u);
    }
  }
  // A glob contributes only unshadowed names. Check resolution twice:
  // at the call site and through the module that supplies the glob.
  private find(name:string,b:RecordBinding){
    const direct=this.routes.get(name);
    if(direct)return direct;
    const sources=[...this.stars].filter(([u])=>sameBinding(this.ctx.scope.find([...u.path,name]),b));
    if(sources.length!==1)return;
    const [u,names]=sources[0],route={...u,path:[...u.path,name],local:name,glob:false};
    names.set(name,route);
    this.routes.set(name,route);
    return route;
  }
  private use(path:Row,b:RecordBinding){
    const [first]=path,route=this.find(first,b);
    const namespace=path.length===2;
    if(!route||!namespace&&(path.length!==1||route.selfImport))throw SyntaxError("missing input import "+path.join("::"));
    // A named child module is imported from its parent. A crate alias
    // and an explicit self binding refer to the module itself.
    const module=namespace&&!route.selfImport&&route.path.length>1;
    const full=[...route.path,...path.slice(1)],scope=this.ctx.scope;
    if(!sameBinding(scope.find(path),b)||!sameBinding(scope.find(full),b)||full.at(-1)!==b.name)
      throw SyntaxError("rebound input "+full.join("::"));
    const last=module?route.path.at(-1)!:namespace?"self":b.name;
    if(["crate","self","super"].includes(full[0])){
      if(namespace)throw SyntaxError("unsupported local namespace");
      const spec="type:"+id(b)+"::@input";
      if(this.local.has(b.name)&&this.local.get(b.name)!==spec)throw SyntaxError("ambiguous local input "+b.name);
      this.local.set(b.name,spec);
      this.selected.set(first,{id:last,binding:b});
    }else{
      const spec=full.slice(0,module?-2:-1).join("/");
      this.external.set(first+"="+full.join("::"),{path:full,b,namespace:module?"module":namespace});
      this.selected.set(first,{id:last,binding:b,spec});
    }
    return path.map(typeName).join(".");
  }
  bound=(b:RecordBinding)=>{
    const entries=[...this.routes.values()].filter(u=>!u.selfImport&&sameBinding(this.ctx.scope.find(u.path),b));
    if(!entries.length&&this.stars.size)return this.use([b.name],b);
    if(entries.length!==1)throw SyntaxError("unknown or ambiguous bound "+b.name);
    return this.use([entries[0].local],b);
  };
  type(row:Row,t:Type):string{
    if(row[0]==="&"){
      let i=row[1]==="'"?3:1;
      if(row[i]==="mut")i++;
      return this.type(row.slice(i),t);
    }
    if(!t.binding){
      if(t.name==="[]")return "ReadonlyArray<"+this.type(row.slice(1,-1),t.args[0])+">";
      if(t.name==="Vec<>")return "Array<"+this.type(parametersAt(row,1).params[0],t.args[0])+">";
      if(t.name==="impl Iterator")throw SyntaxError("expected an external iterator");
      if(t.name==="Option"){
        const g=parametersAt(row,1),item=t.args[0];
        if(g.end!==row.length||g.params.length!==1||!item||!item.binding&&item.name==="Option")
          throw SyntaxError("unhandled optional input");
        return this.type(g.params[0],item)+" | null";
      }
      return supplied(t,this.bound);
    }
    const p=pathAt(row),g=parametersAt(row,p.end),name=this.use(p.path,t.binding);
    if(g.end!==row.length||g.params.length>t.args.length)throw SyntaxError("invalid input type arguments");
    return name+types(g.params.map((a,i)=>this.type(a,t.args[i])));
  }
  instrument(local:string){
    const route=this.routes.get(local),scope=this.ctx.scope,m=scope.macro([local]);
    if(route?.path.join("::")!=="tracing::instrument"||!m||m.name!=="instrument"||
        m.owner.id!=="tracing_attributes"||m.owner.local||scope.macro(route.path)?.owner!==m.owner)
      throw SyntaxError("unverified tracing attribute");
    this.selected.set(local,{id:"instrument",spec:flowSpecifier});
    return local;
  }
  render(){
    if(this.selected.size!==this.routes.size||[...this.stars.values()].some(m=>!m.size))
      throw SyntaxError("unused input imports");
    for(const {path,b,namespace} of this.external.values())this.ctx.contractExport(path,b,namespace);
    const local=this.local.size?this.ctx.inputs(this.ctx.scope,[...this.local]
      .map(([name,spec])=>"export type { "+name+" } from "+JSON.stringify(spec)+";\n").join("")):undefined;
    const lines:string[]=[];
    for(const group of this.stars.size?[this.groups.flat()]:this.groups){
      const modules=new Map<string,string[]>();
      for(const u of group.flatMap(u=>u.glob?[...this.stars.get(u)!.values()]:[u])){
        const entry=this.selected.get(u.local)!,name=entry.id===u.local?u.local:entry.id+" as "+u.local;
        const spec=entry.spec??local;
        if(!spec)throw SyntaxError("missing input source "+name);
        modules.set(spec,[...modules.get(spec)??[],name]);
      }
      for(const [spec,names] of modules)
        lines.push("import { "+names.join(", ")+" } from "+JSON.stringify(spec)+";");
    }
    if(this.runtime.size)lines.push("import { "+[...this.runtime].join(", ")+" } from "+JSON.stringify(flowSpecifier)+";");
    return lines;
  }
}

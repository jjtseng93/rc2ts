// A qualified name can expose just a set of input types, or actual
// executable exports. Keep the two separate until both the original
// spelling and the local alias have resolved to the same Rust definition.
import {ensure} from "./body-inputs";
import {ident} from "./body-values";
import {sameBinding} from "./input-shapes";
import {indent} from "./record-code";
import type {RecordBinding,RecordScope} from "./record-index";
import type {Use} from "./use";
import type {Row} from "./item-syntax";

class Branch{
  readonly fields=new Map<string,string>();
  readonly children=new Map<string,Branch>();
  constructor(readonly name:string){}
  add(path:Row,canonical:string){
    let node:Branch=this;
    for(const part of path.slice(1,-1)){
      const name=ident(part);
      ensure(!node.fields.has(name),"type shadows imported module "+name);
      let next=node.children.get(name);
      if(!next)node.children.set(name,next=new Branch(name));
      node=next;
    }
    const key=ident(path.at(-1)!);
    ensure(!node.children.has(key)&&(!node.fields.has(key)||node.fields.get(key)===canonical),
      "conflicting projected input "+key);
    node.fields.set(key,canonical);
  }
  render():string{
    const members:Row=[];
    if(this.fields.size){
      const names=Array.from(this.fields,([name,from])=>from===name?from:from+" as "+name);
      members.push("export { "+names.join(", ")+" };");
    }
    for(const child of this.children.values())members.push(child.render());
    return "export namespace "+this.name+" {\n"+indent(members.join("\n"))+"\n}";
  }
}
export class BodyNamespaces{
  private modules=new Map<string,{binding:RecordBinding;branch:Branch}>();
  private types=new Map<Use,Branch>();
  private values=new Map<Use,RecordScope>();
  private links=new Map<string,string>();
  constructor(readonly scope:RecordScope){}
  private check(u:Use,path:Row,b:RecordBinding){
    const local=this.scope.find([u.local]);
    const direct=this.scope.find(u.path);
    // A crate from the extern prelude may only resolve as the leading
    // segment of a path. Validate its resolved child through both paths.
    ensure(path.length>=2&&path[0]===u.local&&local?.kind==="mod"&&
      (direct?sameBinding(direct,local):u.path.length===1&&u.path[0]===local.name&&local.owner.id===local.name)&&
      sameBinding(this.scope.find([...u.path,...path.slice(1)]),b),
      "unverified module import "+path.join("::"));
    return local;
  }
  type(u:Use,path:Row,b:RecordBinding,canonical:string){
    const binding=this.check(u,path,b);
    ensure(!this.values.has(u),"type and value providers differ for "+u.local);
    const name=ident(u.path.at(-1)!);
    let root=this.modules.get(name);
    if(!root)this.modules.set(name,root={binding,branch:new Branch(name)});
    ensure(sameBinding(binding,root.binding),"ambiguous input module "+name);
    root.branch.add(path,canonical);
    this.types.set(u,root.branch);
    return path.map(ident).join(".");
  }
  value(u:Use,path:Row,b:RecordBinding){
    this.check(u,path,b);
    ensure(!this.types.has(u)&&path.length===2&&path[1]===b.name&&
      (!this.values.has(u)||this.values.get(u)===b.owner),"unresolved namespace provider "+u.local);
    this.values.set(u,b.owner);
    return ident(u.local);
  }
  link(local:string,spec:string){
    ensure(!this.links.has(local)||this.links.get(local)===spec,"multiple executable providers for "+local);
    this.links.set(local,spec);
  }
  publish(u:Use,types:Map<string,string>){
    if(this.values.has(u))return true;
    const branch=this.types.get(u);
    if(!branch)return false;
    types.set(ident(u.local),branch.name);
    return true;
  }
  declarations(reserved:Set<string>){
    return Array.from(this.modules,([name,root])=>{
      ensure(!reserved.has(name),"projected namespace conflicts with type "+name);
      return root.branch.render();
    });
  }
  imports(){
    return Array.from(this.links,([local,spec])=>"import * as "+local+" from "+JSON.stringify(spec)+";");
  }
}

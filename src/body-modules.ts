// Keep the original child and reexport scopes. Declaration-only inputs are
// useful for callers but cannot stand in for an out-of-line module here.
import {ensure} from "./body-inputs";
import {ident} from "./body-values";
import {sameBinding} from "./input-shapes";
import {sameRow} from "./body-obligations";
import type {RecordIndex,RecordBinding,RecordScope} from "./record-index";
import type {Item} from "./body-declarations";
import type {Use,ResolveUse} from "./use";
import type {Row} from "./item-syntax";

type Child={owner:RecordScope;name:string;exported:boolean;referenced:boolean;
  types:Map<string,RecordBinding>};

export class BodyModules{
  private children=new Map<string,Child>();
  private forwarded:Use[]=[];
  private publicNames=new Set<string>();
  constructor(private ctx:RecordIndex){}
  declare(d:Extract<Item,{kind:"mod"}>){
    const {scope}=this.ctx;
    const child=scope.child(d.name),decl=scope.source().modules.get(d.name);
    ensure(!d.body&&child?.local&&child.file!==scope.file&&decl&&sameRow(decl.row,d.row)&&
      !this.children.has(d.name),"unresolved child module "+d.name);
    this.children.set(d.name,{owner:child,name:ident(d.name),exported:!!d.vis&&d.vis!=="self"&&d.vis!=="in self",
      types:new Map(),referenced:false});
  }
  forward(u:Use){
    if(!u.vis)return;
    ensure(!u.extern&&!u.selfImport&&u.local!=="_"&&(u.glob||!this.publicNames.has(u.local)),
      "unsupported reexport "+u.path.join("::"));
    if(!u.glob)this.publicNames.add(u.local);
    this.forwarded.push(u);
  }
  reference(path:Row,b:RecordBinding,typeOnly=false){
    const child=this.children.get(path[0]);
    if(!child)return;
    ensure(path.length===2&&path[1]===b.name&&b.owner===child.owner&&
      sameBinding(this.ctx.scope.find(path),b)&&sameBinding(child.owner.find([path[1]]),b),
      "unverified child item "+path.join("::"));
    if(typeOnly)child.types.set(b.name,b);
    child.referenced=true;
    return child.name;
  }
  has(name:string){return this.children.has(name);}
  publish(resolve?:ResolveUse){
    const lines:Row=[];
    for(const child of this.children.values()){
      const {owner,name,exported,referenced}=child;
      const ts=this.ctx.load(owner);
      ensure(ts!==undefined,"untranslated child module "+owner.id);
      for(const [key,b] of child.types){
        ensure(["struct","enum","type","trait"].includes(b.kind)&&
          this.ctx.verifyTypeExport?.(owner,key),"unverified child type "+owner.id+"::"+key);
      }
      const spec=JSON.stringify(this.ctx.link(owner));
      if(referenced){
        lines.push("import * as "+name+" from "+spec+";");
        if(exported)lines.push("export { "+name+" };");
      }else if(exported)lines.push("export * as "+name+" from "+spec+";");
      else lines.push("import "+spec+";");
    }
    if(this.forwarded.length){
      ensure(resolve,"missing indexed reexport resolver");
      const after:Row=[],hoisted:Row=[];
      const items=resolve({uses:this.forwarded,modules:[]},after,[],undefined,hoisted);
      ensure(!hoisted.length&&!after.length&&items.length&&items.every(x=>x.startsWith("export ")&&x.includes(" from ")),
        "reexport needs a local binding");
      lines.push(...items);
    }
    return lines;
  }
}

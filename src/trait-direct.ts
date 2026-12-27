// A named use of an enum constructor refers to its defining module.
// Keep the caller's imports separate even when a variant constructor
// needs an adapter and its argument is itself an imported enum.
import type {Use} from "./use";
import type {Values} from "./trait-values";
import type {AssociatedType} from "./trait-constants";
import type {RecordScope} from "./record-index";
import {pathAt,typeName} from "./record-fields";
import {recordInitializer} from "./record-syntax";
import type {Row} from "./item-syntax";

type Output={owner:RecordScope;key:string;text:string};
export class DirectImports{
  private factories=new Map<string,Output>();
  constructor(private uses:Use[]){}
  // A checked symbol + empty slice initializer can stay a one-argument
  // factory. Resolve its symbol in the macro expansion, not by stringify.
  factory(v:Values,name:string,arg:string,row:Row,t:AssociatedType){
    const scope=v.ctx.scope,u=this.uses.find(u=>u.local===name);
    const mac=u&&scope.macro(u.path),local=scope.macro([name]);
    if(!mac||mac.name!==name||mac.owner!==local?.owner||!t.binding)return;
    const {path,end}=pathAt(row);
    if(path.length!==2||path[0]!==t.name||row[end]!=="{")return;
    const {c,model}=v.variant(path,t);
    if(!c.fields||model.layout!=="external")return;
    const data=recordInitializer(row.slice(end+1,-1),c.fields);
    const args:string[]=[];
    let symbol:string|undefined;
    for(const [n,key] of c.fields.entries()){
      const value=data.fields.find(f=>f.key===key)!.value;
      if(c.args[n].binding?.symbolType&&!symbol){
        const p=pathAt(value);
        if(p.end!==value.length||p.path.at(-1)!==arg)return;
        symbol=scope.find(p.path)?.symbolValue;
        args.push("value");
      }else if(value.join("")==="&[]")args.push("[]");
      else return;
    }
    const entry=v.imports.get(t.name);
    if(symbol===undefined||!entry||entry.id!==t.name)return;
    const text='import { '+t.name+' } from '+JSON.stringify(entry.spec)+';\n'+
      'export const '+name+' = (value: string): '+t.name+' => '+t.name+'.'+c.name+'('+args.join(", ")+');\n';
    if(this.factories.has(name)&&this.factories.get(name)!.text!==text)return;
    this.factories.set(name,{owner:mac.owner,key:name,text});
    return name+"("+JSON.stringify(symbol)+")";
  }
  render(v:Values){
    if(!this.factories.size||v.symbols?.size!==1||v.constructors.size!==1||!v.functions.size)return;
    const {ctx}=v,scope=ctx.scope;
    const [[namespace,members]]=[...v.symbols],sym=this.uses.find(u=>u.local===namespace);
    if(!sym||scope.find(sym.path)?.kind!=="mod")return;
    const [[ctor,methods]]=[...v.constructors],item=v.imports.get(ctor);
    const [first]=v.functions.keys();
    const local=scope.variant([first]);
    if(!item||!local||item.value||item.owner!==local.owner||!item.owner.local)return;
    const key=typeName(local.name),owner=item.owner;
    const imports=new Map<string,Row>(),outputs:Output[]=[];
    function add(spec:string,id:string){
      if(!imports.has(spec))imports.set(spec,[]);
      imports.get(spec)!.push(id);
    }
    const typeNames:string[]=[],entries:string[]=[];
    const group=sym.path.slice(0,-1).join("::");
    for(const [id,text] of members){
      const b=scope.find([...sym.path,id]),actual=scope.find([namespace,id]);
      if(!b||b.name!==actual?.name||b.owner!==actual.owner||b.symbolValue!==text)return;
      entries.push(typeName(id)+": "+JSON.stringify(text));
    }
    const types:string[]=[],values:string[]=[];
    for(const id of v.crate.adapterTypes){
      const entry=v.imports.get(id);
      if(!entry||entry.id!==id||entry.spec.startsWith("."))return;
      types.push("import type { "+id+" } from "+JSON.stringify(entry.spec)+";");
    }
    const adapters=ctx.relative(owner,key);
    for(const use of this.uses){
      const id=use.local,entry=v.imports.get(id),factory=this.factories.get(id);
      if(id!==use.path.at(-1)||use.glob)return;
      if(factory){
        add(ctx.relative(factory.owner,factory.key),id);
        outputs.push(factory);continue;
      }
      if(v.functions.has(id)){
        const b=scope.variant(use.path);
        if(!b||b.owner!==owner||b.name!==key||b.variant!==id)return;
        add(adapters,id);
        values.push("export const "+id+" = "+v.functions.get(id)+";");
        continue;
      }
      if(id===namespace||use.path.slice(0,-1).join("::")===group){
        add(ctx.relative(scope,namespace),id);
        if(id!==namespace){
          if(!entry||entry.value||entry.spec.startsWith("."))return;
          typeNames.push("export type { "+id+" } from "+JSON.stringify(entry.spec)+";");
        }
        continue;
      }
      if(!entry||entry.id!==id||scope.find(use.path)?.owner!==entry.owner)return;
      if(id===ctor){
        add(adapters,id);
        const current=ctx.relative(owner,ctor);
        if(current!==entry.spec)return;
        types.push('export type '+id+' = import("./'+current.split("/").at(-1)+'").'+id+';');
        values.push("export const "+id+" = { "+[...methods].map(([name,fn])=>name+": "+fn).join(", ")+" };");
      }else add(entry.spec,(entry.value?"":"type ")+id);
    }
    if(!imports.get(adapters)?.includes(ctor))return;
    const lines=[...imports].map(([spec,ids])=>"import { "+ids.join(", ")+" } from "+JSON.stringify(spec)+";");
    outputs.push({owner:scope,key:namespace,text:[...typeNames,"export const "+namespace+" = { "+entries.join(", ")+" } as const;",""].join("\n")});
    outputs.push({owner,key,text:[...types,...values,""].join("\n")});
    return {lines,publish(){for(const out of outputs)ctx.provide(out.owner,out.key,out.text);}};
  }
}

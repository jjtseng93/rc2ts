// A use inside a block affects the entire block, including items written
// before the use. Keep the owner on each alias. Only value references need
// a JS binding, a pattern can test the actual tag of a borrowed variant.
import {bodyDeclarations,type Import} from "./body-declarations";
import type {BodyExpressions} from "./body-expressions";
import {ensure} from "./body-inputs";
import {ident,plain,type Term} from "./body-values";
import {sameBinding} from "./input-shapes";
import type {Row} from "./item-syntax";
import {decl} from "./receiver-types";
import type {RecordBinding} from "./record-index";
import type {Path} from "./body-syntax";

type Variant={
  owner:RecordBinding;path:Row;name:string;local:string;glob:boolean;
  numeric:boolean;source?:string;ambiguous?:boolean;
};
const prelude=new Set(["None","Some","Ok","Err"]);
export class BlockImports{
  private visible:Map<string,Variant>;
  private own=new Map<string,Variant>();
  constructor(parent?:BlockImports){this.visible=new Map(parent?.visible);}
  *names(){for(const v of this.visible.values())yield v.local;}
  shadow(key:string){
    const current=this.own.get(key);
    ensure(!current||current.glob,"conflicting variant "+key);
    this.visible.delete(key);
  }
  register(d:Import,expr:BodyExpressions,declared:Set<string>){
    const {space}=expr,scope=space.ctx.scope;
    ensure(!d.attrs.length&&!d.modifiers.length&&d.uses.length,"unsupported local import");
    for(const u of d.uses){
      ensure(!u.vis&&!u.extern&&!u.selfImport&&u.local!=="_","invalid local import");
      const path=u.glob?u.path:u.path.slice(0,-1);
      const owner=scope.find(path);
      ensure(owner?.kind==="enum"&&owner.owner.local,"expected enum import "+u.path.join("::"));
      const local=owner.owner===scope;
      const def=local?space.local.get(owner.name):bodyDeclarations(decl(owner).row,{signaturesOnly:true})[0];
      ensure(def?.kind==="enum","unverified enum "+owner.name);
      const entries=u.glob?def.cases:def.cases.filter(c=>c.name===u.path.at(-1));
      ensure(entries.length,"missing enum variant "+u.path.join("::"));
      const numeric=def.cases.every(c=>c.form==="unit");
      for(const {name} of entries){
        const key=u.glob?name:u.local;
        const prev=this.own.get(key);
        if(u.glob&&(declared.has(ident(key))||prev&&!prev.glob))continue;
        ensure(!prelude.has(key)&&!expr.locals.has(key)&&!declared.has(ident(key)),
          "conflicting variant "+key);
        if(prev){
          ensure(prev.glob||u.glob,"duplicate variant "+key);
          if(u.glob){
            if(!sameBinding(prev.owner,owner)||prev.name!==name)prev.ambiguous=true;
            continue;
          }
        }
        const label=expr.local(key);
        expr.names.add(label);
        const slot={owner,name,local:label,path,glob:u.glob,numeric};
        this.own.set(key,slot);
        this.visible.set(key,slot);
      }
    }
  }
  resolve(p:Path,expr:BodyExpressions,want?:Term){
    if(p.segments.length!==1)return;
    const key=p.segments[0],slot=this.visible.get(key);
    if(!slot)return;
    ensure(!p.qualifier&&!p.args.some(a=>a.length)&&!slot.ambiguous,"ambiguous or specialized variant "+key);
    const {owner,path,name,local}=slot,{space}=expr;
    const current=owner.owner===space.ctx.scope;
    const match=(t:Term)=>current?!t.binding&&t.def===space.local.get(owner.name):
      !!t.binding&&sameBinding(t.binding,owner);
    const type=want&&match(want)?plain(want):space.named(current?[owner.name]:path,[],new Map());
    ensure(match(type)&&type.def?.kind==="enum","incorrect enum owner "+key);
    const entry=type.binding?space.inputVariant(type,[...path,name]):type.def.cases.find(c=>c.name===name);
    ensure(entry,"unknown variant "+key);
    return {type,entry,numeric:slot.numeric,read:()=>{
      const provider=type.binding&&!slot.numeric?space.inputConstructor(type,path,entry):ident(type.name)+"."+name;
      ensure(provider&&provider.endsWith("."+name),"missing variant provider "+key);
      const source=provider.slice(0,-name.length-1);
      ensure(!slot.source||slot.source===source,"conflicting enum aliases "+key);
      slot.source=source;
      return local;
    }};
  }
  canonical(ts:string){
    for(const v of this.visible.values())if(v.numeric&&v.local===ts&&v.source)return v.source+"."+v.name;
    return ts;
  }
  bindings(){
    const byOwner=new Map<string,Row>();
    for(const {name,local,source} of this.own.values())if(source){
      const fields=byOwner.get(source)??[];
      fields.push(name===local?name:name+": "+local);
      byOwner.set(source,fields);
    }
    return Array.from(byOwner,([name,fields])=>"const { "+fields.join(", ")+" } = "+name+";");
  }
}

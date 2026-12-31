// Item declarations have block scope but a function item is never a closure.
// Make the signatures available from the start of the block, then render the
// original definitions in place with a fresh parameter and local environment.
import {bodyDeclarations,type ConstItem,type FnItem} from "./body-declarations";
import type {BodyExpressions} from "./body-expressions";
import {ensure} from "./body-inputs";
import type {Row} from "./item-syntax";
import type {Statement} from "./body-syntax";
import {ident,type Signature,type Term} from "./body-values";
import {BlockImports} from "./body-block-imports";
import {BlockMacros} from "./body-block-macros";

type LocalItem=Extract<Statement,{kind:"item"}>;
type LocalFunction={sig:Signature;local:string};
type LocalConstant={declaration:ConstItem;local:string;type:Term;ready?:true};
type Declare=(fn:FnItem)=>Signature;
type Render=(fn:LocalFunction,items:BlockItems)=>Row;
type RenderConstant=(item:LocalConstant,items:BlockItems)=>Row;
export class BlockItems{
  readonly functions:Map<string,LocalFunction>;
  readonly constants:Map<string,LocalConstant>;
  readonly imports:BlockImports;
  readonly macros:BlockMacros;
  private uses=new Set<LocalItem>();
  private readonly bodies=new Map<LocalItem,LocalFunction|LocalConstant>();
  constructor(private readonly declare:Declare,private readonly render:Render,
      private readonly constant:RenderConstant,parent?:BlockItems){
    this.functions=new Map(parent?.functions);
    this.constants=new Map(parent?.constants);
    this.imports=new BlockImports(parent?.imports);
    this.macros=new BlockMacros(parent?.macros);
  }
  snapshot(){return new BlockItems(this.declare,this.render,this.constant,this);}
  child(expr:BodyExpressions,list:Statement[]){
    if(!list.some(item=>item.kind==="item"))return this;
    const env=new BlockItems(this.declare,this.render,this.constant,this),declared=new Set<string>();
    for(const item of list){
      if(item.kind!=="item"||item.row[0]==="macro_rules")continue;
      const rows=bodyDeclarations([...item.attrs.flatMap(a=>["#","[",...a,"]"]),...item.row]);
      const d=rows[0];
      if(rows.length===1&&d.kind==="use"&&!d.vis){
        env.imports.register(d,expr,declared);
        env.uses.add(item);
        continue;
      }
      ensure(rows.length===1&&(d.kind==="fn"&&!d.receiver||d.kind==="const")&&!d.vis,"nested item "+item.row[0]);
      const name=ident(d.name);
      ensure(!declared.has(name)&&!expr.locals.has(d.name)&&!["None","Some","Err","Ok"].includes(d.name),
        "conflicting local item "+d.name);
      declared.add(name);
      env.imports.shadow(d.name);
      const local=expr.local(d.name);
      expr.names.add(local);
      if(d.kind!=="fn"){
        const entry={declaration:d,local,type:expr.space.resolve(d.type,new Map())};
        env.functions.delete(d.name);
        env.constants.set(d.name,entry);
        env.bodies.set(item,entry);
        continue;
      }
      const entry={sig:this.declare(d),local};
      env.constants.delete(d.name);
      env.functions.set(d.name,entry);
      env.bodies.set(item,entry);
    }
    return env;
  }
  emit(item:LocalItem,expr:BodyExpressions){
    if(item.row[0]==="macro_rules"){
      ensure(!item.attrs.length,"attributed block macro");
      this.macros.declare(item.row,expr);
      return [];
    }
    if(this.uses.has(item))return [];
    const fn=this.bodies.get(item);
    ensure(fn,"unregistered local item");
    if("sig" in fn)return this.render(fn,this);
    const lines=this.constant(fn,this);
    fn.ready=true;
    return lines;
  }
}

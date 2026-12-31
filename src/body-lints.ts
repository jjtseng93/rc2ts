// Lower the verified lint macros and ordinary Rust items together. Passes
// can reference statics declared later in the same source; constructors
// run after static initialization, with a fresh vector at every call.
import {bodyDeclaration,bodyDeclarations,type EnumItem,type ImplItem,type Item,type StructItem} from "./body-declarations";
import {StandardEmitter} from "./body-emitter";
import {traitRegions} from "./body-extensions";
import {ensure} from "./body-inputs";
import {lintContract} from "./body-lint-contract";
import {borrowed,ident,type Term,type Variables} from "./body-values";
import {passBindings} from "./lint-block";
import {LintMacros} from "./lint-macros";
import type {RecordIndex} from "./record-index";
import type {Row} from "./item-syntax";
import type {ResolveUse} from "./use";

type Pass=LintMacros["passes"][number];
type Class=EnumItem|StructItem;

function lower(tokens:Row,ctx:RecordIndex,compat:string,resolve:ResolveUse){
  const items=bodyDeclarations(tokens),macros=new LintMacros(ctx,compat,resolve.cfg);
  const lowered:Item[]=[],used=new Set<string>(),passes=new Map<string,Pass>();
  const keys=new Map<string,string>();
  const statements=new Map<Item,{at:number;docs:Row;code:string;key?:string}>();
  for(const d of items){
    if(d.kind!=="macro"){lowered.push(d);continue;}
    const obj=macros.add(d);
    used.add(d.name);
    if("key"in obj){
      keys.set(obj.key,d.name);
      ensure(obj.def.includes(" = new Lint("),"unexpected lint initializer");
      const code=obj.def.replace(" = new Lint(",()=>" = "+ident(d.name)+"(");
      statements.set(d,{at:lowered.length,docs:obj.docs,code,key:obj.key});
      continue;
    }
    passes.set(obj.name,obj);
    if(obj.decl){
      const item=bodyDeclaration(obj.decl);
      ensure(item.kind==="struct"&&item.form==="unit"&&item.name===obj.name,"invalid macro pass declaration");
      item.notes.push(...obj.docs);
      item.attrs=item.attrs.slice(-1);
      lowered.push(item);
    }else if(obj.docs.length)statements.set(d,{at:lowered.length,docs:obj.docs,code:""});
  }
  ensure(passes.size&&keys.size,"expected lint declarations and passes");
  const {scope:s}=ctx;
  for(const item of lowered)if(item.kind==="use"){
    item.uses=item.uses.filter(u=>{
      if(!used.has(u.local))return true;
      const local=s.macro([u.local]),source=s.macro(u.path);
      ensure(!u.vis&&!u.glob&&!u.extern&&local&&source&&source.owner===local.owner&&source.name===local.name&&
        local.owner===macros.table.owner,"unverified macro import "+u.local);
      used.delete(u.local);
      return false;
    });
  }
  const table=macros.table;
  ensure(!used.size&&table.used.size===2&&table.used.has("Lint")&&table.used.has("Level")&&!table.freezes&&
    [...macros.native].every(k=>k==="Some"),"unsupported lint metadata");
  macros.verify();
  for(const pass of passes.values()){
    ensure(pass.keys.every(k=>keys.has(k))&&lowered.some(item=>item.kind==="struct"&&item.name===pass.name&&
      !item.params.length&&!item.predicates.length),"missing local pass or static");
  }
  for(const key of [...passes.keys(),...keys.keys()]){
    const found=s.find([key]);
    ensure(found?.owner===s&&found.name===key&&found.kind===(keys.has(key)?"static":"struct"),
      "unindexed lint declaration "+key);
  }
  const imports=[...keys.values()];
  const inherited=[...passes.values()].some(p=>p.decl),direct=[...passes.values()].some(p=>!p.decl);
  const reserved=new Set([...imports,...keys.keys(),"Lint","Level","declare_lint_pass",...macros.native]);
  for(const item of lowered){
    if("name"in item)ensure(!reserved.has(ident(item.name)),"shadowed lint binding "+item.name);
    if(item.kind==="use")for(const u of item.uses)ensure(!reserved.has(u.local),"shadowed lint import "+u.local);
  }
  return {lowered,macros,passes,keys,statements,imports:[...new Set(imports)],inherited,direct};
}
type Plan=ReturnType<typeof lower>;

class LintEmitter extends StandardEmitter{
  private readonly heads=new Map<string,string>();
  private readonly selected=new Set<string>();
  private readonly lint:Term;
  private readonly provider:()=>string;
  constructor(ctx:RecordIndex,resolve:ResolveUse,readonly plan:Plan){
    super(plan.lowered,ctx,resolve);
    const {macros,keys}=plan,{table}=macros;
    let spec:string|undefined;
    this.provider=()=>spec??=table.publish("pass",false).spec;
    const b=table.owner.find(["Lint"]);
    ensure(b?.kind==="struct"&&b.owner===table.owner&&b.name==="Lint","unverified lint class");
    this.lint=this.space.providedStatic(b,this.provider);
    for(const key of keys.keys()){
      this.globals.add(key);
      this.space.constants.set(key,borrowed(this.lint,"shared"));
    }
    for(const k of macros.native)this.space.helper(k);
  }
  // Macro statics keep their source order. A forward reference in a
  // class's base expression needs the same object at class evaluation.
  protected override ordered(){
    const {statements,lowered,passes}=this.plan;
    const pending=[...statements],positions=new Map(lowered.map((d,i)=>[d,i]));
    const keys=new Map<string,number>(),out:Item[]=[];
    for(const [d,{docs,at,key}] of pending){
      this.docs.set(d,docs.map(line=>line.replace(/\r$/,"").replace(/[\r\u2028\u2029]/g,"$&//")));
      if(key)keys.set(key,at);
    }
    let next=0;
    for(const d of super.ordered()){
      let at=positions.get(d)??-1;
      const pass=d.kind==="struct"&&passes.get(d.name);
      if(pass&&pass.decl)for(const key of pass.keys)at=Math.max(at,keys.get(key)!);
      while(next<pending.length&&pending[next][1].at<=at)out.push(pending[next++][0]);
      out.push(d);
    }
    for(;next<pending.length;next++)out.push(pending[next][0]);
    return out;
  }
  protected override render(d:Item){
    const statement=this.plan.statements.get(d);
    if(!statement)return super.render(d);
    if(statement.key)this.constants.add(statement.key);
    return statement.code;
  }
  protected override parent(d:Class){
    const inherited=super.parent(d),pass=this.plan.passes.get(d.name);
    if(!pass?.decl)return inherited;
    ensure(!inherited&&d.kind==="struct"&&d.form==="unit","overlapping lint base class");
    return "declare_lint_pass("+JSON.stringify(pass.name)+", ["+pass.keys.join(", ")+"])";
  }
  protected override bases(d:Class){
    const bases=super.bases(d),head=this.heads.get(d.name);
    return head?[...bases??[],head]:bases;
  }
  protected override members(d:ImplItem,on:Term,vars:Variables){
    if(!d.trait||!this.plan.passes.has(on.name))return super.members(d,on,vars);
    const owner=this.plan.macros.table.owner;
    ensure(!this.selected.has(on.name),"multiple callback traits for "+on.name);
    const {head,methods}=lintContract(this.impls.space,d,on,vars,owner,this.lint);
    this.selected.add(on.name);
    if(traitRegions(d,on).length)for(const fn of methods)this.regionHeads.set(fn,head);
    else this.heads.set(on.name,head);
    return methods;
  }
  protected override generated(d:Class,methods:Row){
    const pass=this.plan.passes.get(d.name);
    if(pass){
      const own=this.space.methods.get(d.name)?.items;
      ensure(["name","get_lints","lint_vec"].every(k=>!own?.has(k)),"ambiguous lint methods");
      if(!pass.decl)methods=[...pass.members,...methods];
    }
    return super.generated(d,methods);
  }
  emit(compat:string){
    const {macros,passes,inherited,direct,imports}=this.plan;
    const code=this.run();
    ensure(this.selected.size===passes.size,"missing callback implementation");
    const provider=passBindings(this.ctx,macros.table.owner,this.provider(),compat);
    const names=imports.map(id=>id==="declare_lint"?id:"declare_lint as "+ident(id));
    if(inherited)names.push("declare_lint_pass");
    names.push("Level");
    const out=["import { "+names.join(", ")+" } from "+JSON.stringify(provider)+";"];
    if(direct)out.push("import type { Lint } from "+JSON.stringify(this.provider())+";");
    out.push(code);
    return out.join("\n");
  }
}

export function bodyLints(tokens:Row,index:RecordIndex,compat:string,resolve:ResolveUse){
  return new LintEmitter(index,resolve,lower(tokens,index,compat,resolve)).emit(compat);
}

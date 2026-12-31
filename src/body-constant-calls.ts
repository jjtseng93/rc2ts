// Closed initializers use the very same expression translator as a function.
// Track the declarations it selected. A getter can read a later class, but
// performing that read during module initialization would hit the JS TDZ.
import type {FnItem} from "./body-declarations";
import type {Expr,Path} from "./body-syntax";
import type {Row} from "./item-syntax";
import type {StandardBindings} from "./body-standard-bindings";
import {StandardExpressions} from "./body-standard-expressions";
import {ensure} from "./body-inputs";
import {primitive,type Signature,type Term,type Value,type Variables} from "./body-values";

type Dependency=FnItem|string;
class Reads{
  readonly edges=new Set<Dependency>();
  readonly classes=new Set<string>();
  rejected="";
  call(sig:Signature|undefined,name:string){
    const f=sig?.fn;
    if(f?.modifiers.join("")!=="const"||f.params.length||f.receiver?.kind==="mut"||f.receiver?.mutable)
      this.rejected="unsupported const call "+name;
    else this.edges.add(f);
  }
}
export class ConstantCalls {
  private readonly reads=new Map<Dependency,Reads>();
  private readonly roots=new Map<string,Set<string>|undefined>();
  readonly ready=new Set<string>();
  constructor(private readonly space:StandardBindings){}
  private use(key:Dependency,vars:Variables,t:Term){
    const reads=new Reads();
    this.reads.set(key,reads);
    return new ConstantExpressions(this.space,vars,t,reads);
  }
  callable(fn:FnItem,vars:Variables,t:Term){
    const expr=this.use(fn,vars,t);
    if(!fn.body||fn.body.some(stmt=>stmt.kind==="item")||
      fn.row.some(s=>["unsafe","loop","while","for","mut","async","await"].includes(s)))
      this.reads.get(fn)!.rejected="unsupported const body "+fn.name;
    return expr;
  }
  initialize(name:string,vars:Variables,t:Term,x:Expr,eager=false){
    this.roots.set(name,eager?new Set(this.ready):undefined);
    const out:Row=[];
    const result=this.use(name,vars,t).expr(x,out,t);
    ensure(!out.length,"constant setup "+name);
    return result.ts;
  }
  check(){
    for(const [root,ready] of this.roots){
      const active=new Set<Dependency>(),done=new Set<Dependency>();
      const visit=(key:Dependency)=>{
        if(done.has(key))return;
        const name=typeof key==="string"?key:key.name;
        const reads=this.reads.get(key);
        ensure(reads,"unverified const dependency "+name);
        ensure(!reads.rejected,reads.rejected);
        ensure(!active.has(key),"recursive const dependency "+name);
        if(ready)for(const owner of reads.classes)
          ensure(ready.has(owner),"constant reads "+owner+" before initialization");
        active.add(key);
        for(const dep of reads.edges)visit(dep);
        active.delete(key);
        done.add(key);
      };
      visit(root);
    }
  }
}

class ConstantExpressions extends StandardExpressions {
  constructor(space:StandardBindings,vars:Variables,t:Term,private readonly reads:Reads){super(space,vars,t);}
  protected override create(result:Term){return new ConstantExpressions(this.space,this.vars,result,this.reads);}
  private owner(name:string){return name==="Self"?this.vars.get("Self")?.name??name:name;}
  protected override path(p:Path,want?:Term){
    const v=super.path(p,want);
    const [head,name]=p.segments,owner=this.owner(head);
    if(p.segments.length===2&&this.space.constantsOf.get(owner)?.has(name)){
      this.reads.classes.add(owner);
      this.reads.edges.add(owner+"::"+name);
    }else if(!(p.segments.length===1&&(this.locals.has(head)||head==="None"&&!v.type.def&&!v.type.binding)||
      p.segments.length===2&&primitive(head)&&this.space.ctx.scope.primitive(head)&&["MAX","MIN"].includes(name)))
      this.reads.rejected="unsupported const path "+p.segments.join("::");
    return v;
  }
  protected override call(p:Path,args:Expr[],out:Row,want?:Term){
    const v=super.call(p,args,out,want);
    const [first,name]=p.segments,owner=this.owner(first);
    if(p.segments.length===1){
      if(v.type.def?.kind==="struct"&&!v.type.binding&&v.type.name===owner&&v.type.def.form==="tuple")
        this.reads.classes.add(owner);
      else if(!(first==="Some"&&v.type.name==="Option"&&!v.type.def&&!v.type.binding&&
        this.space.ctx.scope.prelude(first)&&!this.locals.has(first))){
        this.reads.call(this.items?.functions.get(first)?.sig??this.space.functions.get(first),first);
      }
    }else if(p.segments.length===2&&this.space.local.get(owner)?.kind==="struct"){
      this.reads.classes.add(owner);
      this.reads.call(this.space.methods.get(owner)?.items.get(name),owner+"::"+name);
    }else this.reads.rejected="unsupported const call "+p.segments.join("::");
    return v;
  }
  protected override method(input:Value,name:string,args:Expr[],types:Row[],out:Row,want?:Term){
    const t=input.type;
    if(t.def?.kind==="struct"&&!t.binding)this.reads.call(this.space.methods.get(t.name)?.items.get(name),name);
    else if(!(t.name==="Option"&&!t.def&&!t.binding&&name==="unwrap"&&!args.length))
      this.reads.rejected="unsupported const method "+name;
    return super.method(input,name,args,types,out,want);
  }
  override expr(...args:Parameters<StandardExpressions["expr"]>):Value{
    const [x]=args,v=super.expr(...args);
    switch(x.kind){
      case "struct":
        if(v.type.def?.kind==="struct"&&!v.type.binding)this.reads.classes.add(v.type.name);
        else this.reads.rejected="external constant constructor";
        break;
      case "macro":
        if(!["assert","assert_eq","debug_assert","debug_assert_eq"].includes(x.path.segments.join("::")))
          this.reads.rejected="unsupported constant macro";
        break;
      case "call":
        if(!["path","field"].includes(x.callee.kind))this.reads.rejected="indirect const call";
        break;
      case "literal":case "path":case "field":case "tuple":case "unary":case "binary":
      case "if":case "group":case "cast":case "block":break;
      default:this.reads.rejected="unsupported const expression "+x.kind;
    }
    return v;
  }
}

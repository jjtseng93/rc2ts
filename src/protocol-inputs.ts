// Type-only inputs of a context contract. Preserve the origin of each
// nominal Rust type and all its arguments. A bound is an independent
// witness, so two occurrences of Trait<A> and Trait<B> can coexist.
import {bodyDeclaration} from "./body-declarations";
import {ensure} from "./body-inputs";
import {parseBodyParam,type BodyParam} from "./body-type";
import {ident} from "./body-values";
import {sameBinding} from "./input-shapes";
import {parametersAt,type Row} from "./item-syntax";
import {decl} from "./receiver-types";
import type {RecordBinding,RecordIndex,RecordScope} from "./record-index";
import type {Use} from "./use";

export type View={identity:string;params:BodyParam[];kind:"trait"|"data"|"index";slots:string[];arity:number;
  owner?:RecordScope};
type Builtin=[number,string?];
const prelude=new Map<string,Builtin>([
  ["Copy",[0]],["Sized",[0]],["Clone",[0]],["Default",[0]],["ToString",[0]],["PartialEq",[0]],["Eq",[0]],
  ["Into",[1]],["TryFrom",[1,"Error"]]
]);
const standard=new Map<string,Builtin>([
  ["core::fmt::Debug",[0]],["core::fmt::Display",[0]],["core::hash::Hash",[0]],
  ["core::borrow::Borrow",[1]],["core::ops::deref::Deref",[0,"Target"]]
]);
function builtin(identity:string,[arity,slot]:Builtin):View{
  return {identity,arity,slots:slot?[slot]:[],kind:"trait",params:[]};
}
function data(b:RecordBinding,regions:boolean):View{
  const identity=b.owner.id+"::"+b.name;
  if(b.external){
    const spec=standard.get(b.external);
    ensure(spec&&b.kind==="trait","unsupported standard requirement "+b.external);
    return builtin(b.external,spec);
  }
  const parent=regions&&!b.owner.local&&b.kind==="struct"?b.owner.parent?.():undefined;
  const inline=parent?.local?b.owner.inlineSource?.(parent)?.items.get(b.name):undefined;
  ensure((b.owner.local||inline?.vis==="pub"&&inline.row[inline.start]===b.kind)&&
    ["trait","type","struct","enum"].includes(b.kind),"non-type protocol input "+identity);
  if(b.indexType){
    ensure(b.kind==="struct"&&b.indexMax,"missing index declaration "+identity);
    return {identity,arity:0,kind:"index",params:[],slots:[]};
  }
  const d=inline??decl(b);
  const params=parametersAt(d.row,d.start+2).params.map(parseBodyParam);
  ensure(params.every(p=>(p.kind==="type"||regions&&p.kind==="lifetime")&&!p.attrs.length),"non-type protocol parameter "+identity);
  const slots:string[]=[];
  if(b.kind==="trait"){
    const trait=bodyDeclaration(d,{signaturesOnly:true});
    ensure(trait.kind==="trait"&&!trait.alias,"unsupported trait alias "+identity);
    for(const m of trait.items)if(m.kind==="type"&&!m.params.length)slots.push(m.name);
  }
  return {identity,arity:params.length,params,slots,kind:b.kind==="trait"?"trait":"data",owner:b.owner};
}

export class ProtocolInputs{
  readonly scope:RecordScope;
  readonly local=new Set<string>();
  private readonly names=new Map<string,string>();
  private readonly routes=new Map<string,Use>();
  private readonly glob:Use[]=[];
  private readonly seen=new Set<Use>();
  private readonly groups=new Map<string,Map<string,string>>();
  private readonly views=new Map<string,View>();
  private readonly paths=new Map<string,Row>();
  constructor(readonly ctx:RecordIndex,readonly uses:Use[],private readonly regions=false){
    this.scope=ctx.scope;
    for(const u of uses){
      ensure(!u.vis&&!u.extern,"external protocol import");
      if(u.glob)this.glob.push(u);
      else{
        ensure(!this.routes.has(u.local),"ambiguous protocol import "+u.local);
        this.routes.set(u.local,u);
      }
    }
  }
  private origin(path:Row,b:RecordBinding){
    const first=path[0],use=this.routes.get(first);
    if(use){
      ensure(sameBinding(this.scope.find([...use.path,...path.slice(1)]),b),"wrong protocol import "+first);
      this.seen.add(use);
      return;
    }
    const stars=this.glob.filter(u=>sameBinding(this.scope.find([...u.path,...path]),b));
    ensure(stars.length===1,"unverified protocol path "+path.join("::"));
    this.seen.add(stars[0]);
  }
  binding(path:Row){
    const b=this.scope.find(path);
    ensure(b,"unknown protocol type "+path.join("::"));
    this.origin(path,b);
    return b;
  }
  view(path:Row,scope=this.scope){
    const key=path.join("::"),b=scope.find(path),spec=!b&&prelude.get(key);
    if(spec){
      ensure(scope.prelude(key),"shadowed prelude bound "+key);
      return builtin("prelude::"+key,spec);
    }
    ensure(b,"missing protocol input "+key);
    if(scope===this.scope&&!["crate","self","super"].includes(path[0]))this.origin(path,b);
    const id=b.external??b.owner.id+"::"+b.name;
    let v=this.views.get(id);
    if(!v){v=data(b,this.regions);this.views.set(id,v);}
    return v;
  }
  protected record(path:Row,id:string,body:string){
    ensure(path.length===1||path.length===2,"deep protocol path");
    const [first]=path,group=path.length===2?first:"",name=path.at(-1)!;
    ensure(!this.local.has(first)&&path.every(k=>ident(k)===k)&&!first.startsWith("$"),"shadowed protocol type "+first);
    const key=group?"namespace":id;
    ensure(!this.names.has(first)||this.names.get(first)===key,"conflicting protocol type "+first);
    this.names.set(first,key);
    let rows=this.groups.get(group);
    if(!rows)this.groups.set(group,rows=new Map());
    ensure(!rows.has(name)||rows.get(name)===body,"incompatible protocol arguments "+name);
    rows.set(name,body);
  }
  type(name:string,head:string,body:string){
    this.record([name],name,"export type "+name+head+" = "+body+";");
    return name;
  }
  route(identity:string){return this.paths.get(identity);}
  project(path:Row,v:View,associated:boolean){
    this.paths.set(v.identity,path);
    const names=Array.from({length:v.arity},(_,i)=>"A"+i);
    const args=names.slice();
    if(v.slots.length){names.push("Slots = {}");args.push("Slots");}
    ensure(!associated||v.slots.length,"invalid associated type arguments");
    const id=JSON.stringify(v.identity);
    const parameters=names.length?"<"+names.join(", ")+">":"";
    const contract=v.kind==="trait"?"$Bound":"$Value";
    const body=(v.kind==="index"?"number & ":"")+contract+"<"+id+", ["+args.join(", ")+"]>"+
      (v.slots.length?" & Slots":"");
    this.record(path,v.identity,"export type "+path.at(-1)+parameters+" = "+body+";");
    return path.join(".");
  }
  validate(){
    for(const u of this.uses)ensure(this.seen.has(u),"unused protocol import "+u.path.join("::"));
  }
  protected declaration(_group:string,_name:string,body:string){return body;}
  protected write(lines:string[]){
    return this.ctx.inputs(this.scope,lines.join("\n")+"\n");
  }
  emit(){
    this.validate();
    if(!this.names.size)return "";
    const lines=[
      "declare const $rust: unique symbol;",
      "declare const $proof: unique symbol;",
      "declare const $lifetime: unique symbol;",
      "type $Value<Id, Args> = { readonly [$rust]: readonly [Id, Args] };",
      "type $Bound<Id extends string, Args> = { readonly [$proof]: { readonly [K in Id]: (args: Args) => Args } };",
    ];
    for(const [group,rows] of this.groups){
      if(group)lines.push("export namespace "+group+" {");
      for(const [name,row] of rows)lines.push((group?"    ":"")+this.declaration(group,name,row));
      if(group)lines.push("}");
    }
    const spec=this.write(lines);
    const names=new Set(this.uses.map(u=>u.local).filter(n=>this.names.has(n)));
    for(const name of this.names.keys())names.add(name);
    return "import type { "+[...names].join(", ")+" } from "+JSON.stringify(spec)+";";
  }
}

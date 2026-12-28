// A view belongs to one consumer. Two implementations can need different
// fields of the same upstream record without weakening each other's types.
import {inputType,parameters,sameBinding,type Vars} from "./input-shapes";
import {lookupOperation,readField} from "./input-operations";
import {supplied} from "./input-contracts";
import {metadataAttribute} from "./item-attributes";
import {parametersAt,parts,type Row} from "./item-syntax";
import {indent} from "./record-code";
import {typeName,pathAt} from "./record-fields";
import type {RecordBinding,RecordIndex,RecordScope} from "./record-index";
import {id,implementations} from "./receiver-inputs";
import {equal,formals,members,method,region,scalar,ty,types,type Type} from "./receiver-types";
import {groupEnd} from "./rust";
import type {Use} from "./use";

export function ensure(condition:unknown,why:string):asserts condition{
  if(!condition)throw SyntaxError(why);
}
export function readType(scope:RecordScope,row:Row,vars:Vars):Type{
  if(row[0]==="("&&groupEnd(row,0)===row.length&&row.length>2){
    const args=parts(row.slice(1,-1)).map(a=>readType(scope,a,vars));
    if(args.length===1&&row.at(-2)!==",")return args[0];
    return ty("tuple",args);
  }
  // A registry type can cross the boundary without exposing any fields.
  // Accept only a directly resolved, non-parameterized name and preserve
  // the package identity behind its local alias.
  const offset=row[0]==="&"?(row[1]==="mut"?2:1):0;
  if(row.length===offset+1&&!vars.types.has(row[offset])&&/^[A-Z]/.test(row[offset])){
    const external=scope.find([row[offset]]);
    if(external?.owner.registry&&external.kind==="type"&&external.fixedAlias){
      const t=ty(external.name,[],external);
      return offset?{...t,borrow:offset===1?"shared":"mut"}:t;
    }
  }
  return inputType(scope,row,vars);
}

type View={b:RecordBinding;name:string;members:Map<string,string>;contract?:string};
export class BodyInputs{
  private seen=new Map<string,View>();
  private names=new Set<string>();
  private imported=new Map<string,string>();
  private aliases=new Map<string,string>();
  protected routes=new Map<string,Use>();
  private primitive=new Map<string,string>();
  readonly scope:RecordScope;
  constructor(readonly ctx:RecordIndex,readonly uses:Use[]){
    this.scope=ctx.scope;
    for(const u of uses){
      ensure(!u.vis&&!u.extern&&!u.glob&&!this.routes.has(u.local),"unsupported import "+u.local);
      this.routes.set(u.local,u);
    }
  }
  protected view(b:RecordBinding){
    const key=id(b);
    let v=this.seen.get(key);
    if(!v){
      let name=typeName(b.name);
      while(this.names.has(name))name+="$";
      this.names.add(name);
      v={b,name,members:new Map()};this.seen.set(key,v);
    }
    return v;
  }
  boxedOptions=false;
  internal=(t:Type):string=>{
    if(!t.binding&&t.name==="tuple")return "["+t.args.map(this.internal).join(", ")+"]";
    if(this.boxedOptions&&!t.binding&&t.name==="Option"){
      ensure(t.args.length===1&&t.args[0].binding,"unsupported input Option");
      return 'import("@rc2ts/collections").Option<'+this.internal(t.args[0])+">";
    }
    return supplied(t,b=>this.view(b).name);
  };
  use(path:Row,b:RecordBinding){
    const [first]=path,route=this.routes.get(first);
    ensure(route&&(path.length===2||path.length===1&&!route.selfImport)&&sameBinding(this.scope.find(path),b)&&
      sameBinding(this.scope.find([...route.path,...path.slice(1)]),b),"unverified use "+path.join("::"));
    const v=this.view(b),name=typeName(first);
    if(path.length===1){
      this.imported.set(first,v.name);
    }else{
      const local=typeName(path[1]);
      const args=types(formals(b).params.map(region));
      const target=name+"."+local,outer="$"+v.name;
      const redirect=local===v.name?"type "+outer+args+" = "+v.name+args+";\n":"";
      const def=redirect+"export namespace "+name+" { export type "+local+args+" = "+(redirect?outer:v.name)+args+"; }";
      ensure(name!==v.name&&!this.names.has(outer),"ambiguous namespace type "+target);
      this.aliases.set(target,def);this.imported.set(first,name);
    }
    return path.join(".");
  }
  type(row:Row,t:Type):string{
    if(row[0]==="&"){
      let i=row[1]==="'"?3:1;
      if(row[i]==="mut")i++;
      return this.type(row.slice(i),t);
    }
    if(!t.binding){
      if(t.name==="tuple"){
        const fields=parts(row.slice(1,-1));
        return "["+t.args.map((a,i)=>this.type(fields[i],a)).join(", ")+"]";
      }
      if(scalar(t.name)){
        ensure(!this.routes.has(t.name)&&!this.names.has(t.name),"shadowed scalar "+t.name);
        this.primitive.set(t.name,"export type "+t.name+" = "+this.internal(t)+";");
        return t.name;
      }
      return supplied(t,b=>this.use([b.name],b));
    }
    const p=pathAt(row),g=parametersAt(row,p.end);
    ensure(g.end===row.length&&g.params.length===t.args.length,"incomplete type "+row.join(""));
    return this.use(p.path,t.binding)+types(g.params.map((a,i)=>this.type(a,t.args[i])));
  }
  contract(b:RecordBinding,params:string[],body:string){
    const v=this.view(b);
    const def="export interface "+v.name+types(params)+" {\n"+indent(body)+"\n}";
    ensure(!v.contract||v.contract===def,"conflicting trait signatures");
    v.contract=def;
  }
  shared(b:RecordBinding,params:string[],module:string,path:string){
    const v=this.view(b),args=types(params);
    const def="export type "+v.name+args+" = import("+JSON.stringify(module)+")."+path+args+";";
    ensure(!v.contract||v.contract===def,"conflicting shared input");
    v.contract=def;
  }
  member(b:RecordBinding,key:string,signature:string){
    const v=this.view(b);
    ensure(!v.members.has(key)||v.members.get(key)===signature,"overlapping operation "+key);
    v.members.set(key,signature);
  }
  field(base:Type,key:string,vars:Vars){
    const f=readField(this.scope,base,key,vars);
    this.member(f.b,key,"readonly "+key+": "+this.internal(f.declared)+";");
    return f.actual;
  }
  // The blanket Into<D> for S is available only when we can locate
  // D's From<S> implementation. The input supplies the actual conversion.
  private conversion(base:Type,target:Type){
    const b=base.binding,d=target.binding;
    ensure(b&&d&&b.kind==="struct"&&d.kind==="struct"&&!base.borrow&&!target.borrow&&
      !base.args.length&&!target.args.length&&this.scope.prelude("Into")&&d.owner.prelude("From"),"unresolved Into");
    let found=false;
    for(const {trait,row,open} of implementations(d)){
      if(trait[0]!=="From"||trait[1]!=="<"||trait.at(-1)!==">")continue;
      const a=trait.slice(2,-1);
      if(a.length!==1||!sameBinding(d.owner.find(a),b))continue;
      const [item,other]=members(row,open),f=item&&method(item);
      const vars=parameters([]);vars.types.set("Self",target);
      ensure(!found&&!other&&f?.body?.length&&f.name==="from"&&!f.receiver&&f.params.length===1&&!f.decl.vis&&
        !f.generics.length&&!f.predicates.length&&f.decl.attrs.every(a=>metadataAttribute(a))&&
        equal(readType(d.owner,f.params[0].type,vars),base)&&equal(readType(d.owner,f.result,vars),target),"invalid From");
      found=true;
    }
    ensure(found,"no matching From");
    this.member(b,"into","into(): "+this.internal(target)+";");
    return target;
  }
  dispatch?: (base:Type,key:string,values:Type[],vars:Vars)=>Type;
  call(base:Type,key:string,values:Type[],vars:Vars,mutable:boolean,want?:Type){
    if(this.boxedOptions&&!base.binding&&base.name==="Option"&&!base.borrow&&key==="unwrap"&&!values.length&&
      base.args.length===1&&base.args[0].binding)return base.args[0];
    if(this.dispatch)return this.dispatch(base,key,values,vars);
    if(key==="into"&&want&&!values.length&&base.binding){
      for(const {row,open} of implementations(base.binding)){
        if(!row.includes("into"))continue;
        for(const d of members(row,open))ensure(!d.row.slice(d.start,d.start+3).includes("into"),"shadowed into");
      }
      return this.conversion(base,want);
    }
    const op=lookupOperation(this.scope,base,key,vars,values,()=>{throw SyntaxError("unsupported receiver view");},true);
    ensure(op.fn.receiver!=="mut"||mutable,"immutable receiver "+key);
    ensure(op.args.length===values.length&&op.args.every((a,i)=>equal(a,values[i])),"invalid arguments to "+key);
    const args=op.formal.map(p=>p.name+": "+this.internal(p.type));
    this.member(op.b,key,key+types(op.params)+"("+args.join(", ")+"): "+this.internal(op.returns)+";");
    return op.result;
  }
  aliasTarget?:(t:Type)=>Type;
  publish(){
    const names=this.uses.map(u=>{
      const name=this.imported.get(u.local);
      ensure(name,"unused input "+u.local);
      return name===u.local?name:name+" as "+u.local;
    });
    names.push(...this.primitive.keys());
    if(!names.length)return this.imports([],"");
    const lines:string[]=[];
    let opaque=false;
    for(const {b,name,members,contract} of this.seen.values()){
      if(contract){ensure(!members.size,"overlapping input trait");lines.push(contract);continue;}
      const params=b.indexType||b.owner.registry?[]:formals(b).params;
      ensure(params.every(p=>p[0]==="'"?p.length===2:p.length===1||
        p.length===3&&p[1]===":"&&b.owner.find([p[2]])?.kind==="trait"),"unsupported input constraints "+b.name);
      const keys=params.map(region),head=name+types(keys);
      if(b.kind==="type"&&b.owner.local&&!members.size&&this.aliasTarget){
        const target=this.aliasTarget(ty(b.name,keys.map(k=>ty(k)),b));
        lines.push("export type "+head+" = "+this.internal(target)+";");
      }else if(members.size)lines.push("export interface "+head+" {\n"+indent([...members.values()].join("\n"))+"\n}");
      else if(b.symbolType)lines.push("export type "+head+" = string;");
      else{
        if(!opaque)lines.unshift("declare const $rust: unique symbol;");
        opaque=true;
        lines.push("export type "+head+" = { readonly [$rust]: readonly ["+[JSON.stringify(id(b)),...keys].join(", ")+"] };");
      }
    }
    ensure(names.length,"unbound input types");
    const spec=this.ctx.inputs(this.scope,[...this.primitive.values(),...lines,...this.aliases.values()].join("\n")+"\n");
    return this.imports(names,spec);
  }
  protected imports(names:Row,spec:string){
    if(!names.length)return [];
    return ["import type { "+names.join(", ")+" } from "+JSON.stringify(spec)+";"];
  }
}

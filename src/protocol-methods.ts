import type {FnItem} from "./body-declarations";
import {ensure} from "./body-inputs";
import {sameRow} from "./body-obligations";
import type {Expr} from "./body-syntax";
import {ident} from "./body-values";
import {metadataAttribute} from "./item-attributes";
import {ProtocolTypes,typeList,type Signature} from "./protocol-types";
import {indent} from "./record-code";

function local(e:Expr){
  if(e.kind==="path"&&e.path.segments.length===1&&!e.path.qualifier&&!e.path.args[0].length)
    return e.path.segments[0];
}
export function signature(sig:Signature,param?:string,instance=false){
  const params=param?[param,...sig.params]:sig.params;
  const args=sig.args.map((v,i)=>sig.labels[i]+": "+v);
  args.unshift(instance?"self: "+param!.split(" ")[0]:"this: Self");
  return sig.name+typeList(params)+"("+args.join(", ")+"): "+sig.result;
}
export function equivalent(a:Signature,b:Signature){
  return a.receiver===b.receiver&&a.result===b.result&&sameRow(a.params,b.params)&&sameRow(a.args,b.args);
}
function call(value:Expr,self?:string){
  ensure(value.kind==="call","unsupported protocol call");
  const {callee,args}=value;
  if(callee.kind==="field"){
    ensure(local(callee.base)==="self"&&!callee.types.length,"invalid receiver");
    return {target:callee.key,args};
  }
  ensure(self&&callee.kind==="path"&&!callee.path.qualifier&&callee.path.segments.length===2&&
    callee.path.segments[0]===self&&callee.path.args.every(a=>!a.length)&&args.length&&local(args[0])==="self",
    "unexpected projected method receiver");
  return {target:callee.path.segments[1],args:args.slice(1)};
}
function sameArguments(a:FnItem,b:FnItem){
  const row=(f:FnItem)=>[...f.params.map(p=>p.row),...f.args.map(p=>p.type.row),f.result?.row??[]];
  const x=row(a),y=row(b);
  return x.length===y.length&&x.every((r,i)=>sameRow(r,y[i]));
}
export function forwarding(types:ProtocolTypes,fn:FnItem,sig:Signature,self?:string){
  ensure(fn.body?.length===1,"unsupported context body "+fn.name);
  const statement=fn.body[0];
  ensure(statement.kind==="expr"&&!statement.semi&&!statement.attrs.length,"expected tail expression "+fn.name);
  const value=statement.value;
  if(!self&&value.kind==="literal"&&["true","false"].includes(value.token)){
    ensure(sig.result==="bool","expected boolean default");
    return "return "+value.token+";";
  }
  const {target,args}=call(value,self);
  const method=types.methods.get(target);
  ensure(method&&(self||method!==fn&&sameArguments(method,fn))&&equivalent(sig,types.method(method,self))&&
    equivalent(types.method(fn,self,types.scope,true),types.method(method,self,types.scope,true))&&
    sig.args.length===args.length&&args.every((a,i)=>{
      const p=local(a);
      return p&&ident(p)===sig.labels[i];
    }),"invalid protocol delegate "+target);
  return "return "+(self?"self":"this")+"."+target+"("+sig.labels.join(", ")+");";
}
export function protocolHead(types:ProtocolTypes){
  const trait=types.trait,name=ident(trait.name);
  ensure(trait.vis==="pub"&&!trait.alias&&name===trait.name&&!trait.modifiers.length&&
    !trait.predicates.length&&!trait.params.length&&trait.attrs.every(a=>metadataAttribute(a)||
      a.length===3&&a[0]==="rustc_diagnostic_item"&&a[1]==="="&&/^"\w+"$/.test(a[2])),
    "unverified protocol declaration "+name);
  const param="Self extends "+name+"<Self>";
  const base=types.bounds(trait.bounds,types.environment());
  const lines=["export type "+name+"<"+param+"> = "+(base?base+" & ":"")+"{"],families:string[]=[],defaults:string[]=[];
  for(const member of trait.items){
    lines.push(...member.notes.map(n=>"    "+n));
    if(member.kind==="type"){
      const field=types.associated(member);
      lines.push("    "+field.field);
      if(field.alias)families.push(field.alias);
    }else{
      ensure(member.kind==="fn","bad protocol member");
      const sig=types.method(member);
      lines.push("    "+signature(sig)+";");
      if(member.body){
        const method=signature(sig,param)+" {\n"+indent(forwarding(types,member,sig))+"\n}";
        defaults.push(indent(method));
      }
    }
  }
  lines.push("};",...families);
  if(defaults.length)lines.push("","export const "+name+"Defaults = {",defaults.join(",\n"),"};");
  return lines.join("\n");
}

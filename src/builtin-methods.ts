// Builder methods over compiler-owned instruction handles. Rust's let
// shadowing is lexical: never reassign a captured argument from a closure.
import {bind,read} from "./choice-head";
import {groupEnd} from "./rust";
import {outside,parts,type Row} from "./item-syntax";
import {stringToken,indent} from "./record-code";
import {members} from "./receiver-types";
import {MethodSyntax} from "./method-syntax";
import {typeName} from "./record-fields";
import {need} from "./traversal-model";
import {visitorSource} from "./visitor-source";
import type {RecordIndex} from "./record-index";
import {builtinInputs} from "./builtin-inputs";

type Scope=Map<string,string>;
type Notes=(level:number,...tokens:string[])=>string;

function declare(scope:Scope,id:string){
  let name=typeName(id);
  const used=new Set(scope.values());
  while(used.has(name))name+="_";
  scope.set("#"+name,name);
  scope.set(id,name);
  return name;
}
function argType(t:Row):string{
  if(t.length===1&&["Size","AtomicRmwBinOp","ComparisonOp","bool","u64"].includes(t[0]))return t[0];
  if(bind(t,"Type<'gcc>")||bind(t,"RValue<'gcc>"))return t[0]+"<gcc>";
  if(bind(t,"impl FnOnce(&mut Self,RValue<'gcc>)->RValue<'gcc>"))return "FnOnce<this,gcc>";
  if(bind(t,"(RValue<'gcc>,RValue<'gcc>)"))return "[RValue<gcc>,RValue<gcc>]";
  throw SyntaxError("unsupported instruction argument "+t.join(" "));
}

class Handles{
  private readonly slots:string[]=[];
  private readonly callbacks=new Set<string>();
  constructor(readonly notes:Notes,readonly cases:Set<string>,readonly names:Set<string>,readonly architectures:Set<string>){}

  // Rust gives each closure its own anonymous type. Keep that distinction
  // even where multiple closures have identical signatures: capture data
  // stays local and a closed sum preserves dispatch through FnOnce.
  dispatch(){
    if(!this.slots.length)return "";
    const sig=this.slots.map(k=>"{"+k+":Fn<B,G>}").join(" | ");
    const calls=this.slots.map((k,i)=>
      (i===this.slots.length-1?"":"if ("+JSON.stringify(k)+" in f) ")+"return f."+k+"(builder,current);");
    return `
type Fn<B,G> = (builder:B,current:RValue<G>)=>RValue<G>;
type FnOnce<B,G> = ${sig};
function call_once<B,G>(f:FnOnce<B,G>,builder:B,current:RValue<G>){
${indent(calls.join("\n"))}
}
`;
  }
  arguments(row:Row,scope:Scope){
    const args:string[]=[];
    for(let i=0;i<row.length;){
      if(row[i]==="|"){
        const c=read(row.slice(i),"|@builder,@value|@@body");
        const child=new Map(scope),b=declare(child,c.builder[0]),v=declare(child,c.value[0]);
        const body=this.block(c.body,child);
        const key="call"+this.slots.length;
        this.slots.push(key);
        args.push("{"+key+": ("+b+", "+v+") => "+body+"}");
        break;
      }
      const j=outside(row,",",i);
      args.push(this.expr(row.slice(i,j),scope));i=j+1;
    }
    return args.join(", ");
  }
  expr(row:Row,scope:Scope):string{
    const left=outside(row,"&&");
    if(left<row.length)return this.expr(row.slice(0,left),scope)+"\n    && "+this.expr(row.slice(left+1),scope);
    const test=bind(row,"@size == @@n");
    if(test){
      need(/^\d+$/.test(test.n[0])&&BigInt(test.n[0])<1n<<64n,"u64 width");
      return this.expr(test.size,scope)+" === "+test.n[0]+"n";
    }
    if(row[0]==="match"){
      const {sess,arch,other,feature}=read(row,`match @sess.target.arch{
        Arch::@arch=>true,Arch::@other=>@sess.rust_target_features.contains(&Symbol::intern(@@feature)),_=>false,}`);
      const id=this.expr(sess,scope),str=stringToken(feature[0]);
      need(str!==undefined&&arch[0]!==other[0]&&this.architectures.has(arch[0])&&this.architectures.has(other[0]),"target feature");
      return "("+id+".target.arch === Arch."+typeName(arch[0])+" ||\n        "+id+".target.arch === Arch."+typeName(other[0])+
        " && "+id+".rust_target_features.contains(Symbol.intern("+JSON.stringify(str)+")))";
    }
    const c=new MethodSyntax(row);
    c.accept("&");
    if(c.peek()==="["||c.peek()==="("){
      const xs=c.group(c.peek());c.done();
      return "["+this.arguments(xs,scope)+"]";
    }
    if(c.accept("format","!")){
      const [text,...args]=parts(c.group("("),true);c.done();
      const fmt=stringToken(text[0])?.split("{}");
      need(text.length===1&&fmt&&fmt.length===args.length+1&&fmt.every(t=>!/[{}]/.test(t)),"builtin format");
      return fmt.map((v,i)=>(i?" + "+this.expr(args[i-1],scope):"")+(v||!i?(i?" + ":"")+JSON.stringify(v):"")).join("");
    }
    const id=c.take(),str=stringToken(id);
    if(str!==undefined){c.done();return JSON.stringify(str);}
    if(/^[01]$/.test(id)){c.done();return id;}
    let code=id==="self"?"this":scope.get(id);
    if(["BinaryOp","UnaryOp","ComparisonOp"].includes(id)&&c.accept("::"))code=id+"."+typeName(c.take());
    need(code,"unresolved builder local "+id);
    if(c.peek()==="("){
      need(this.callbacks.has(code),"expected callback");
      const args=this.arguments(c.group("("),scope);c.done();
      return "call_once("+code+", "+args+")";
    }
    while(c.peek()){
      c.need(".");
      const member=typeName(c.take());
      need(this.names.has(member),"unknown instruction input "+member);
      code+="."+member;
      if(c.peek()==="(")code+="("+this.arguments(c.group("("),scope)+")";
    }
    return code;
  }
  // A string-valued match may return early from selected arms. Using a
  // switch keeps the return in the original method and evaluates op once.
  match(name:string,row:Row,scope:Scope){
    const {op,arms}=read(row,"match @op @@arms"),c=new MethodSyntax(arms.slice(1,-1));
    const lines=["let "+name+": string;","switch ("+this.expr(op,scope)+") {"],missing=new Set(this.cases);
    while(c.peek()){
      c.need("AtomicRmwBinOp","::");
      const variant=c.take();c.need("=>");need(missing.delete(variant),"unknown or repeated variant "+variant);
      const label=this.notes(4,"AtomicRmwBinOp","::",variant)+"    case AtomicRmwBinOp."+variant+":";
      if(c.peek()==="{"){
        const arm=c.group("{");
        need(arm[0]==="return"&&arm.at(-1)===";"&&outside(arm,";")===arm.length-1,"returning builder arm");
        lines.push(label+" {",indent(indent("return "+this.expr(arm.slice(1,-1),scope)+";")),"    }");
        c.accept(",");
      }else{
        const str=stringToken(c.take());need(str!==undefined,"builtin name");c.need(",");
        lines.push(label+" "+name+" = "+JSON.stringify(str)+"; break;");
      }
    }
    need(!missing.size,"incomplete operation match");
    return [...lines,"}"].join("\n");
  }
  block(row:Row,scope:Scope){
    need(row[0]==="{"&&groupEnd(row,0)===row.length,"builder block");
    const lines:string[]=[],body=row.slice(1,-1);
    for(let i=0;i<body.length;){
      const j=outside(body,";",i),part=body.slice(i,j),note=this.notes(0,...part.slice(0,2));
      if(part[0]==="let"){
        need(j<body.length&&part[2]==="=","builder binding");
        const outer=new Map(scope),name=declare(scope,part[1]),init=part.slice(3);
        lines.push(note+(init[0]==="match"?this.match(name,init,outer):"let "+name+" = "+this.expr(init,outer)+";"));
      }else lines.push(note+(j===body.length?"return ":"")+this.expr(part,scope)+";");
      i=j+1;
    }
    return "{\n"+indent(lines.join("\n"))+"\n}";
  }
  method(row:Row,vis:string){
    const c=new MethodSyntax(row);c.need("fn");
    const name=c.take(),pre=this.notes(0,"fn",name);
    this.callbacks.clear();
    const [receiver,...params]=parts(c.group("(")),scope:Scope=new Map();
    need(bind(receiver,"&self")||bind(receiver,"&mut self"),"builder receiver");
    const args=params.map(t=>{
      need(t[1]===":"&&!scope.has(t[0]),"builder argument");
      const id=declare(scope,t[0]),ty=argType(t.slice(2));
      if(ty==="FnOnce<this,gcc>")this.callbacks.add(id);
      return id+": "+ty;
    });
    const result=c.accept("->")?argType(c.rest().slice(0,c.rest().indexOf("{"))):"void";
    const body=c.rest().slice(c.rest().indexOf("{"));
    return pre+(vis?"":"private ")+typeName(name)+"("+args.join(", ")+"): "+result+" "+this.block(body,scope);
  }
}

export function builtinMethods(tokens:Row,get:()=>RecordIndex,compat:string,debug:boolean){
  if(!["get_builtin_function","get_param","new_call","AtomicRmwBinOp","new_temp"].every(t=>tokens.includes(t)))return;
  const {a,d,notes}=visitorSource(tokens,row=>({a:read(row,"impl<'a,'gcc,'tcx> Builder<'a,'gcc,'tcx> @@implBody")}));
  const {api,symbols,target,cases,architectures}=builtinInputs(get(),d,compat,debug);
  const items=[...members(a.implBody,0)];
  const names=new Set(["context","location","sess","tcx","type_ix","current_func","new_temp","select","llbb","switch_to_block",
      "supports_128bit_integers","bool_type","get_type","get_param","to_rvalue","new_block","bytes","bits","to_signed","to_unsigned",
      "add_assignment","end_with_jump","end_with_conditional","new_cast","new_rvalue_zero","new_call","new_binary_op",
      "new_unary_op","new_comparison","get_builtin_function"]);
  for(const m of items){
    const id=typeName(m.row[m.start+1]);
    need(!names.has(id),"duplicate builder operation "+id);
    names.add(id);
  }
  const handles=new Handles(notes,cases,names,architectures),pre=notes(0,"impl"),methods:string[]=[];
  for(const m of items){
    need(!m.attrs.length&&(!m.vis||m.vis==="pub"),"builder visibility");
    methods.push(handles.method(m.row.slice(m.start),m.vis));
  }
  return pre+`import {BinaryOp, ComparisonOp, type RValue, type Type, UnaryOp, type Size, AtomicRmwBinOp, BuilderInputs} from "${api}";
import {Symbol} from "${symbols}";
import {Arch} from "${target}";

type u64 = bigint;
type bool = boolean;

export abstract class Builder<a, gcc, tcx> extends BuilderInputs<a, gcc, tcx> {
${indent(methods.join("\n\n"))}
}
`+handles.dispatch()+notes(0);
}

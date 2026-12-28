// Type-check the small expression language used by Rust derive handlers.
// Callback signatures supply closure parameter types, including nested
// bindings and metadata cursors. Unrecognized receivers are never dynamic.
import {BodyReader,type Expr,type Statement} from "./body-syntax";
import type {Row} from "./item-syntax";
import {indent,stringToken} from "./record-code";
import {typeName} from "./record-fields";
import {shape} from "./record-repetitions";
import {identifierToken} from "./rust";
import {generator,quoted} from "./syn-template";
import {need} from "./traversal-model";

export type Value={code:string;type:string;mutable?:boolean;call?:Signature};
export type Signature={args:(string|Signature)[];result:string};
const fn=(result:string,...args:(string|Signature)[]):Signature=>({args,result});
const rules=new Map<string,Signature>(Object.entries({
  "Structure.ast":fn("Input"),"Structure.add_bounds":fn("Structure","Bounds"),
  "Structure.bind_with":fn("Structure",fn("Style","Binding")),"Structure.filter":fn("Structure",fn("bool","Binding")),
  "Structure.add_impl_generic":fn("Structure","Lifetime"),"Structure.each":fn("Tokens",fn("Tokens","Binding")),
  "Structure.each_variant":fn("Tokens",fn("Tokens","Variant")),
  "Structure.bound_impl":fn("Tokens","Tokens","Tokens"),
  "Variant.bindings":fn("Bindings"),"Variant.construct":fn("Tokens",fn("Tokens","Field","usize")),
  "Binding.ast":fn("Field"),"Binding.to_token_stream":fn("Tokens"),"Attributes.iter":fn("Attributes"),
  "Attributes.for_each":fn("unit",fn("unit","Attribute")),
  "Attribute.path":fn("Path"),"Path.is_ident":fn("bool","str"),
  "Attribute.parse_nested_meta":fn("MetaResult",fn("MetaResult","Nested")),
  "Nested.value":fn("ValueResult"),"MetaValue.parse":fn("TokenResult"),
  "Generics.lifetimes":fn("Lifetimes"),"Lifetimes.any":fn("bool",fn("bool","LifetimeParam")),
  "Generics.split_for_impl":fn("Split"),"Option.unwrap_or":fn("Tokens","Tokens"),
  "Arguments.iter_mut":fn("Args")
}));
const fields=new Map(Object.entries({
  "Input.data":"Data","Input.generics":"Generics","Input.ident":"Ident",
  "Field.attrs":"Attributes","Nested.path":"Path","LifetimeParam.lifetime":"LifetimeField",
  "LifetimeField.ident":"str","Arguments.args":"Arguments"
}));
const types=new Map<string,[string,string]>([
  ["synstructure::Structure<'_>",["Structure","synstructure.Structure"]],
  ["proc_macro2::TokenStream",["Tokens","proc_macro2.TokenStream"]],
  ["&[syn::Attribute]",["Attributes","syn.Attributes"]],
  ["&'staticstr",["str","string"]],["&str",["str","string"]],
  ["bool",["bool","boolean"]],["&BindingInfo<'_>",["Binding","BindingInfo"]],
  ["syn::Lifetime",["Lifetime","syn.Lifetime"]],["syn::GenericParam",["Lifetime","syn.GenericParam"]],
  ["syn::AngleBracketedGenericArguments",["Arguments","syn.AngleBracketedGenericArguments"]]
]);
const primitive=new Map(Object.entries({str:"string",bool:"boolean",Binding:"BindingInfo",usize:"number"}));
const cases=new Map(Object.entries({"synstructure::AddBounds::Generics":"Bounds","synstructure::BindStyle::Move":"Style",
  "synstructure::BindStyle::Ref":"Style","synstructure::BindStyle::RefMut":"Style","synstructure::BindStyle::MoveMut":"Style"}));
const val=(type:string,code:string):Value=>({type,code});
const braces=(lines:Row)=>"{\n"+indent(lines.join("\n"))+"\n}";
export class SynCompiler {
  constructor(readonly use:(name:string)=>void,readonly notes:(at:number)=>Row){}
  type(t:Row){
    const id=t.join(""),info=types.get(id);
    need(info,"unavailable syntax type "+id);
    const base=info[1].split(".")[0];
    if(base!=="string"&&base!=="boolean")this.use(base);
    return {type:info[0],code:info[1]};
  }
  template(t:Row,locals:Map<string,Value>,gen=false):Value{
    this.use("quote");
    const lookup=(name:string)=>{
      const arg=locals.get(name);
      need(arg,"unbound interpolation "+name);
      if(arg.type==="Binding"||arg.type==="Arguments")return arg.code+".to_token_stream()";
      need(["Tokens","Ident","Lifetime"].includes(arg.type),"unsupported quote value "+arg.type);
      return arg.code;
    };
    if(gen){
      this.use("Impl");this.use("GenericParam");
      return val("Impls",generator(t,lookup));
    }
    return val("Tokens",quoted(t,lookup));
  }
  body(row:Row,params:Map<string,Value>,result:string){
    return this.block(new BodyReader(row).read(),params,result).code;
  }
  private checked(v:Value,type:string){
    need(v.type===type||v.type==="never","expected "+type+" got "+v.type);
    return v.code;
  }
  private block(items:Statement[],outer:Map<string,Value>,want?:string):Value{
    const env=new Map(outer),seen=new Set<string>(),out:Row=[];
    let result="unit";
    for(const [i,s] of items.entries()){
      out.push(...this.notes(s.at+1));
      need(!s.attrs.length&&s.kind!=="item","unsupported derive item");
      if(s.kind==="let"){
        need(s.value&&!s.otherwise,"missing derive assignment");
        const annotation=s.annotation&&this.type(s.annotation);
        const x=this.expr(s.value,env,annotation?.type);
        if(annotation)this.checked(x,annotation.type);
        if(s.pattern.join("")==="_"){out.push(x.code+";");continue;}
        const tuple=shape(s.pattern,"(_, @params, _)");
        if(tuple){
          this.checked(x,"Split");
          const name=typeName(tuple.params);
          need(!env.has(name),"shadowed generic argument");
          out.push("let { ty_generics: "+name+" } = "+x.code+";");
          env.set(name,val("Arguments",name));seen.add(name);continue;
        }
        const mut=s.pattern[0]==="mut",id=s.pattern[+mut];
        need(s.pattern.length===1+Number(mut)&&identifierToken(id),"unsupported derive binding");
        const name=typeName(id);
        const repeated=seen.has(name);
        let code=name;
        if(repeated){
          const prior=env.get(name)!;
          need(prior.type!=="closure","shadowed callable");
          code=prior.code+"_";
          need(!env.has(code),"ambiguous local shadow");
        }else need(!env.has(name),"conflicting local name "+name);
        seen.add(name);
        env.set(name,{...x,code,mutable:mut});
        out.push("let "+code+(annotation?": "+annotation.code:"")+" = "+x.code+";");
        continue;
      }
      const tail=i===items.length-1&&!s.semi;
      const {value:e}=s;
      if(e.kind==="jump"){
        need(e.op==="return"&&!e.value&&!e.label&&want==="unit","unsupported early return");
        result="never";out.push("return;");continue;
      }
      if(e.kind==="if"&&!e.no){
        const test=this.checked(this.expr(e.test,env),"bool");
        const yes=this.branch(e.yes,env,"unit");
        out.push("if ("+test+") "+yes.code);
        continue;
      }
      if(e.kind==="loop"||e.kind==="match"){
        out.push(this.control(e,env));continue;
      }
      const v=this.expr(e,env,tail?want:undefined);
      const returns=tail&&v.type!=="never"&&v.type!=="unit";
      result=tail?v.type:"unit";
      out.push((returns?"return ":"")+v.code+";");
    }
    const x=val(result,braces(out));
    if(want)this.checked(x,want);
    return x;
  }
  private branch(e:Expr,env:Map<string,Value>,want?:string):Value{
    need(e.kind==="block"&&!e.modifier&&!e.label,"unverified closure block");
    return this.block(e.statements,env,want);
  }
  private lambda(e:Expr,env:Map<string,Value>,signature?:Signature):Value{
    need(e.kind==="closure"&&!e.move&&!e.result,"invalid derive closure");
    need(!signature||signature.args.length===e.params.length,"wrong closure arity");
    const inner=new Map(env),args:string[]=[];
    const params=e.params.map((p,i)=>{
      const id=p[0],name=id==="_"?"_":typeName(id);
      const declared=p.length>1&&p[1]===":"?this.type(p.slice(2)):undefined;
      const expected=signature?.args[i];
      need(identifierToken(id)&&(p.length===1||declared)&&!inner.has(id),"ambiguous closure parameter");
      const type=declared?.type??expected??"str";
      need(typeof type==="string"&&(!expected||type===expected),"invalid closure parameter");
      const annotation=declared?.code??primitive.get(type);
      need(signature||annotation,"missing closure annotation");
      if(id!=="_")inner.set(id,val(type,name));
      args.push(type);
      return name+(signature?"":": "+annotation);
    });
    const body=e.body.kind==="block"?this.branch(e.body,inner,signature?.result):this.expr(e.body,inner,signature?.result);
    if(signature)this.checked(body,signature.result);
    return {type:"closure",code:"("+params.join(", ")+") => "+body.code,call:fn(body.type,...args)};
  }
  private invoke(sig:Signature,args:Expr[],env:Map<string,Value>){
    need(sig.args.length===args.length,"invalid argument count");
    const parts=args.map((arg,i)=>{
      const t=sig.args[i];
      if(typeof t!=="string")return this.lambda(arg,env,t).code;
      return this.checked(this.expr(arg,env,t),t);
    });
    return "("+parts.join(", ")+")";
  }
  private call(e:Extract<Expr,{kind:"call"}>,env:Map<string,Value>):Value{
    const callee=e.callee;
    if(callee.kind==="field"){
      need(!callee.types.length,"unexpected derive method parameters");
      const self=this.expr(callee.base,env),key=self.type+"."+callee.key;
      if(key==="Structure.gen_impl"){
        const [arg]=e.args;
        need(e.args.length===1&&arg.kind==="macro"&&arg.path.segments.join("::")==="quote","unquoted generator");
        return val("Tokens",self.code+".gen_impl("+this.template(arg.input,env,true).code+")");
      }
      const sig=rules.get(key);
      need(sig,"unknown syntax operation "+key);
      if(key==="Binding.to_token_stream")this.use("ToTokens");
      if(self.type==="Structure"&&["bind_with","add_bounds","add_impl_generic","filter"].includes(callee.key))
        need(self.mutable,"immutable structure");
      if(key==="Arguments.iter_mut"){
        need(self.mutable,"immutable arguments");
        return val(sig.result,self.code);
      }
      return val(sig.result,self.code+"."+callee.key+this.invoke(sig,e.args,env));
    }
    const target=this.expr(callee,env);
    need(target.call,"unknown syntax call "+target.code);
    const args=this.invoke(target.call,e.args,env);
    return val(target.call.result,target.code+args);
  }
  private expr(e:Expr,env:Map<string,Value>,expected?:string):Value{
    const read=(x:Expr)=>this.expr(x,env);
    switch(e.kind){
      case "path":{
        need(!e.path.qualifier&&e.path.args.every(a=>!a.length),"unsupported derive path");
        const id=e.path.segments.join("::"),item=env.get(id);
        if(item)return item;
        if(cases.has(id)){
          this.use(e.path.segments[0]);return val(cases.get(id)!,e.path.segments.join("."));
        }
        if(id==="None"){this.use(id);return val("Option",id);}
        if(id==="Ok"||id==="Some"){
          this.use(id);
          return {type:"function",code:id,call:id==="Ok"?fn("MetaResult","unit"):fn("Option","Tokens")};
        }
        throw SyntaxError("unknown syntax value "+id);
      }
      case "literal":{
        if(e.token==="false"||e.token==="true")return val("bool",e.token);
        const s=stringToken(e.token);need(s!==undefined,"non-string literal");
        return val("str",JSON.stringify(s));
      }
      case "tuple":need(!e.items.length,"non-unit tuple");return val("unit","undefined");
      case "call":return this.call(e,env);
      case "field":{
        const b=read(e.base),key=b.type+"."+e.key,t=fields.get(key);
        need(!e.types.length&&t,"unknown field "+key);
        return {...val(t,b.code+"."+e.key),mutable:b.mutable};
      }
      case "unary":{
        const x=read(e.value);
        if(e.op==="!")return val("bool","!"+this.checked(x,"bool"));
        if(e.op==="&")return {...x,mutable:false};
        need(e.op==="*"&&x.type==="Lifetime","invalid syntax dereference");return x;
      }
      case "binary":{
        const l=read(e.lhs);
        if(e.op==="="&&e.lhs.kind==="path"&&l.mutable)
          return val("unit",l.code+" = "+this.checked(read(e.rhs),l.type));
        need(e.op==="=="&&(l.type==="str"||l.type==="Lifetime"),"unavailable comparison");
        return val("bool",l.code+" === "+this.checked(read(e.rhs),l.type));
      }
      case "index":{
        const b=read(e.base),index=read(e.index);
        return val("Binding",this.checked(b,"Bindings")+".at("+this.checked(index,"usize")+")!");
      }
      case "macro":{
        const k=e.path.segments.join("::");
        if(k==="panic"){
          need(e.input.length===1&&stringToken(e.input[0])!==undefined,"unsupported derive panic");
          return val("never","throw Error("+JSON.stringify(stringToken(e.input[0]))+")");
        }
        if(k==="quote")return this.template(e.input,env);
        if(k==="parse_quote"||k==="syn::parse_quote"){
          this.use("parse_quote");
          if(expected==="Arguments"){
            const n=shape(e.input,"#@source"),x=n&&env.get(n.source);
            need(x?.type==="Arguments","unsupported quoted arguments");return val("Arguments",x.code+".parse_quote()");
          }
          need(e.input.length===2&&e.input[0]==="'"&&identifierToken(e.input[1]),"invalid lifetime");
          return val("Lifetime","parse_quote("+JSON.stringify(e.input.join(""))+")");
        }
        throw SyntaxError("unsupported syntax macro "+k);
      }
      case "bind":{
        need(shape(e.pattern,"syn::Data::Union(_)"),"unsupported data pattern");
        this.use("syn");
        return val("bool",this.checked(read(e.value),"Data")+".kind === syn.Data.Union");
      }
      case "closure":return this.lambda(e,env);
      case "block":{
        const block=this.branch(e,env,expected);
        return val(block.type,"(() => "+block.code+")()");
      }
      case "if":{
        need(e.no,"missing else");
        const test=this.checked(read(e.test),"bool");
        const yes=this.branch(e.yes,env,expected),no=this.branch(e.no,env,yes.type);
        return val(yes.type,"(() => {\n"+indent("if ("+test+") "+yes.code+" else "+no.code)+"\n})()");
      }
      case "try":{
        const x=read(e.value);
        need(x.type==="ValueResult"||x.type==="TokenResult","unverified residual");
        return val(x.type==="ValueResult"?"MetaValue":"Tokens",x.code);
      }
      default:throw SyntaxError("unsupported syntax expression "+e.kind);
    }
  }
  private control(e:Expr,env:Map<string,Value>):string{
    if(e.kind==="loop"){
      need(e.op==="for"&&e.pattern?.length===1&&e.input&&!e.label,"unexpected generic loop");
      const name=typeName(e.pattern[0]),inner=new Map(env);
      need(!inner.has(name),"shadowed generic");
      inner.set(name,{...val("Arg",name),mutable:true});
      const seq=this.checked(this.expr(e.input,env),"Args");
      return "for (let "+name+" of "+seq+") "+this.branch(e.body,inner,"unit").code;
    }
    need(e.kind==="match","expected match");
    const subject=this.checked(this.expr(e.value,env),"Arg"),out:Row=[];
    let wildcard=false;
    for(const arm of e.arms){
      need(!wildcard&&!arm.attrs.length&&arm.body.kind==="block","unexpected match arm");
      if(arm.pattern.join("")==="_"){
        need(!arm.guard&&!arm.body.statements.length,"nonempty default");wildcard=true;continue;
      }
      const pat=shape(arm.pattern,"syn::GenericArgument::@kind(@x)");
      need(pat&&["Type","Lifetime"].includes(pat.kind)&&!env.has(pat.x),"unsupported generic pattern");
      const inner=new Map(env),ref=subject+".value";
      inner.set(pat.x,val(pat.kind==="Type"?"Ident":"Lifetime",ref));
      const guard=arm.guard?" && "+this.checked(this.expr(arm.guard,inner),"bool"):"";
      const [line,...rest]=arm.body.statements;
      need(!rest.length&&line?.kind==="expr"&&!line.attrs.length&&line.value.kind==="binary"&&line.value.op==="=","expected replacement");
      const {lhs,rhs}=line.value;
      need(lhs.kind==="unary"&&lhs.op==="*"&&this.checked(this.expr(lhs.value,inner),"Arg")===subject&&rhs.kind==="macro"&&
        ["syn::parse_quote","parse_quote"].includes(rhs.path.segments.join("::")),"invalid argument replacement");
      const lifetime=rhs.input[0]==="'";
      if(!lifetime)need(shape(rhs.input,"#@name::@associated",{name:pat.x}),"invalid associated type quote");
      const value=lifetime?this.expr(rhs,inner).code:this.template(rhs.input,inner).code;
      out.push('if ('+subject+'.kind === "'+pat.kind+'"'+guard+') {\n'+
        indent(subject+'.replace("'+(lifetime?"Lifetime":"Type")+'", '+value+');')+'\n}');
    }
    need(wildcard&&out.length,"incomplete generic match");
    return out.join(" else ");
  }
}

// Type-check the small expression language used by Rust derive handlers.
// Callback signatures supply closure parameter types, including nested
// bindings and metadata cursors. Unrecognized receivers are never dynamic.
import {BodyReader,type Expr,type Statement} from "./body-syntax";
import {parts,type Row} from "./item-syntax";
import {indent,stringToken} from "./record-code";
import {typeName} from "./record-fields";
import {shape} from "./record-repetitions";
import {identifierToken} from "./rust";
import type {SynData} from "./syn-data";
import {generator,quoted} from "./syn-template";
import {need} from "./traversal-model";

export type Value={code:string;type:string;mutable?:boolean;countOf?:string;call?:Signature};
export type Signature={args:(string|Signature)[];result:string};
const fn=(result:string,...args:(string|Signature)[]):Signature=>({args,result});
const rules=new Map<string,Signature>(Object.entries({
  "Structure.variants":fn("VariantList"),"Variant.pat":fn("Tokens"),
  "VariantList.all":fn("bool",fn("bool","Variant")),
  "Structure.ast":fn("Input"),"Structure.add_bounds":fn("Structure","Bounds"),
  "Structure.bind_with":fn("Structure",fn("Style","Binding")),"Structure.filter":fn("Structure",fn("bool","Binding")),
  "Structure.add_impl_generic":fn("Structure","Lifetime"),"Structure.each":fn("Tokens",fn("Tokens","Binding")),
  "Structure.each_variant":fn("Tokens",fn("Tokens","Variant")),
  "Structure.bound_impl":fn("Tokens","Tokens","Tokens"),
  "Variant.bindings":fn("Bindings"),"Variant.construct":fn("Tokens",fn("Tokens","Field","usize")),
  "Binding.ast":fn("Field"),"Binding.to_token_stream":fn("Tokens"),"Attributes.iter":fn("Attributes"),
  "Attributes.for_each":fn("unit",fn("unit","Attribute")),
  "Attribute.path":fn("Path"),"Path.is_ident":fn("bool","str"),
  "Nested.parse_nested_meta":fn("MetaResult",fn("MetaResult","Nested")),
  "Path.get_ident":fn("MaybeIdent"),"MaybeIdent.cloned":fn("MaybeIdent"),
  "Attribute.parse_nested_meta":fn("MetaResult",fn("MetaResult","Nested")),
  "Nested.value":fn("ValueResult"),"MetaValue.parse":fn("TokenResult"),
  "Generics.lifetimes":fn("Lifetimes"),"Lifetimes.any":fn("bool",fn("bool","LifetimeParam")),
  "Generics.split_for_impl":fn("Split"),"Option.unwrap_or":fn("Tokens","Tokens"),
  "Arguments.iter_mut":fn("Args"),"Ident.to_string":fn("str"),
  "Identifiers.push":fn("unit","Ident"),"Fragments.push":fn("unit","Tokens"),
  "Variants.map":fn("Fragments",fn("Tokens","Variant")),
  "Variants.iter":fn("Variants"),"Span.span":fn("Span")
}));
const fields=new Map(Object.entries({
  "FieldsNamed.named":"FieldsList","FieldsUnnamed.unnamed":"FieldsList",
  "EnumData.variants":"Variants","StructData.fields":"Fields","UnionData.union_token":"Span",
  "Field.ident":"FieldIdent","Variant.ident":"Ident",
  "Input.data":"Data","Input.generics":"Generics","Input.ident":"Ident",
  "Field.attrs":"Attributes","Field.ty":"Type","Nested.path":"Path","LifetimeParam.lifetime":"LifetimeField",
  "LifetimeField.ident":"str","Arguments.args":"Arguments"
}));
const types=new Map<string,[string,string]>([
  ["&syn::Field",["Field","syn.Field"]],["TokenStream",["Tokens","TokenStream"]],["Structure<'_>",["Structure","Structure"]],
  ["(TokenStream,TokenStream)",["Pair","[TokenStream, TokenStream]"]],
  ["&Ident",["Ident","Ident"]],["&Fields",["Fields","Fields"]],
  ["&mutsynstructure::Structure<'_>",["Structure","synstructure.Structure"]],
  ["synstructure::Structure<'_>",["Structure","synstructure.Structure"]],
  ["proc_macro2::TokenStream",["Tokens","proc_macro2.TokenStream"]],
  ["&[syn::Attribute]",["Attributes","syn.Attributes"]],
  ["&'staticstr",["str","string"]],["&str",["str","string"]],
  ["bool",["bool","boolean"]],["&BindingInfo<'_>",["Binding","BindingInfo"]],
  ["syn::Lifetime",["Lifetime","syn.Lifetime"]],["syn::GenericParam",["Lifetime","syn.GenericParam"]],
  ["syn::AngleBracketedGenericArguments",["Arguments","syn.AngleBracketedGenericArguments"]]
]);
const primitive=new Map(Object.entries({str:"string",bool:"boolean",Binding:"BindingInfo",usize:"number"}));
const cases=new Map(Object.entries({"synstructure::AddBounds::Fields":"Bounds","synstructure::AddBounds::Generics":"Bounds","synstructure::BindStyle::Move":"Style",
  "synstructure::BindStyle::Ref":"Style","synstructure::BindStyle::RefMut":"Style","synstructure::BindStyle::MoveMut":"Style"}));
const val=(type:string,code:string):Value=>({type,code});
const braces=(lines:Row)=>lines.length?"{\n"+indent(lines.join("\n"))+"\n}":"{}";
export class SynCompiler {
  constructor(readonly use:(name:string)=>void,readonly notes:(at:number)=>Row,readonly data:SynData){}
  type(t:Row){
    const id=t.join(""),info=types.get(id);
    if(this.data.has(id))return {type:id,code:id};
    need(info,"unavailable syntax type "+id);
    const base=info[1].split(".")[0];
    if(info[0]==="Pair")this.use("TokenStream");
    else if(base!=="string"&&base!=="boolean")this.use(base);
    return {type:info[0],code:info[1]};
  }
  template(t:Row,locals:Map<string,Value>,gen=false):Value{
    this.use("quote");
    const lookup=(name:string,list=false)=>{
      const arg=locals.get(name);
      need(arg,"unbound interpolation "+name);
      if(list){need(["Fragments","Identifiers"].includes(arg.type),"noniterable repetition");return arg.code;}
      if(["usize","u8","u16"].includes(arg.type))return arg.code+" + '"+arg.type+"'";
      if(arg.type==="str")return "JSON.stringify("+arg.code+")";
      if(arg.type==="Binding"||arg.type==="Arguments")return arg.code+".to_token_stream()";
      need(["Tokens","Ident","Lifetime"].includes(arg.type),"unsupported quote value "+arg.type);
      return arg.code;
    };
    if(gen){
      this.use("Impl");
      return val("Impls",generator(t,lookup,this.use));
    }
    const rendered=quoted(t,lookup);
    if(rendered.includes("mapTokens("))this.use("mapTokens");
    return val("Tokens",rendered);
  }
  body(row:Row,params:Map<string,Value>,result:string){
    return this.block(new BodyReader(row).read(),params,result,undefined,row.includes("quote_spanned")).code;
  }
  private checked(v:Value,type:string){
    need(v.type===type||v.type==="never","expected "+type+" got "+v.type);
    return v.code;
  }
  private block(items:Statement[],outer:Map<string,Value>,want?:string,into?:string,spanned=false):Value{
    const env=new Map(outer),seen=new Set<string>(),out:Row=[];
    let result="unit";
    for(const [i,s] of items.entries()){
      out.push(...this.notes(s.at+1));
      need(!s.attrs.length&&s.kind!=="item","unsupported derive item");
      if(s.kind==="let"){
        need(s.value&&!s.otherwise,"missing derive assignment");
        if(s.value.kind==="match"){
          need(s.pattern.length===1&&!s.annotation,"unexpected match result pattern");
          const id=typeName(s.pattern[0]);
          need(!env.has(id),"shadowed match result");
          const resolve=this.expr(s.value.value,env);
          if(this.data.enums.has(resolve.type)){
            const match=this.enumChoice(s.value,resolve,env);
            out.push("let "+id+" = "+match.code+";");
            env.set(id,val(match.type,id));seen.add(id);continue;
          }
          out.push("let "+id+": TokenStream;");
          out.push(this.variantMatch(s.value,env,id));
          seen.add(id);env.set(id,val("Tokens",id));continue;
        }
        const annotation=s.annotation&&this.type(s.annotation);
        const x=this.expr(s.value,env,annotation?.type);
        if(annotation)this.checked(x,annotation.type);
        if(s.pattern.join("")==="_"){out.push(x.code+";");continue;}
        const pair=shape(s.pattern,"(@one,@two)");
        if(pair){
          this.checked(x,"Pair");
          const slots=[pair.one,pair.two].map(id=>{
            const key=typeName(id);
            need(!env.has(key)&&!seen.has(key),"duplicate pair binding");
            const slot=key===into?key+"_":key;
            need(!env.has(slot),"conflicting match output");
            seen.add(key);env.set(key,val("Tokens",slot));
            return slot;
          });
          out.push("let ["+slots.join(", ")+"] = "+x.code+";");
          continue;
        }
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
        const repeated=env.has(name);
        let code=name;
        if(repeated){
          const prior=env.get(name)!;
          need(prior.type!=="closure","shadowed callable");
          code=prior.code+"_";
          need(!env.has(code),"ambiguous local shadow");
        }
        seen.add(name);
        env.set(name,{...x,code,mutable:mut});
        const record=this.data.records.has(x.type);
        out.push("let "+code+(record?": "+x.type:annotation?": "+annotation.code:x.type==="Identifiers"?": Ident[]":"")+" = "+x.code+";");
        continue;
      }
      const tail=i===items.length-1&&!s.semi;
      const {value:e}=s;
      if(e.kind==="jump"){
        if(e.op==="continue"&&!e.label&&!e.value&&env.has("$loop")){
          out.push("continue;");result="never";continue;
        }
        if(e.value&&into&&e.op==="return"&&!e.label){
          const early=this.expr(e.value,env);
          need(early.type==="Spanned","unsupported early match result");
          result="never";out.push("return "+early.code+";");continue;
        }
        need(e.op==="return"&&!e.value&&!e.label&&want==="unit","unsupported early return");
        result="never";out.push("return;");continue;
      }
      if(e.kind==="if"&&!e.no){
        const test=this.checked(this.expr(e.test,env),"bool");
        const yes=this.branch(e.yes,env,"unit");
        out.push("if ("+test+") "+yes.code);
        continue;
      }
      if(e.kind==="match"&&tail&&want==="Tokens"){
        result=want;out.push(this.dataChoice(e,env));continue;
      }
      if(e.kind==="match"&&tail&&want==="Pair"){
        result=want;out.push(this.variantMatch(e,env));continue;
      }
      if(e.kind==="loop"||e.kind==="match"){
        out.push(this.control(e,env));continue;
      }
      const v=this.expr(e,env,tail?want:undefined);
      const returns=tail&&v.type!=="never"&&v.type!=="unit";
      result=tail?v.type:"unit";
      const code=spanned&&returns&&v.type==="Tokens"?"new Spanned(null, "+v.code+")":v.code;
      out.push((returns?(into?into+" = ":"return "):"")+code+";");
    }
    const x=val(spanned&&result==="Spanned"?"Tokens":result,braces(out));
    if(want)this.checked(x,want);
    return x;
  }
  private branch(e:Expr,env:Map<string,Value>,want?:string):Value{
    need(e.kind==="block"&&!e.modifier&&!e.label,"unverified closure block");
    return this.block(e.statements,env,want);
  }
  private lambda(e:Expr,env:Map<string,Value>,signature?:Signature):Value{
    need(e.kind==="closure"&&!e.move,"invalid derive closure");
    if(e.result)need(signature&&signature.result===this.type(e.result).type,"closure result differs");
    if(signature?.args.length===2&&e.params.length===1&&e.params[0][0]==="("){
      const pair=shape(e.params[0],"(@idx, @vi)");
      need(pair&&signature.args[0]==="usize"&&signature.args[1]==="Variant","unknown tuple binding");
      return this.lambda({...e,params:[[pair.idx],[pair.vi]]},env,signature);
    }
    need(!signature||signature.args.length===e.params.length,"wrong closure arity");
    const inner=new Map(env),args:string[]=[],bound=new Set<string>();
    const params=e.params.map((p,i)=>{
      const id=p[0],name=id==="_"?"_":typeName(id);
      const declared=p.length>1&&p[1]===":"?this.type(p.slice(2)):undefined;
      const expected=signature?.args[i];
      need(identifierToken(id)&&(p.length===1||declared)&&!bound.has(name),"ambiguous closure parameter");
      if(id!=="_")bound.add(name);
      const typedSpan=e.body.kind==="block"&&e.body.statements.some(s=>s.kind==="expr"&&
        s.value.kind==="macro"&&s.value.path.segments.join("::")==="quote_spanned"&&s.value.input[0]===name);
      const type=declared?.type??expected??(typedSpan?"Span":"str");
      need(typeof type==="string"&&(!expected||type===expected),"invalid closure parameter");
      const annotation=declared?.code??primitive.get(type)??(type==="Span"?"Span":undefined);
      if(type==="Span")this.use("Span");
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

      // Option<&Ident>::map_or applied to the span of its own field.
      if(callee.key==="map_or")return this.fieldSpan(callee,e.args,env);
      const self=this.expr(callee.base,env),key=self.type+"."+callee.key;
      if(key==="MaybeIdent.is_none"||key==="MaybeIdent.cloned"){
        need(!e.args.length&&!callee.types.length,"unexpected option arguments");
        return key==="MaybeIdent.cloned"?self:val("bool",self.code+" === null");
      }
      if(key==="Tokens.to_tokens"){
        this.use("ToTokens");
        const target=e.args[0];
        need(e.args.length===1&&target.kind==="unary"&&target.op==="& mut"&&!callee.types.length,"invalid token append");
        const dst=this.expr(target.value,env);
        need(dst.mutable&&dst.type==="Tokens"&&target.value.kind==="path","mutable token buffer required");
        return val("unit",dst.code+" += "+self.code);
      }
      if(key==="Streams.collect"){
        need(!e.args.length&&(!callee.types.length||callee.types.length===1&&
          this.type(callee.types[0]).type==="Tokens"),"invalid collect result");
        return val("Tokens",self.code);
      }
      if(key==="Fragments.collect"){
        need(callee.types.length===1&&callee.types[0].join("")==="Vec<_>"&&!e.args.length,"invalid syntax collect");return self;
      }
      need(!callee.types.length,"unexpected derive method parameters");
      if(key==="Bindings.iter"||key==="VariantList.iter"){
        need(!e.args.length,"invalid iterator");return self;
      }
      if(key==="VariantList.enumerate"){
        need(!e.args.length,"invalid enumeration");return val("Indexed",self.code);
      }
      if(key==="VariantList.len"||key==="Bindings.is_empty"){
        need(!e.args.length,"invalid length");
        return key==="VariantList.len"?{...val("usize",self.code+".length"),countOf:self.code}:val("bool",self.code+".length === 0");
      }
      if(key==="Indexed.map"||key==="Bindings.map"){
        const indexed=key==="Indexed.map",name=indexed?"mapIndexed":"mapBindings";
        this.use(name);
        const sig=indexed?fn("Streams",fn("Tokens","usize","Variant")):fn("Streams",fn("Tokens","Binding"));
        return val(sig.result,name+"("+self.code+", "+this.invoke(sig,e.args,env).slice(1));
      }
      if(key==="Variants.iter"||key==="FieldIdent.as_ref"||key==="FieldIdent.unwrap"||key==="FieldsList.len"||key==="Ident.to_string"){
        need(!e.args.length,"expected unary operation");
        if(key==="FieldIdent.unwrap")return val("Ident",self.code);
        if(key==="FieldsList.len")return val("usize",self.code+".length");
        if(key==="Ident.to_string")return val("str",self.code+".toString()");
        return self;
      }
      if(key==="Span.span")this.use("Spanned");
      if(key==="Structure.gen_impl"){
        const [arg]=e.args;
        need(e.args.length===1&&arg.kind==="macro"&&arg.path.segments.join("::")==="quote","unquoted generator");
        return val("Tokens",self.code+".gen_impl("+this.template(arg.input,env,true).code+")");
      }
      const sig=rules.get(key);
      need(sig,"unknown syntax operation "+key);
      if(key==="VariantList.all")return val("bool",self.code+".every"+this.invoke(sig,e.args,env));
      if(key==="Variants.map"){
        this.use("mapVariants");
        return val(sig.result,"mapVariants("+self.code+", "+this.invoke(sig,e.args,env).slice(1));
      }
      if(key==="Binding.to_token_stream")this.use("ToTokens");
      if(self.type==="Structure"&&["bind_with","add_bounds","add_impl_generic","filter"].includes(callee.key))
        need(self.mutable,"immutable structure");
      if(key==="Arguments.iter_mut"){
        need(self.mutable,"immutable arguments");
        return val(sig.result,self.code);
      }
      return val(sig.result,self.code+"."+callee.key+this.invoke(sig,e.args,env));
    }
    if(callee.kind==="path"&&callee.path.segments.join("::")==="proc_macro2::TokenStream::new"){
      need(!e.args.length&&callee.path.args.every(g=>!g.length),"invalid token constructor");
      this.use("proc_macro2");return val("Tokens",'""');
    }
    if(callee.kind==="path"&&callee.path.segments.join("::")==="Vec::new"){
      need(!e.args.length&&callee.path.args.every(g=>!g.length),"invalid vector constructor");
      return val("Identifiers","[]");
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
        const [owner,variant]=e.path.segments;
        if(e.path.segments.length===2&&this.data.enums.get(owner)?.has(variant))
          return val(owner,owner+"."+variant);
        if(id==="None"&&expected==="MaybeIdent")return val("MaybeIdent","null");
        if(cases.has(id)){
          this.use(e.path.segments[0]);return val(cases.get(id)!,e.path.segments.join("."));
        }
        if(id==="u8::MAX"){this.use("u8");return val("u8","u8.MAX");}
        if(id==="None"){this.use(id);return val("Option",id);}
        if(id==="Ok"||id==="Some"){
          this.use(id);
          return {type:"function",code:id,call:id==="Ok"?fn("MetaResult","unit"):fn("Option","Tokens")};
        }
        throw SyntaxError("unknown syntax value "+id);
      }
      case "struct":{
        const name=e.path.segments.join("::"),record=this.data.records.get(name);
        need(record&&!e.base&&!e.defaults&&!e.path.qualifier&&e.path.args.every(a=>!a.length),"unknown local state");
        const pending=new Map(record);
        const parts=e.fields.map(f=>{
          const type=pending.get(f.name);
          need(type&&f.value&&!f.attrs.length,"incomplete struct expression");
          pending.delete(f.name);return f.name+": "+this.checked(this.expr(f.value,env,type),type);
        });
        need(!pending.size,"missing local fields");
        return val(name,"{ "+parts.join(", ")+" }");
      }
      case "cast":{
        need(e.target.join("")==="usize","invalid integer conversion");
        return val("usize",this.checked(read(e.value),"u8"));
      }
      case "literal":{
        if(/^(?:0|[1-9][0-9]*)(?:usize)?$/.test(e.token))return val("usize",e.token.replace(/usize$/,""));
        if(e.token==="false"||e.token==="true")return val("bool",e.token);
        const s=stringToken(e.token);need(s!==undefined,"non-string literal");
        return val("str",JSON.stringify(s));
      }
      case "tuple":
        if(!e.items.length)return val("unit","undefined");
        need(e.items.length===2,"unexpected syntax tuple");
        return val("Pair","["+e.items.map(x=>this.checked(read(x),"Tokens")).join(", ")+"]");
      case "call":return this.call(e,env);
      case "field":{
        const b=read(e.base),key=b.type+"."+e.key,t=fields.get(key);
        const prop=this.data.records.get(b.type)?.get(e.key);
        if(prop&&!e.types.length)return {...val(prop,b.code+"."+e.key),mutable:b.mutable};
        if(key==="Attribute.meta"&&!e.types.length)return val("Attribute",b.code);
        if(key==="Binding.binding"&&!e.types.length)return val("Ident",b.code+".to_token_stream()");
        if(key==="Variant.fields"&&!e.types.length)return val("Fields",b.code);
        if(t==="FieldsList"&&!e.types.length)return val(t,b.code+".fields");
        need(!e.types.length&&t,"unknown field "+key);
        return {...val(t,b.code+"."+e.key),mutable:b.mutable};
      }
      case "unary":{
        const x=read(e.value);
        if(e.op==="!")return val("bool","!"+this.checked(x,"bool"));
        if(e.op==="&")return {...x,mutable:false};
        if(e.op==="& mut"){need(x.mutable,"invalid mutable borrow");return x;}
        need(e.op==="*"&&x.type==="Lifetime","invalid syntax dereference");return x;
      }
      case "binary":{
        const l=read(e.lhs);
        if(e.op==="+="&&e.lhs.kind==="path"&&l.mutable&&l.type==="usize")
          return val("unit",l.code+" += "+this.checked(read(e.rhs),"usize"));
        if(e.op==="<"&&l.type==="usize")return val("bool",l.code+" < "+this.checked(read(e.rhs),"usize"));
        if(e.op==="="&&(e.lhs.kind==="path"||e.lhs.kind==="field")&&l.mutable)
          return val("unit",l.code+" = "+this.checked(read(e.rhs),l.type));
        need(e.op==="=="&&(l.type==="str"||l.type==="Lifetime"||l.type==="usize"),"unavailable comparison");
        return val("bool",l.code+" === "+this.checked(read(e.rhs),l.type));
      }
      case "index":{
        const b=read(e.base),index=read(e.index);
        return val("Binding",this.checked(b,"Bindings")+".at("+this.checked(index,"usize")+")!");
      }
      case "macro":{
        const k=e.path.segments.join("::");
        if(k==="format")return this.format(e.input,env);
        if(k==="vec"){
          const items=new BodyReader(e.input).read(),first=items[0];
          need(items.length===1&&first.kind==="expr"&&!first.semi&&!first.attrs.length,"unsupported initial vector");
          return val("Fragments","["+this.checked(this.expr(first.value,env),"Tokens")+"]");
        }
        if(k==="format_ident"){
          this.use("format_ident");
          const literal=e.input.length===1&&stringToken(e.input[0]);
          const fmt=literal&&/^([a-zA-Z_][a-zA-Z0-9_]*)\{([a-zA-Z_]\w*)\}$/.exec(literal);
          const counter=fmt?env.get(fmt[2]):undefined;
          need(fmt&&counter?.type==="usize","unverified identifier format");
          return val("Ident","format_ident("+JSON.stringify(fmt[1])+" + "+counter.code+")");
        }
        if(k==="quote_spanned"){
          this.use("quote_spanned");
          const span=env.get(e.input[0]);
          need(span?.type==="Span"&&e.input[1]==="=>","unsupported span");
          return val("Spanned","quote_spanned("+span.code+", "+this.template(e.input.slice(2),env).code+")");
        }
        if(k==="panic"){
          need(e.input.length===1&&stringToken(e.input[0])!==undefined,"unsupported derive panic");
          return val("never","throw Error("+this.format(e.input,env).code+")");
        }
        if(k==="quote")return this.template(e.input,env);
        if(k==="parse_quote"||k==="syn::parse_quote"){
          this.use("parse_quote");
          if(expected==="Arguments"){
            const n=shape(e.input,"#@source"),x=n&&env.get(n.source);
            need(x?.type==="Arguments","unsupported quoted arguments");return val("Arguments",x.code+".parse_quote()");
          }
          if(expected==="Lifetime"&&e.input[0]==="#"&&e.input[2]===":"){
            need(env.get(e.input[1])?.type==="Tokens"&&/^(?:::)?\w+(?:::\w+)*(?:<'\w+>)?$/.test(e.input.slice(3).join("")),
              "unsupported type parameter");
            return val("Lifetime","parse_quote("+this.template(e.input,env).code+")");
          }
          need(e.input.length===2&&e.input[0]==="'"&&identifierToken(e.input[1]),"invalid lifetime");
          return val("Lifetime","parse_quote("+JSON.stringify(e.input.join(""))+")");
        }
        throw SyntaxError("unsupported syntax macro "+k);
      }
      case "bind":{
        if(shape(e.pattern,"syn::Type::Reference(_)")){
          need(e.value.kind==="field"&&e.value.key==="ty"&&!e.value.types.length,"expected field type");
          return val("bool",this.checked(read(e.value.base),"Field")+".is_reference()");
        }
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
        const yes=this.branch(e.yes,env,expected);
        const no=e.no.kind==="if"?this.optionalArm(e.no,env,yes.type):this.branch(e.no,env,yes.type);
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
  private enumChoice(e:Extract<Expr,{kind:"match"}>,input:Value,env:Map<string,Value>):Value{
    const pending=new Set(this.data.enums.get(input.type));
    let type="";
    const options=e.arms.map(arm=>{
      const p=shape(arm.pattern,"@id::@key");
      need(p&&!arm.attrs.length&&!arm.guard&&p.id===input.type&&pending.delete(p.key),"invalid local enum arm");
      const v=this.expr(arm.body,env);
      need(v.type==="Bounds"&&(!type||type===v.type),"expected bound mode");
      type=v.type;return {name:p.key,value:v.code};
    });
    need(!pending.size,"incomplete local enum match");
    const last=options.pop()!;
    return val(type,options.map(x=>input.code+" === "+input.type+"."+x.name+" ? "+x.value+" : ").join("")+last.value);
  }
  private dataChoice(e:Extract<Expr,{kind:"match"}>,env:Map<string,Value>):string{
    const code=this.checked(this.expr(e.value,env),"Data");
    this.use("syn");
    const pending=new Set(["Struct","Enum","Union"]);
    const arms=e.arms.map(arm=>{
      const p=shape(arm.pattern,"syn::Data::@kind(_)");
      need(p&&pending.delete(p.kind)&&!arm.guard&&!arm.attrs.length,"expected syntax data case");
      const block=arm.body.kind==="block"?this.branch(arm.body,env,"Tokens").code:
        this.block([{kind:"expr",at:arm.body.at,end:arm.body.end,attrs:[],value:arm.body,semi:false}],env,"Tokens").code;
      return "case syn.Data."+p.kind+": "+block;
    });
    need(!pending.size,"non-exhaustive data match");
    return "switch ("+code+".kind) "+braces(arms);
  }
  private optionalArm(e:Extract<Expr,{kind:"if"}>,env:Map<string,Value>,type:string){
    need(e.test.kind==="bind"&&e.no,"incomplete if let");
    const match=shape(e.test.pattern,"Some(@name)");
    need(match,"invalid option pattern");
    const id=typeName(match.name),x=this.checked(this.expr(e.test.value,env),"MaybeIdent");
    need(!env.has(id),"shadowed option");
    const inner=new Map(env);inner.set(id,val("Ident",id));
    const yes=this.branch(e.yes,inner,type),no=this.branch(e.no,env,type);
    return val(type,braces(["const "+id+" = "+x+";","if ("+id+" !== null) "+yes.code+" else "+no.code]));
  }
  private zipped(pattern:Row,input:Expr,body:Expr,env:Map<string,Value>){
    const p=shape(pattern,"(@idx, @value)");
    need(p&&input.kind==="call"&&input.args.length===1&&input.callee.kind==="field"&&input.callee.key==="zip"&&
      !input.callee.types.length&&input.callee.base.kind==="group","expected zipped range");
    const r=input.callee.base.inner;
    need(r.kind==="range"&&!r.stop&&r.op===".."&&r.start?.kind==="literal"&&/^0u(?:8|16)$/.test(r.start.token),
      "unsupported index range");
    const source=this.checked(this.expr(input.args[0],env),"VariantList");
    const inner=new Map(env),idx=typeName(p.idx),name=typeName(p.value);
    need(idx!==name&&!env.has(idx)&&!env.has(name),"duplicate enumeration variables");
    const type=r.start.token.slice(1);
    need(env.get("$max")?.countOf===source&&Number(env.get("$max")?.code)<=(type==="u8"?256:65536),"index type too small");
    inner.set(idx,val(type,idx));inner.set(name,val("Variant",name));
    return "for (const ["+idx+", "+name+"] of "+source+".entries()) "+this.branch(body,inner,"unit").code;
  }
  private countChoice(e:Extract<Expr,{kind:"match"}>,input:Value,env:Map<string,Value>){
    let next=0;
    const out=e.arms.map(arm=>{
      const p=arm.pattern.join("").match(/^(\d+)(?:(\.\.=)(\d+)|(\.\.))?$/);
      need(p&&!arm.guard&&!arm.attrs.length&&Number(p[1])===next,"expected exhaustive integer intervals");
      const max=p[4]?Infinity:Number(p[3]??p[1]),inner=new Map(env);
      need(max>=next,"inverted range");next=max+1;
      inner.set("$max",{...val("usize",String(max)),countOf:input.mutable?undefined:input.countOf});
      let block:string;
      if(arm.body.kind==="block")block=this.branch(arm.body,inner,"unit").code;
      else block=braces([this.checked(this.expr(arm.body,inner),"never")+";"]);
      const op=p[3]?" <= ":" === ";
      return (Number.isFinite(max)?"if ("+input.code+op+max+") ":"")+block;
    });
    need(next===Infinity,"incomplete integer match");
    return out.join(" else ");
  }
  private fieldSpan(callee:Extract<Expr,{kind:"field"}>,args:Expr[],env:Map<string,Value>){
    const [fallback,mapper]=args;
    const chain=(x:Expr,method:string)=>{
      need(x?.kind==="call"&&!x.args.length&&x.callee.kind==="field"&&!x.callee.types.length&&
        x.callee.key===method,"expected zero-argument "+method);
      return x.callee.base;
    };
    need(args.length===2&&!callee.types.length&&mapper.kind==="closure"&&!mapper.move&&!mapper.result&&
      mapper.params.length===1&&mapper.params[0].length===1,"invalid span mapping");
    const ident=chain(callee.base,"as_ref"),ty=chain(fallback,"span"),id=chain(mapper.body,"span");
    need(id.kind==="path"&&id.path.segments.join("::")===mapper.params[0][0]&&!id.path.qualifier&&
      id.path.args.every(a=>!a.length)&&ident.kind==="field"&&ident.key==="ident"&&!ident.types.length&&
      ty.kind==="field"&&ty.key==="ty"&&!ty.types.length&&ident.base.kind==="path"&&ty.base.kind==="path","unknown field span selection");
    const a=this.checked(this.expr(ident.base,env),"Field"),b=this.checked(this.expr(ty.base,env),"Field");
    this.use("Spanned");return val("Span",a+".nameSpan ?? "+b+".typeSpan");
  }
  private format(row:Row,env:Map<string,Value>){
    const [fmt,...args]=parts(row);
    const pattern=fmt?.length===1?stringToken(fmt[0]):undefined;
    need(pattern!==undefined,"expected literal format string");
    const values=args.map(a=>{
      const items=new BodyReader(a).read(),arg=items[0];
      need(items.length===1&&arg.kind==="expr"&&!arg.attrs.length&&!arg.semi,"invalid format argument");
      return this.expr(arg.value,env);
    });
    const code:Row=[];let pos=0,at=0;
    for(const match of pattern.matchAll(/\{\{|\}\}|\{([a-zA-Z_]\w*|)\}|[{}]/g)){
      const token=match[0];
      if(match.index!>at)code.push(JSON.stringify(pattern.slice(at,match.index)));
      if(token==="{{"||token==="}}")code.push(JSON.stringify(token[0]));
      else{
        need(match[1]!==undefined,"unsupported format specifier");
        const v=match[1]?env.get(match[1]):values[pos++];
        need(v&&(v.type==="str"||v.type==="usize"),"unavailable format argument");
        code.push(v.type==="str"?v.code:"String("+v.code+")");
      }
      at=match.index!+token.length;
    }
    need(pos===args.length,"unused format arguments");
    if(at<pattern.length||!code.length)code.push(JSON.stringify(pattern.slice(at)));
    return val("str",code.join(" + "));
  }
  private sliceMatch(e:Extract<Expr,{kind:"match"}>,input:Value,env:Map<string,Value>,into:string){
    const out:Row=[];
    const source="variantsOf_"+into;
    need(!env.has(source),"ambiguous variant slice");
    out.push("const "+source+" = "+input.code+";");
    let fallback=false;
    for(const arm of e.arms){
      need(!fallback&&!arm.attrs.length,"unreachable or attributed variant slice");
      const pattern=arm.pattern,inner=new Map(env),lines:Row=[];
      const single=shape(pattern,"[@item]"),empty=pattern.join("")==="[]";
      fallback=!single&&!empty;
      let cond="";
      if(!fallback)cond=source+".length === "+(single?"1":"0");
      const id=single?.item??(fallback&&pattern.length===1&&identifierToken(pattern[0])?pattern[0]:"");
      need(!fallback||!!id,"unsupported variant slice binding");
      if(id&&id!=="_"){
        const name=typeName(id);
        need(!env.has(name)&&name!==source&&name!==into,"conflicting slice binding");
        const value=source+(single?"[0]":"");
        inner.set(name,val(single?"Variant":"VariantList",value));
        if(arm.guard){
          need(!fallback,"guarded slice fallback");
          cond+=" && "+this.checked(this.expr(arm.guard,inner),"bool");
        }
        inner.set(name,val(single?"Variant":"VariantList",name));
        lines.push("const "+name+" = "+value+";");
      }else need(!arm.guard,"unbound guard");
      const items:Statement[]=arm.body.kind==="block"?arm.body.statements:
        [{kind:"expr",attrs:[],at:arm.body.at,end:arm.body.end,value:arm.body,semi:false}];
      const b=this.block(items,inner,"Tokens",into);
      lines.push(b.code.slice(2,-2).replace(/^    /gm,""));
      out.push((out.length===1?"":"else ")+(fallback?"":"if ("+cond+") ")+braces(lines));
    }
    need(fallback,"incomplete slice match");
    return out.join("\n");
  }
  private variantMatch(e:Extract<Expr,{kind:"match"}>,env:Map<string,Value>,into?:string){
    const input=this.expr(e.value,env),data=input.type==="Data";
    if(input.type==="VariantList"&&into)return this.sliceMatch(e,input,env,into);
    need((data||input.type==="Fields")&&data===!!into,"unexpected syntax match");
    const id=input.type,remaining=new Set(data?["Struct","Enum","Union"]:["Named","Unnamed","Unit"]);
    this.use(id);
    const clauses=e.arms.map(arm=>{
      const p=shape(arm.pattern,"@set::@item(@name)")??shape(arm.pattern,"@set::@item");
      need(p&&p.set===id&&remaining.delete(p.item)&&!arm.guard&&!arm.attrs.length&&
        !!p.name===(p.item!=="Unit"),"unsupported derive arm");
      const inner=new Map(env);
      const prefix:Row=[];
      if(p.name){
        const name=typeName(p.name);
        need(!inner.has(name),"duplicate match binding");
        prefix.push("const "+name+" = "+input.code+";");
        inner.set(name,val(data?p.item+"Data":"Fields"+p.item,name));
      }
      const items:Statement[]=arm.body.kind==="block"?arm.body.statements:
        [{kind:"expr",attrs:[],at:arm.body.at,end:arm.body.end,value:arm.body,semi:false}];
      const block=this.block(items,inner,into?"Tokens":"Pair",into);
      const finish=into&&block.type!=="never"?["break;"]:[];
      return "case "+id+"."+p.item+": "+braces([...prefix,block.code.slice(2,-2).replace(/^    /gm,""),...finish]);
    });
    need(!remaining.size,"incomplete match");
    return "switch ("+input.code+".kind) "+braces(clauses);
  }
  private control(e:Expr,env:Map<string,Value>):string{
    if(e.kind==="loop"){
      if(e.op==="for"&&e.pattern&&e.input&&!e.label&&e.pattern.length>1)return this.zipped(e.pattern,e.input,e.body,env);
      need(e.op==="for"&&e.pattern?.length===1&&e.input&&!e.label,"unexpected generic loop");
      const name=typeName(e.pattern[0]),inner=new Map(env);
      need(!inner.has(name),"shadowed generic");
      if(e.input.kind==="range"){
        const r=e.input;
        need(r.op===".."&&r.start?.kind==="literal"&&r.start.token==="0"&&r.stop,"expected field indices");
        const limit=this.checked(this.expr(r.stop,env),"usize");
        inner.set(name,val("usize",name));
        return "for (let "+name+" = 0; "+name+" < "+limit+"; "+name+"++) "+this.branch(e.body,inner,"unit").code;
      }
      const iterable=this.expr(e.input,env);
      if(iterable.type==="Attributes"){
        inner.set(name,val("Attribute",name));inner.set("$loop",val("unit",""));
        return "for (let "+name+" of "+iterable.code+".items) "+this.branch(e.body,inner,"unit").code;
      }
      if(iterable.type==="FieldsList"){
        inner.set(name,val("Field",name));
        return "for (let "+name+" of "+iterable.code+") "+this.branch(e.body,inner,"unit").code;
      }
      inner.set(name,{...val("Arg",name),mutable:true});
      const seq=this.checked(iterable,"Args");
      return "for (let "+name+" of "+seq+") "+this.branch(e.body,inner,"unit").code;
    }
    need(e.kind==="match","expected match");
    const input=this.expr(e.value,env);
    if(input.type==="usize")return this.countChoice(e,input,env);
    const subject=this.checked(input,"Arg"),out:Row=[];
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

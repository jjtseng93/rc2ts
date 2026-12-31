import type {Expr} from "./body-syntax";
import {parts,type Row} from "./item-syntax";
import {indent,stringToken} from "./record-code";
import {shape} from "./record-repetitions";
import {cases,members} from "./syn-items-api";
import {ModelBody} from "./syn-model-body";
import {expectKind,generic,type Env,type Value,value} from "./syn-model-types";
import {bind,macroArg,path,requireLocal} from "./syn-model-values";
import {need} from "./traversal-model";

export const brace=(code:string)=>"{\n"+indent(code)+"\n}";
export const stream="proc_macro::TokenStream";
const quoted=new Set(["Attribute","Visibility","Path","Generics","ImplItem","TraitItem","Type","Signature","Ident","WhereClause"]);
const readers=new Map([["Visibility","visibility"],["Path","path"],["Type","type"],["Generics","generics"],
  ["Option<WhereClause>","where_clause"],["ImplItem","item"]]);
const variants=cases.get("TraitItem")!;
const plain=new Set([...variants.values(),"PatIdent"]);

export abstract class ItemValues extends ModelBody {
  protected readonly localNames=new Set<string>();
  protected local(env:Env,name:string,v:Value,mutable=false){
    const id=bind(env,name,v,mutable);
    this.localNames.add(id);
    return id;
  }
  protected abstract closure(body:Expr,env:Env,expected?:string):Value;
  protected override expr(e:Expr,env:Env,hint?:string):Value{
    if(e.kind==="field"){
      need(!e.types.length,"unexpected syn field arguments");
      const recv=this.expr(e.base,env);
      if(recv.kind==="Path"&&e.key==="segments")return value("Segments",recv.code+".segments");
      if(recv.kind==="PathSegment"&&e.key==="ident")return value("SegmentIdent",recv.code+".ident");
      const t=members.get(recv.kind)?.get(e.key);
      need(t,"unknown syntax field "+recv.kind+"."+e.key);
      this.m.api.check("syn::"+recv.kind);
      return {kind:t,code:recv.code+"."+e.key,mutable:recv.mutable,borrow:recv.borrow};
    }
    if(e.kind==="index"){
      const list=expectKind(this.expr(e.base,env),"Segments"),i=this.expr(e.index,env);
      return value("PathSegment",list+"["+expectKind(i,"i32")+"]");
    }
    if(e.kind==="path"&&hint&&generic(hint,"Option")&&path(e.path)==="None"){
      this.m.standard("None");return value(hint,"null");
    }
    if(e.kind==="unary"&&e.op==="*"){
      const box=this.expr(e.value,env),kind=generic(box.kind,"Box");
      this.m.standard("Box");
      need(kind,"expected box");
      return {...box,kind};
    }
    if(e.kind==="binary"){
      const a=this.expr(e.lhs,env),b=this.expr(e.rhs,env,a.kind);
      if(e.op==="="){
        need(a.mutable&&a.kind==="Box<Pat>"&&e.lhs.kind==="field"&&!b.borrow,"invalid syntax update");
        return value("()",a.code+" = "+expectKind(b,a.kind));
      }
      if(e.op==="&&"||e.op==="||")return value("bool","("+expectKind(a,"bool")+" "+e.op+" "+expectKind(b,"bool")+")");
      need((e.op==="=="||e.op==="!=")&&a.kind==="SegmentIdent","unsupported syntax comparison");
      return value("bool",a.code+" "+e.op+"= "+expectKind(b,"str"));
    }
    if(e.kind==="struct"){
      const key=path(e.path),schema=members.get(key);
      if(schema){
        this.m.api.check(key);
        need(plain.has(key)&&!e.defaults&&!e.base,"unsupported syntax construction "+key);
        const pending=new Map(schema);
        const args=e.fields.map(f=>{
          const k=pending.get(f.name);
          need(k&&!f.attrs.length&&pending.delete(f.name),"unknown syntax constructor field "+f.name);
          const v=f.value?this.expr(f.value,env,k):requireLocal(env,f.name);
          need(!v.borrow||k.startsWith("Token![")||k.startsWith("Option<Token!["),"borrowed syntax constructor value "+f.name);
          const code=expectKind(v,k);
          return code===f.name?code:f.name+": "+code;
        });
        need(!pending.size,"missing syntax fields "+[...pending].join(","));
        return value(key,"new "+this.api(key)+"("+brace(args.join(",\n"))+")");
      }
    }
    if(e.kind==="macro"){
      const key=path(e.path);
      if(key==="quote"){
        this.m.api.check(key);this.api("TokenStream");
        const code=this.m.view.template(this.offset+e.end,e.input,(name,list)=>{
          const slot=requireLocal(env,name);
          if(list){
            need(["Vec<Attribute>","Vec<ImplItem>","Vec<TraitItem>"].includes(slot.kind),"non-iterable quote "+name);
            return slot.code;
          }
          if(slot.kind==="Option<WhereClause>")return slot.code+' ?? ""';
          need(quoted.has(slot.kind),"non-quotable syntax "+name);
          return slot.code;
        },true,undefined,(list,sep)=>this.api("join")+"("+list+", "+sep+")");
        return value("proc_macro2::TokenStream",code);
      }
      if(key==="matches"){
        this.m.standard("matches");
        const [subject,pat,...extra]=parts(e.input),k=shape(pat??[],"ReceiverKind::@id(..)");
        need(subject&&!extra.length&&k&&(k.id==="Reference"||k.id==="Typed"),"unexpected receiver pattern");
        this.m.api.check("ReceiverKind");
        const input=expectKind(this.expr(macroArg(subject),env),"ReceiverKind");
        return value("bool","("+input+" === "+this.api("ReceiverKind")+"."+k.id+")");
      }
      if(key==="vec"&&hint==="Vec<Attribute>"&&!e.input.length){
        this.m.standard("vec");return value(hint,"[]");
      }
      if(key==="format"&&e.input.length===1){
        this.m.standard(key);
        const s=stringToken(e.input[0]);
        need(s!==undefined,"invalid format string");
        const args:Row=[];
        let at=0;
        for(const t of s.matchAll(/\{([\p{ID_Start}_]\p{ID_Continue}*)\}/gu)){
          const text=s.slice(at,t.index),v=requireLocal(env,t[1]);
          need(!/[{}]/.test(text)&&v.kind==="usize","unsupported item format");
          args.push(JSON.stringify(text),v.code);at=t.index+t[0].length;
        }
        need(!/[{}]/.test(s.slice(at)),"unsupported item format suffix");
        if(at<s.length||!args.length)args.push(JSON.stringify(s.slice(at)));
        return value("String",args.join(" + "));
      }
      throw SyntaxError("unknown item macro "+key);
    }
    if(e.kind==="try"){
      const call=e.value;
      need(this.handler.parser&&call.kind==="call"&&call.callee.kind==="field","unexpected parse propagation");
      const c=call.callee,recv=expectKind(this.expr(c.base,env),"ParseStream");
      if(c.key==="call"&&!c.types.length&&call.args.length===1&&call.args[0].kind==="path"&&
          path(call.args[0].path)==="Attribute::parse_outer"){
        this.m.api.check("Attribute");
        return value("Vec<Attribute>",this.api("Attribute")+".parse_outer("+recv+")");
      }
      need(c.key==="parse"&&c.types.length<=1&&!call.args.length,"invalid syn::parse call");
      const kind=c.types[0]?.join("")??hint;
      need(kind,"unresolved parse type");
      if(kind.startsWith("Token![")&&kind.endsWith("]")){
        const word=kind.slice(7,-1);
        this.m.api.token(word);
        return value(kind,recv+".token("+JSON.stringify(word)+")");
      }
      const method=readers.get(kind);
      need(method,"unsupported syn::Parse "+kind);
      this.m.type(kind);
      return value(kind,recv+"."+method+"()");
    }
    if(e.kind==="call")return this.application(e,env,hint);
    need(["path","literal","group","unary","struct"].includes(e.kind),"unsupported syn expression "+e.kind);
    return super.expr(e,env,hint);
  }
  private application(e:Extract<Expr,{kind:"call"}>,env:Env,hint?:string):Value{
    const {callee:c,args}=e;
    if(c.kind==="macro"){
      need(path(c.path)==="Token"&&c.input.join("")===";"&&args.length===1,"unsupported token construction");
      this.m.api.token(";");
      return value("Token![;]",this.api("Token")+'[";"]('+expectKind(this.expr(args[0],env),"Span")+")");
    }
    if(c.kind==="path"){
      const key=path(c.path);
      need(!env.has(key),"shadowed item function");
      const f=this.m.methods.get(key);
      if(f)return this.invoke(f,env,args);
      if(key==="Ok"&&this.handler.parser&&args.length===1){
        this.m.standard("Ok");
        const v=expectKind(this.expr(args[0],env),this.handler.result);
        return value(this.handler.result,this.handler.args[0].name+".complete("+v+")");
      }
      if(key==="Default::default"&&hint&&["FnModifiers","ConstModifiers","TypeModifiers"].includes(hint)&&!args.length){
        this.m.standard("Default");
        return value(hint,this.api("Modifiers")+".default()");
      }
      if(key==="Punctuated::new"&&hint==="Punctuated<TypeParamBound,Token![+]>"&&!args.length){
        this.m.api.check("Punctuated");return value(hint,this.api("Punctuated")+".new()");
      }
      if(key==="Vec::new"&&hint&&generic(hint,"Vec")&&!args.length){
        this.m.type(hint);return value(hint,"[]");
      }
      if(key==="Some"&&args.length===1&&hint==="Option<Token![;]>"){
        this.m.standard("Some");
        return value(hint,expectKind(this.expr(args[0],env),"Token![;]"));
      }
      if(key==="Box::new"&&args.length===1){
        this.m.standard("Box");
        return value("Box<Pat>",expectKind(this.expr(args[0],env),"Pat"));
      }
      if(key==="Pat::Ident"&&args.length===1){
        this.m.api.check("Pat");
        return value("Pat",expectKind(this.expr(args[0],env),"PatIdent"));
      }
      if(key==="Ident::new"&&args.length===2){
        this.m.api.check("Ident");
        const word=this.expr(args[0],env);
        need(word.borrow==="shared","expected borrowed text");
        return value("Ident",this.api("Ident")+".new("+expectKind(word,"str")+", "+expectKind(this.expr(args[1],env),"Span")+")");
      }
      const [owner,tag]=c.path.segments,k=variants.get(tag);
      need(owner==="TraitItem"&&c.path.segments.length===2&&k&&args.length===1,"unknown syn function "+key);
      this.m.api.check(owner);
      return value(owner,this.api(owner)+"."+tag+"("+expectKind(this.expr(args[0],env),k)+")");
    }
    need(c.kind==="field"&&!c.types.length,"invalid syntax method");
    const recv=this.expr(c.base,env),{kind,code}=recv,method=c.key;
    if(!args.length){
      if(method==="into"&&kind==="proc_macro2::TokenStream"){
        this.m.standard("Into");return value(stream,code);
      }
      if(method==="clone"&&["Signature","Ident","Generics","Type","Macro","proc_macro2::TokenStream","Attribute"].includes(kind)){
        this.m.standard("Clone");return value(kind,code+".clone()");
      }
      if(method==="span"&&["Block","Box<Pat>"].includes(kind)){
        this.m.api.check("Spanned");
        return value("Span",kind==="Block"?code+".span()":this.api("patternSite")+"("+code+")");
      }
      if(method==="path"&&kind==="Attribute")return value("Path",code+".path()");
      if(method==="take"&&generic(kind,"Option")&&recv.mutable&&c.base.kind==="field"){
        need(["by_ref","mutability","subpat"].includes(c.base.key),"unsupported syntax take");
        return value(kind,code+".take()");
      }
      if(kind==="ParseStream"&&method==="is_empty")return value("bool",code+".is_empty()");
      if(method==="iter"&&kind==="Vec<ImplItem>")return value("Iterator<&ImplItem>",code);
      if(method==="into_iter"&&kind==="[Attribute]")return value("Iterator<&Attribute>",code);
      if(method==="cloned"&&kind==="Iterator<&Attribute>")return value("Iterator<Attribute>",this.api("cloned")+"("+code+")");
      if(method==="collect"&&generic(kind,"Iterator")){
        const inner=generic(kind,"Iterator")!;
        need(inner==="Attribute"||inner==="TraitItem","unsupported syntax collection");
        return value("Vec<"+inner+">",code);
      }
      if(method==="iter_mut"&&kind==="Punctuated<FnArg,Token![,]>"&&recv.mutable)
        return value("Iterator<&mut FnArg>",code);
      if(method==="enumerate"&&kind==="Iterator<&mut FnArg>")return value("Enumerate<&mut FnArg>",code+".entries()");
    }
    if(method==="push"&&args.length===1&&recv.mutable){
      const elem=generic(kind,"Vec");
      need(elem,"expected mutable Vec");
      return value("()",code+".push("+expectKind(this.expr(args[0],env,elem),elem)+")");
    }
    if((method==="filter"&&kind==="Iterator<Attribute>"||method==="map"&&kind==="Iterator<&ImplItem>")&&args.length===1){
      const a=args[0],filter=method==="filter";
      need(a.kind==="closure"&&!a.move&&!a.result&&a.params.length===1&&a.params[0].length===1,"unexpected syntax closure");
      const nested=new Map(env),elem=filter?"Attribute":"ImplItem";
      const id=this.local(nested,a.params[0][0],{kind:elem,code:"",borrow:"shared"});
      const body=this.closure(a.body,nested,filter?"bool":"TraitItem");
      const start=filter?code+".filter(":this.api("map")+"("+code+", ";
      return value(filter?kind:"Iterator<"+body.kind+">",start+id+" => "+brace(body.code)+")");
    }
    throw SyntaxError("unsupported syntax method "+kind+"."+method);
  }
}

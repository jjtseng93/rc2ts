import {bodyDeclarations,type FnItem,type Item} from "./body-declarations";
import type {Row} from "./item-syntax";
import {sameBinding} from "./input-shapes";
import {typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {shape} from "./record-repetitions";
import {rustTokens} from "./rust";
import {SynApi,type SyntaxRoutes} from "./syn-parser-api";
import {SynSource} from "./syn-source";
import {need} from "./traversal-model";

export type Variable={name:string;kind:string;borrow?:"mut"|"shared";mutable?:boolean};
export type Value={kind:string;code:string;mutable?:boolean;borrow?:"mut"|"shared";sequence?:boolean};
export type Env=Map<string,Value>;
export type Handler={fn:FnItem;owner?:string;name:string;parser:boolean;args:Variable[];result:string};
export const value=(kind:string,code:string):Value=>({kind,code});
export const generic=(kind:string,container:string)=>kind.startsWith(container+"<")&&kind.endsWith(">")
  ?kind.slice(container.length+1,-1):undefined;
export function expectKind(v:Value,kind:string){
  need(v.kind===kind||kind==="str"&&v.kind==="String","expected "+kind+" not "+v.kind);
  return v.code;
}
const kinds=new Map(Object.entries({
  "String":"string","str":"string","bool":"boolean","u32":"u32","usize":"usize","()":"void",
  "(TokenStream,Vec<syn::Error>)":"{ output: TokenStream, errors: syn.Error[] }","Vec<syn::Error>":"syn.Error[]",
  "syn::Error":"syn.Error","ParseStream<'_>":"ParseStream","ParseStream":"ParseStream",
  "Ident":"Ident","Expr":"Expr","Macro":"Macro","LitStr":"LitStr","Span":"Span","TokenStream":"TokenStream"
}));
export class SyntaxModel {
  readonly api:SynApi;
  readonly view:SynSource;
  readonly records=new Map<string,Map<string,string>>();
  readonly variants=new Map<string,Map<string,Row>>();
  readonly parsers=new Set<string>();
  readonly keywords=new Map<string,Set<string>>();
  readonly defaults=new Set<string>();
  readonly methods=new Map<string,Handler>();
  readonly names=new Set<string>();
  private orderedMap=false;
  readonly items:Item[];
  byValue(name:string){
    if(!this.records.has(name)||this.defaults.has(name))return false;
    for(const h of this.methods.values())if(h.owner===name&&h.fn.receiver)return false;
    return true;
  }
  constructor(readonly ctx:RecordIndex,source:string,tokens:Row,extra?:SyntaxRoutes){
    this.view=new SynSource(source);
    const scope=ctx.scope;
    this.items=bodyDeclarations(tokens);
    const uses=this.items.flatMap(x=>x.kind==="use"?x.uses:[]);
    this.api=new SynApi(scope,uses.filter(u=>{
      if(u.path.join("::")!=="indexmap::IndexMap")return true;
      const b=scope.find(u.path);
      need(!u.glob&&!u.vis&&!u.selfImport&&u.local==="IndexMap"&&b?.kind==="struct"&&
        b.owner.id==="indexmap::map"&&b.owner.registry?.startsWith("indexmap-2.")&&
        sameBinding(scope.find([u.local]),b),"unverified ordered map");
      const source=b.owner.packageTokens?.();
      for(const sig of ["pub fn with_capacity(n:usize)->Self","pub fn len(&self)->usize",
        "pub fn insert(&mut self,key:K,value:V)->Option<V>","pub fn get<Q>(&self,key:&Q)->Option<&V>"]){
        const row=rustTokens(sig);
        need(source?.some((t,i)=>t===row[0]&&row.every((x,j)=>x===source[i+j])),"unverified ordered map signature");
      }
      this.orderedMap=true;
      return false;
    }),extra);
    for(const d of this.items){
      need(!d.modifiers.length&&(!d.attrs.length||d.kind==="struct"&&d.attrs.length===1&&d.attrs[0].join("")==="derive(Default)"),
        "unsupported syntax model modifier");
      if(d.kind==="use"||d.kind==="impl")continue;
      need(d.kind!=="extern","unsupported extern handler");
      const name=typeName(d.name);
      need(!this.names.has(name)&&(!d.vis||d.kind==="fn"),"invalid syntax declaration "+name);
      this.names.add(name);
      if(d.kind==="struct"){
        need(!d.params.length&&!d.predicates.length&&d.form==="struct","expected named fields");
        const fields=new Map<string,string>();
        for(const f of d.fields){
          need(!f.attrs.length&&!f.vis&&!f.default&&!fields.has(f.name),"invalid syntax field "+f.name);
          fields.set(typeName(f.name),f.type.row.join(""));
        }
        this.records.set(name,fields);
        if(d.attrs.length){
          this.api.standard("Default");
          need([...fields.values()].every(t=>t.startsWith("Vec<")),"unsupported syntax default");
          this.defaults.add(name);
        }
      }else if(d.kind==="enum"){
        need(!d.params.length&&!d.predicates.length,"unexpected generic syntax enum");
        const options=new Map<string,Row>();
        for(const v of d.cases){
          need(!v.attrs.length&&!v.discriminant&&v.form!=="struct"&&!options.has(v.name)&&
            v.fields.every(f=>!f.attrs.length&&!f.vis&&!f.default),"invalid syntax variant");
          options.set(typeName(v.name),v.fields.map(f=>f.type.row.join("")));
        }
        this.variants.set(name,options);
      }else if(d.kind==="mod"){
        need(d.body?.length,"expected inline custom keywords");
        this.api.check("syn::custom_keyword");
        const entries=new Set<string>();
        for(const x of bodyDeclarations(d.body)){
          const word=shape(x.row,"syn::custom_keyword!(@name);");
          need(word&&!entries.has(word.name),"invalid custom keyword");
          entries.add(typeName(word.name));
        }
        this.keywords.set(name,entries);
      }else need(d.kind==="fn","unsupported syntax data declaration");
    }
    for(const d of this.items){
      if(d.kind==="impl"){
        const key=d.self.row.join("");
        need((this.records.has(key)||this.variants.has(key))&&!d.params.length&&!d.predicates.length&&!d.negative&&!d.vis,
          "unresolved syntax implementation");
        if(d.trait){
          this.api.check("Parse");
          need(d.trait.row.join("")==="Parse"&&d.items.length===1&&!this.parsers.has(key),"unexpected parser trait");
          this.parsers.add(key);
        }
        for(const m of d.items){
          need(m.kind==="fn"&&!m.vis,"unsupported syntax member");
          this.signature(m,key,!!d.trait);
        }
      }else if(d.kind==="fn")this.signature(d,undefined,false);
    }
  }
  private signature(fn:FnItem,owner:string|undefined,parser:boolean){
    const name=typeName(fn.name),key=owner?owner+"::"+name:name;
    need(fn.body&&!fn.attrs.length&&!fn.modifiers.length&&!fn.variadic&&!fn.params.length&&!fn.predicates.length&&
      !this.methods.has(key),"invalid syntax function "+key);
    if(fn.receiver)need(owner&&!parser&&fn.receiver.kind!=="owned"&&!fn.receiver.type&&!fn.receiver.lifetime,"unsupported syntax receiver");
    const args=fn.args.map(a=>{
      const p=a.pattern,t=a.type;
      need(!a.attrs.length&&p.kind==="binding"&&!p.sub&&!p.pinned&&!p.byRef&&
        (!p.mutable||this.mutableParameter(t.row.join(""))),"unsupported syntax parameter");
      const v:Variable={name:typeName(p.name),kind:t.row.join("")};
      if(p.mutable)v.mutable=true;
      if(t.kind==="reference"){
        need(!t.lifetime,"unsupported lifetime");
        v.kind=t.target.row.join("");v.borrow=t.mutable?"mut":"shared";
      }
      return v;
    });
    let result=fn.result?.row.join("")??"()";
    if(parser){
      this.api.check(result==="syn::Result<Self>"?"syn::Result":"Result");this.api.check("ParseStream");
      need(owner&&name==="parse"&&args.length===1&&!args[0].borrow&&["ParseStream","ParseStream<'_>"].includes(args[0].kind)&&
        (result==="Result<Self>"||result==="syn::Result<Self>"),"invalid syn::Parse signature");
      args[0].kind="ParseStream";result=owner;
    }else if(result==="Self"){
      need(owner,"unresolved Self");
      result=owner;
    }
    this.methods.set(key,{fn,owner,name,parser,args,result});
  }
  protected mutableParameter(_kind:string){return false;}
  type(kind:string):string{
    if(this.records.has(kind)||this.variants.has(kind))return kind;
    const t=kinds.get(kind);
    if(t){
      if(kind==="String"||kind==="Vec<syn::Error>"||kind==="(TokenStream,Vec<syn::Error>)")
        this.api.standard(kind==="String"?"String":"Vec");
      if(["usize","u32","str","bool"].includes(kind))need(this.ctx.scope.primitive(kind),"shadowed primitive "+kind);
      if(t.includes("syn.")){this.api.check("syn::Error");this.api.use("syn");}
      if(t.includes("TokenStream")){this.api.check("TokenStream");this.api.use("TokenStream");}
      if(["ParseStream","Ident","Expr","Macro","LitStr","Span"].includes(t))this.api.check(t);
      if(["usize","u32","ParseStream","Ident","Expr","Macro","LitStr","Span"].includes(t))this.api.use(t);
      return t;
    }
    const optional=generic(kind,"Option");
    if(optional?.startsWith("Token![")&&optional.endsWith("]")){
      this.api.standard("Option");
      this.api.token(optional.slice(7,-1));
      return this.api.use("Option")+"<"+this.api.use("Token")+">";
    }
    const punct=generic(kind,"Punctuated");
    if(punct){
      const pos=punct.indexOf(",Token![");
      need(pos>0&&punct.endsWith("]"),"invalid separator");
      this.api.check("Punctuated");
      this.api.token(punct.slice(pos+8,-1));
      return this.api.use("Punctuated")+"<"+this.type(punct.slice(0,pos))+">";
    }
    const map=generic(kind,"IndexMap");
    if(map?.startsWith("String,")){
      const b=this.ctx.scope.find(["IndexMap"]);
      need(this.orderedMap&&b?.owner.registry?.startsWith("indexmap-2.")&&b.name==="IndexMap","unbound ordered map");
      return this.api.use("IndexMap")+"<string, "+this.type(map.slice(7))+">";
    }
    throw SyntaxError("unknown syn data type "+kind);
  }
  standard(key:string){return this.api.standard(key);}
  use(key:string){return this.api.use(key);}
}

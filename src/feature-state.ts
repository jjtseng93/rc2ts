// Expand a language declaration table once. Generated inherent methods
// share the checked predicate projection used by unbound method items.
import {read,print} from "./choice-head";
import {definition,sections} from "./expansion-bridge";
import {binding} from "./flow-bindings";
import {checkedPointer,usageSources} from "./feature-inputs";
import {languageTable} from "./feature-issues";
import {featureDependencies,featureStatuses} from "./feature-sets";
import {stringToken} from "./record-code";
import {publishProjections} from "./record-projection";
import type {RecordIndex} from "./record-index";
import {localModule} from "./scalar-cursor";
import {predicates} from "./symbol-methods";
import {need} from "./traversal-model";

function usage(row:string[]){
  const a=read(row,`impl Features{
    pub fn @method(&self,@path:PathBuf,)->Result<(),Box<dyn std::error::Error>>{
      #[derive(serde::Serialize)]struct LibFeature{timestamp:u128,symbol:String,}
      #[derive(serde::Serialize)]struct LangFeature{timestamp:u128,symbol:String,since:Option<String>,}
      #[derive(serde::Serialize)]struct FeatureUsage{lib_features:Vec<LibFeature>,lang_features:Vec<LangFeature>,}
      let @file=std::fs::File::create(@path)?;
      let @file=std::io::BufWriter::new(@file);
      let @now=||{
        SystemTime::now().duration_since(UNIX_EPOCH).expect(@@message).as_nanos()
      };
      let lib_features=self.enabled_lib_features.iter().map(|EnabledLibFeature{gate_name,..}|LibFeature{
        symbol:gate_name.to_string(),timestamp:@now(),
      }).collect();
      let lang_features=self.enabled_lang_features.iter().map(|EnabledLangFeature{gate_name,stable_since,..}|LangFeature{
        symbol:gate_name.to_string(),since:stable_since.map(|since|since.to_string()),timestamp:@now(),
      }).collect();
      let @usage=FeatureUsage{lib_features,lang_features};
      serde_json::to_writer(@file,&@usage)?;
      Ok(())
    }
  }`);
  const literal=stringToken(a.message[0]);
  need(literal!==undefined,"time error message");
  // Keep declaration order rather than initializer order for Serialize.
  return print(a,`    @method(@path:PathBuf){return io.run(async()=>{
        interface LibFeature{timestamp:u128;symbol:string}
        interface LangFeature{timestamp:u128;symbol:string;since:Option<string>}
        interface FeatureUsage{lib_features:Vec<LibFeature>;lang_features:Vec<LangFeature>}
        const @file=MetricsFile.create(@path)
        await @file.open()
        try{
            const @now=()=>SystemTime.duration_since(SystemTime.now(),UNIX_EPOCH,${JSON.stringify(literal)})
            const lib_features:LibFeature[]=[]
            for(const {gate_name} of this.enabled_lib_features){
                lib_features.push({timestamp:@now(),symbol:gate_name})
            }
            const lang_features:LangFeature[]=[]
            for(const {gate_name,stable_since} of this.enabled_lang_features){
                lang_features.push({timestamp:@now(),symbol:gate_name,since:stable_since})
            }
            const @usage:FeatureUsage={lib_features,lang_features}
            return await serde_json.to_writer(@file,@usage)
        }finally{await @file.close()}
    })
    }`);
}

export function featureState(t:string[],get:()=>RecordIndex){
  if(!["UNSTABLE_LANG_FEATURES","AtomicRef","Features","status_to_enum"].every(k=>t.includes(k)))return;
  const ctx=get(),s=ctx.scope,m=sections(t),data=languageTable(s);
  read(m.imports,`use std::path::PathBuf; use std::time::{SystemTime,UNIX_EPOCH};
    use rustc_data_structures::AtomicRef; use rustc_data_structures::fx::FxHashSet;
    use rustc_macros::StableHash; use rustc_span::{Span,Symbol,sym};use super::{Feature,to_nonzero};`);
  checkedPointer(s);usageSources(s);
  definition(s,"Span","struct","rustc_span::span_encoding");
  definition(s,"Symbol","struct","rustc_span::symbol");
  const span=ctx.typeImport(s,["rustc_span","Span"],true),base=s.parent?.()?.child("accepted");
  need(base&&ctx.load(base)?.includes('from "rustc_feature/@Feature.to_nonzero"'),"missing feature data provider");
  const methods=predicates(ctx,binding(s,"Features","struct"));
  need(methods.methods.size===data.names.size&&[...data.names.keys()].every(key=>methods.methods.has(key)),"missing feature predicate");
  publishProjections(ctx,new Map([[s,methods]]));
  need(m.items.length===14,"unexpected feature declarations");
  const [noop,ptr,status,rule,decl,lang,lib,impl,def,apply,metrics,pairs,expr,terms]=m.items.map(k=>k.body);
  const init=read(noop,"fn @init(_:Symbol){}");
  const tracker=read(ptr,"pub static @track:AtomicRef<fn(Symbol)> = AtomicRef::new(&(@init as _));",init);
  const group=featureStatuses(status,rule,data);
  read(decl,`#[derive(Clone,Default,Debug,StableHash)] pub struct Features{
    enabled_lang_features:Vec<EnabledLangFeature>,
    enabled_lib_features:Vec<EnabledLibFeature>,
    #[stable_hash(ignore)]enabled_features:FxHashSet<Symbol>,
  }`);
  read(lang,`#[derive(Debug,Copy,Clone,StableHash)] pub struct EnabledLangFeature{
    pub gate_name:Symbol,pub attr_sp:Span,pub stable_since:Option<Symbol>,
  }`);
  read(lib,`#[derive(Debug,Copy,Clone,StableHash)] pub struct EnabledLibFeature{
    pub gate_name:Symbol,pub attr_sp:Span,
  }`);
  const a=read(impl,`impl Features{
    pub fn @add_lang(&mut self,@lang:EnabledLangFeature){
      self.enabled_lang_features.push(@lang);self.enabled_features.insert(@lang.gate_name);
    }
    pub fn @add_lib(&mut self,@lib:EnabledLibFeature){
      self.enabled_lib_features.push(@lib);self.enabled_features.insert(@lib.gate_name);
    }
    pub fn enabled_lang_features(&self)->&[EnabledLangFeature]{&self.enabled_lang_features}
    pub fn enabled_lib_features(&self)->&[EnabledLibFeature]{&self.enabled_lib_features}
    pub fn enabled_features(&self)->&FxHashSet<Symbol>{&self.enabled_features}
    pub fn @iter(&self,)->impl Iterator<Item=(Symbol,Span)>+Clone{
      self.enabled_lang_features.iter().map(|@f|(@f.gate_name,@f.attr_sp))
        .chain(self.enabled_lib_features.iter().map(|@f|(@f.gate_name,@f.attr_sp)))
    }
    pub fn enabled(&self,@feature:Symbol)->bool{
      if self.enabled_features.contains(&@feature){@track(@feature);true}else{false}
    }
    pub fn @group(&self)->bool{self.@left()||self.@right()}
  }`,tracker);
  need(methods.methods.has(a.left[0])&&methods.methods.has(a.right[0]),"unknown dependent feature method");
  need(def.join(" ")===data.body.join(" ")&&apply.slice(-data.input.length).join(" ")===data.input.join(" "),
    "language declarations differ from resolved source");
  read(apply,"#[rustfmt::skip] @name!@@args;",{name:[data.name]});
  const dependencies=featureDependencies(s,pairs,expr,terms);
  const docs=(...indices:number[])=>indices.flatMap(i=>[...m.items[i].docs,...m.items[i].comments]);
  return [...m.header,
    'import {io,type PathBuf,WallTime as SystemTime,UNIX_EPOCH,AtomicRef,ClonedIter,MetricsFile,JsonWriter as serde_json} from "@rc2ts/fs";',
    'import {FxHashSet,type Symbol,type Vec,type bool,type str,type u32,type u128,type Option,Some,None,panic} from "@rc2ts/compat";',
    'import type {Span} from "'+span+'";',
    'import {type Feature,to_nonzero} from "rustc_feature/@Feature.to_nonzero";',
    'import {Features as predicates} from "'+localModule(s,methods.key)+'";',
    ...docs(0),print(a,"function @init(_:Symbol){}"),
    ...docs(1),print(a,"export const @track:AtomicRef<Symbol> = AtomicRef.new(@init)"),
    ...docs(2,3),group.definition,
    ...docs(4,5,6),
    `export interface EnabledLangFeature{
    readonly gate_name:Symbol
    readonly attr_sp:Span
    readonly stable_since:Option<Symbol>
}
export interface EnabledLibFeature{
    readonly gate_name:Symbol
    readonly attr_sp:Span
}
export class Features{
    private enabled_lang_features:Vec<EnabledLangFeature>=[]
    private enabled_lib_features:Vec<EnabledLibFeature>=[]
    private enabled_features=FxHashSet.default<Symbol>()
    static default(){return new Features()}
    clone(){
        const copy=Features.default()
        for(const item of this.enabled_lang_features)copy.${a.add_lang[0]}(item)
        for(const item of this.enabled_lib_features)copy.${a.add_lib[0]}(item)
        return copy
    }
    stable_hash<H>(hcx:{stable_hash(v:readonly EnabledLangFeature[]|readonly EnabledLibFeature[],hasher:H):void},hasher:H){
        hcx.stable_hash(this.enabled_lang_features,hasher)
        hcx.stable_hash(this.enabled_lib_features,hasher)
    }`,
    ...docs(7),print(a,`    @add_lang(@lang:EnabledLangFeature){
        this.enabled_lang_features.push({gate_name:@lang.gate_name,attr_sp:@lang.attr_sp,stable_since:@lang.stable_since})
        this.enabled_features.insert(@lang.gate_name)
    }
    @add_lib(@lib:EnabledLibFeature){
        this.enabled_lib_features.push({gate_name:@lib.gate_name,attr_sp:@lib.attr_sp})
        this.enabled_features.insert(@lib.gate_name)
    }
    static enabled_lang_features(self:Features):readonly EnabledLangFeature[]{return self.enabled_lang_features}
    static enabled_lib_features(self:Features):readonly EnabledLibFeature[]{return self.enabled_lib_features}
    static enabled_features(self:Features):Pick<FxHashSet<Symbol>,"is_empty"|"contains">{return self.enabled_features}
    @iter(){
        const rows:[Symbol,Span][]=[]
        for(const @f of this.enabled_lang_features)rows.push([@f.gate_name,@f.attr_sp])
        for(const @f of this.enabled_lib_features)rows.push([@f.gate_name,@f.attr_sp])
        return new ClonedIter(rows)
    }
    enabled(@feature:Symbol):bool{
        if(this.enabled_features.contains(@feature)){
            @track.invoke(@feature)
            return true
        }else{
            return false
        }
    }
    @group():bool{
        return predicates.@left(this)||predicates.@right(this)
    }`),
    ...docs(8),group.methods,...docs(10),usage(metrics),
    "}",
    "export {predicates as FeatureMethods}",
    ...docs(9),group.table,...data.entries,"])",
    ...docs(11,12,13),dependencies,...m.footer,""].join("\n");
}

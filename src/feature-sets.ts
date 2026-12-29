import {inside,print,read} from "./choice-head";
import {parts} from "./fragment";
import {featureSymbol,type languageTable} from "./feature-issues";
import {stringToken} from "./record-code";
import {typeName} from "./record-fields";
import type {RecordScope} from "./record-index";
import {need} from "./traversal-model";

const q=JSON.stringify;
export function featureStatuses(status:string[],convert:string[],data:ReturnType<typeof languageTable>){
  const labels=inside(read(status,"#[derive(PartialEq)]enum FeatureStatus @@cases").cases);
  const values=new Set(parts(labels).map(p=>typeName(read(p,"@key").key[0])));
  const rules=read(convert,"macro_rules! @name @@body"),mapping=new Map<string,string>();
  for(const row of parts(inside(rules.body),";")){
    const {flag,variant}=read(row,"(@flag)=>{FeatureStatus::@variant}");
    need(!mapping.has(flag[0])&&values.has(variant[0]),"invalid status rule");
    mapping.set(flag[0],variant[0]);
  }
  need(mapping.size===data.statuses.size&&[...data.statuses].every(key=>mapping.has(key)),"unexpected feature status");
  const a=read(data.methods,`
    $(pub fn $feature(&self)->bool{self.enabled(sym::$feature)})*
    pub fn @incomplete(&self,feature:Symbol)->bool{
      match feature{
        $(f if f==sym::$feature=>@name!($status)==FeatureStatus::@first,)*
        _ if self.enabled_features.contains(&feature)=>{false}
        _=>panic!(@@message,feature),
      }
    }
    pub fn @internal(&self,feature:Symbol)->bool{
      match feature{
        $(f if f==sym::$feature=>@name!($status)==FeatureStatus::@second,)*
        _ if self.enabled_features.contains(&feature)=>{
          let name=feature.as_str();
          name==@@alias||name.ends_with(@@suffix)||name.ends_with(@@plural)
        }
        _=>panic!(@@message,feature),
      }
    }`,rules);
  need(values.has(a.first[0])&&values.has(a.second[0]),"feature status not declared");
  const message=stringToken(a.message[0]);
  need(message!==undefined&&message.split("{}").length===2&&!/[{}]/.test(message.replace("{}","")),"status panic");
  const [start,end]=message.split("{}").map(v=>q(v));
  const text=(id:string)=>{
    const value=stringToken(a[id][0]);
    need(value!==undefined,"expected status literal");
    return q(value);
  };
  const name=typeName(data.name);
  return {
    definition:`enum FeatureStatus{${[...values].join(",")}}
const ${rules.name[0]}=new Map<string,FeatureStatus>([${[...mapping].map(([key,value])=>"["+q(key)+",FeatureStatus."+typeName(value)+"]").join(",")}])
const statuses=new Map<Symbol,FeatureStatus>()`,
    methods:print(a,`    @incomplete(feature:Symbol):bool{
        const status=statuses.get(feature)
        if(status!==undefined)return status===FeatureStatus.@first
        if(this.enabled_features.contains(feature))return false
        return panic(${start}+feature+${end})
    }
    @internal(feature:Symbol):bool{
        const status=statuses.get(feature)
        if(status!==undefined)return status===FeatureStatus.@second
        if(this.enabled_features.contains(feature)){
            let name=feature
            return name===${text("alias")}||name.endsWith(${text("suffix")})||name.endsWith(${text("plural")})
        }
        return panic(${start}+feature+${end})
    }`),
    table:`function ${name}(rows:[${[...mapping.keys()].map(k=>q(k)).join("|")},Symbol,str<"static">,Option<u32>][]):readonly Feature[]{
    const features:Feature[]=[]
    for(const [status,feature,ver,issue] of rows){
        statuses.set(feature,${rules.name[0]}.get(status)!)
        features.push({name:feature,since:ver,issue:to_nonzero(issue)})
    }
    return features
}
export const UNSTABLE_LANG_FEATURES=${name}([`
  };
}
export function featureDependencies(s:RecordScope,decl:string[],enumRow:string[],pairs:string[]){
  const a=read(decl,"pub const @list:&[(Symbol,Symbol)] = &@@pairs;");
  const b=read(enumRow,`pub enum @kind{And(&'static [@kind]),Or(&'static [@kind]),Leaf(Symbol),}`);
  const deps=read(pairs,"pub const @deps:&[(Symbol,@kind)] = &@@list;",b);
  const sym=(name:string)=>q(featureSymbol(s,name));
  const first=parts(inside(a.pairs,"[")).map(pair=>{
    const p=read(pair,"(sym::@left,sym::@right)");
    return "    ["+sym(p.left[0])+","+sym(p.right[0])+"],";
  });
  const kind=typeName(b.kind[0]);
  function expr(t:string[]):string{
    const v=read(t,"@kind::@method@@arguments",b),method=typeName(v.method[0]);
    const body=inside(v.arguments,"("),prefix=kind+"."+method+"(";
    if(method==="Leaf")return prefix+sym(read(body,"sym::@id").id[0])+")";
    need(method==="And"||method==="Or","unknown feature dependency");
    const list=read(body,"&@@list");
    return prefix+"["+parts(inside(list.list,"[")).map(expr).join(", ")+"])";
  }
  const second=parts(inside(deps.list,"[")).map(term=>{
    const fields=parts(inside(term,"("));
    need(fields.length===2,"expected feature pair");
    return "    ["+sym(read(fields[0],"sym::@id").id[0])+", "+expr(fields[1])+"],";
  });
  return [
    print(a,"export const @list:readonly (readonly [Symbol,Symbol])[]=["),...first,"]",
    print(b,`export type @kind={tag:0|1;v0:readonly @kind[]}|{tag:2;v0:Symbol}
export const @kind={
    And(v0:readonly @kind[]):@kind{return {tag:0,v0}},
    Or(v0:readonly @kind[]):@kind{return {tag:1,v0}},
    Leaf(v0:Symbol):@kind{return {tag:2,v0}}
}`),
    print(deps,"export const @deps:readonly (readonly [Symbol,@kind])[]=["),...second,"]"
  ].join("\n");
}

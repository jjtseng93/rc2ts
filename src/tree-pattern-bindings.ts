// Constructor and pattern plumbing for tuple variants with a shared
// mutable field. Keep a stable set of slots for recursive Native uses.
// The caller retains the Rust enum, alternatives and bodies of all arms.
import type {Capture} from "./record-repetitions";
export function treePatternBindings(a:Capture,source:string,version:string){
  const rows=[
    [a.and,"items:List","items"],[a.or,"items:List","items"],
    [a.unary,"item:"+a.tree,"item"],[a.flag,"value:boolean","value"],
    [a.named,"{name,value,span}:Named&{span:Span}","{name,value}"],
    [a.version,"value:Ver","value"],
  ];
  const tags=rows.map(([tag])=>tag+":"+JSON.stringify(tag)).join(", ");
  const constructors=rows.map(([tag,param,payload])=>{
    const args=tag===a.named?param:param+",v:Span";
    const fields=rows.map(([k])=>k+":"+(k===tag?payload:"null"));
    const span=tag===a.named?"v:span":"v";
    return `  static ${tag}(this:typeof ${a.tree},${args}):${a.tree}{
    return new this({tag:"${tag}",${fields.join(",")},${span}},this)
  }`;
  }).join("\n");
  return `import type {${a.tree}} from "${source}"
import {RustcVersion} from "${version}"
import {fmt,quoted,Some,None} from "@rc2ts/compat";
import type {Span} from "@rc2ts/expand";
import {ThinSequence as ThinVec} from "@rc2ts/collections";
export {ThinVec,type Span}
export type Symbol=string
export const Self={${tags}} as const
type List=ThinVec<${a.tree}>
type Named={name:Symbol,value:Symbol|null}
type Ver=RustcVersion|null
type S=typeof Self
type Payload<T>={[K in keyof T]:{tag:K,v:Span}&{[P in Exclude<keyof T,K>]:null}&{[P in K]:T[K] extends [infer V, Span]?V:Omit<T[K],"span">}}[keyof T]
export class Variant<T>{
  constructor(readonly data:Payload<T>,private readonly variants:typeof ${a.tree}){}
${constructors}
  clone(this:${a.tree}):${a.tree} {
    const q=this.data,s=Object.assign({},q.v)
    switch(q.tag){
      case Self.${a.and}:return this.variants.${a.and}(ThinVec.collect(q.${a.and}.as_slice().map(e=>e.clone())),s)
      case Self.${a.or}:return this.variants.${a.or}(ThinVec.collect(q.${a.or}.as_slice().map(e=>e.clone())),s)
      case Self.${a.unary}:return this.variants.${a.unary}(q.${a.unary}.clone(),s)
      case Self.${a.flag}:return this.variants.${a.flag}(q.${a.flag},s)
      case Self.${a.named}:return this.variants.${a.named}({name:q.${a.named}.name,value:q.${a.named}.value,span:s})
      case Self.${a.version}:{
        const v=q.${a.version}
        return this.variants.${a.version}(v===null?null:new RustcVersion(v.major,v.minor,v.patch),s)
      }
    }
  }
}
export {Some,None};
type Cell={v:Span};
export namespace match {
 export function mut(entry:${a.tree},
  a:S["${a.and}"],b:S["${a.or}"],list:(v:List,s:Cell)=>void,c:S["${a.unary}"],one:(v:${a.tree},s:Cell)=>void,
  d:S["${a.flag}"],e:S["${a.named}"],f:S["${a.version}"],other:(v:unknown,s:Cell)=>void){
  const q=entry.data;
  switch(q.tag){
   case a:return list(q.${a.and},q)
   case b:return list(q.${a.or},q)
   case c:return one(q.${a.unary},q)
   case d:case e:case f:return other(undefined,q)
  }
 }
 export function span(entry:${a.tree},
  a:S["${a.and}"],u:(v:List,s:Span)=>Span,b:S["${a.or}"],w:(v:List,s:Span)=>Span,
  c:S["${a.unary}"],n:(v:${a.tree},s:Span)=>Span,d:S["${a.flag}"],t:(v:boolean,s:Span)=>Span,
  e:S["${a.named}"],r:(v:Named&{span:Span})=>Span,f:S["${a.version}"],m:(v:Ver,s:Span)=>Span):Span{
  const q=entry.data;
  switch(q.tag){
   case a:return u(q.${a.and},q.v)
   case b:return w(q.${a.or},q.v)
   case c:return n(q.${a.unary},q.v)
   case d:return t(q.${a.flag},q.v)
   case e:return r({name:q.${a.named}.name,value:q.${a.named}.value,span:q.v})
   case f:return m(q.${a.version},q.v)
  }
 }
 export function pair(l:${a.tree},r:${a.tree},
  a:[S["${a.and}"],S["${a.and}"]],b:[S["${a.or}"],S["${a.or}"]],list:(u:List,v:List)=>boolean,
  c:[S["${a.unary}"],S["${a.unary}"]],one:(u:${a.tree},v:${a.tree})=>boolean,d:[S["${a.flag}"],S["${a.flag}"]],t:(u:boolean,v:boolean)=>boolean,
  e:[S["${a.named}"],S["${a.named}"]],named:(u:Named,v:Named)=>boolean,f:[S["${a.version}"],S["${a.version}"]],v:(u:Ver,v:Ver)=>boolean,
  other:(l:${a.tree})=>boolean):boolean{
  const x=l.data,y=r.data
  if(x.tag===a[0]&&y.tag===a[1])return list(x.${a.and},y.${a.and})
  if(x.tag===b[0]&&y.tag===b[1])return list(x.${a.or},y.${a.or})
  if(x.tag===c[0]&&y.tag===c[1])return one(x.${a.unary},y.${a.unary})
  if(x.tag===d[0]&&y.tag===d[1])return t(x.${a.flag},y.${a.flag})
  if(x.tag===e[0]&&y.tag===e[1])return named(x.${a.named},y.${a.named})
  if(x.tag===f[0]&&y.tag===f[1])return v(x.${a.version},y.${a.version})
  return other(l)
 }
 export function fmt(entry:${a.tree},
  a:S["${a.and}"],u:(v:List,s:Span)=>fmt.Result,b:S["${a.or}"],w:(v:List,s:Span)=>fmt.Result,
  c:S["${a.unary}"],n:(v:${a.tree},s:Span)=>fmt.Result,d:S["${a.flag}"],t:(v:boolean,s:Span)=>fmt.Result,
  e:S["${a.named}"],r:(v:Named)=>fmt.Result,f:S["${a.version}"],m:(v:Ver,s:Span)=>fmt.Result):fmt.Result{
  const q=entry.data;
  switch(q.tag){
   case a:return u(q.${a.and},q.v)
   case b:return w(q.${a.or},q.v)
   case c:return n(q.${a.unary},q.v)
   case d:return t(q.${a.flag},q.v)
   case e:return r(q.${a.named})
   case f:return m(q.${a.version},q.v)
  }
 }
 export function str(value:string|null,s:typeof Some,u:(v:string)=>fmt.Result,n:typeof None,w:()=>fmt.Result){
   return value===n?w():u(s(value)!)
 }
 export function opt(value:Ver,s:typeof Some,u:(v:RustcVersion)=>fmt.Result,n:typeof None,w:()=>fmt.Result){
   return value===n?w():u(s(value)!)
 }
}
export function eq(x:Ver,y:Ver){return !x||!y?x===y:x.major===y.major&&x.minor===y.minor&&x.patch===y.patch}
export function Ok():fmt.Result{return {ok:true,value:undefined}}
export function write(f:fmt.Formatter,pattern:string,value:string|boolean|RustcVersion,debug?:string):fmt.Result{
 const a=pattern.indexOf("{"),b=pattern.indexOf("}")
 if(a>0){const r=f.write_str(pattern.slice(0,a));if(!r.ok)return r}
 const result=typeof value==="object"?value.fmt(f):f.write_str(String(value))
 if(!result.ok||b+1===pattern.length)return result
 const suffix=pattern.slice(b+1)
 if(debug===undefined)return f.write_str(suffix)
 const r=f.write_str(suffix.slice(0,suffix.indexOf("{")))
 return r.ok?f.write_str(quoted(debug)):r
}
export function writeCfg(f:fmt.Formatter,pattern:string,value:${a.tree}):fmt.Result{
  const start=f.write_str(pattern.slice(0,pattern.indexOf("{")))
  if(!start.ok)return start
  const result=value.fmt(f)
  return result.ok?f.write_str(pattern.slice(pattern.indexOf("}")+1)):result
 }
`;
}

import {implementationItems} from "./associated-impl-syntax";
import {definition} from "./expansion-bridge";
import {attributeComment} from "./item-attributes";
import {type Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {stringToken} from "./record-code";
import {typeName} from "./record-fields";
import {requireShape,shape,type Capture} from "./record-repetitions";
import {need} from "./traversal-model";
import {treePatternBindings} from "./tree-pattern-bindings";
import {sameBinding} from "./input-shapes";
import type {RecordBinding,RecordIndex} from "./record-index";
import type {ResolveUse} from "./use";

// A recursive visitor, an exhaustive common field projection, a paired
// match and Display. Verify the full patterns including the order and
// short-circuit behavior of contains/every before sharing a traversal.
const grammar=`pub enum @tree {
    @and(ThinVec<@tree>, Span),
    @or(ThinVec<@tree>, Span),
    @unary(Box<@tree>, Span),
    @flag(bool, Span),
    @named { name: Symbol, value: Option<Symbol>, span: Span },
    @version(Option<RustcVersion>, Span),
}
impl @tree {
    pub fn @visit(&mut self, @visitor: impl Copy + Fn(Span) -> Span) {
        match self {
            @tree::@and(subs, span) | @tree::@or(subs, span) => {
                *span = @visitor(*span);
                subs.iter_mut().for_each(|sub| sub.@visit(@visitor));
            }
            @tree::@unary(sub, span) => {
                *span = @visitor(*span);
                sub.@visit(@visitor);
            }
            @tree::@flag(_, span)
            | @tree::@named { span, .. }
            | @tree::@version(_, span) => {
                *span = @visitor(*span);
            }
        }
    }
    pub fn span(&self) -> Span {
        let (Self::@and(_, span)
        | Self::@or(_, span)
        | Self::@unary(_, span)
        | Self::@flag(_, span)
        | Self::@named { span, .. }
        | Self::@version(_, span)) = self;
        *span
    }
    pub fn @same(&self, other: &Self) -> bool {
        match (self, other) {
            (Self::@and(a, _), Self::@and(b, _)) | (Self::@or(a, _), Self::@or(b, _)) => {
                a.len() == b.len() && a.iter().all(|a| b.iter().any(|b| a.@same(b)))
            }
            (Self::@unary(a, _), Self::@unary(b, _)) => a.@same(b),
            (Self::@flag(a, _), Self::@flag(b, _)) => a == b,
            (
                Self::@named { name: name1, value: value1, .. },
                Self::@named { name: name2, value: value2, .. },
            ) => name1 == name2 && value1 == value2,
            (Self::@version(a, _), Self::@version(b, _)) => a == b,
            _ => false,
        }
    }
}
impl fmt::Display for @tree {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        fn @group(
            name: &str,
            entries: &[@tree],
            f: &mut fmt::Formatter<'_>,
        ) -> fmt::Result {
            write!(f, "{name}(")?;
            for (nb, entry) in entries.iter().enumerate() {
                if nb != 0 {
                    f.write_str(", ")?;
                }
                entry.fmt(f)?;
            }
            f.write_str(")")
        }
        match self {
            Self::@and(entries, _) => @group(__left, entries, f),
            Self::@or(entries, _) => @group(__right, entries, f),
            Self::@unary(entry, _) => write!(f, "not({entry})"),
            Self::@flag(value, _) => write!(f, "{value}"),
            Self::@named { name, value, .. } => {
                match value {
                    Some(value) => write!(f, "{name} = {:?}", value.as_str()),
                    None => write!(f, "{name}"),
                }
            }
            Self::@version(version, _) => match version {
                Some(version) => write!(f, "{version}"),
                None => Ok(()),
            },
        }
    }
}`;

function variantHeader(a:Capture){
  return `export class ${a.tree} extends Variant<{
  ${a.and}:[ThinVec<${a.tree}>,Span]
  ${a.or}:[ThinVec<${a.tree}>,Span]
  ${a.unary}:[Box<${a.tree}>,Span]
  ${a.flag}:[bool,Span]
  ${a.named}:{name:Symbol,value:Option<Symbol>,span:Span}
  ${a.version}:[Option<RustcVersion>,Span]
}>{`;
}

// Consumers of a field only need its exported type. Match every payload
// and its order before replacing an opaque projection with a real class.
export function recursiveChoiceHeader(b:RecordBinding){
  if(b.kind!=="enum")return;
  const d=b.owner.source().items.get(b.name);
  if(!d||d.vis!=="pub"||!d.row.includes("ThinVec"))return;
  const a=shape(d.row.slice(d.start-1),grammar.slice(0,grammar.indexOf("impl @tree")));
  if(a&&a.tree===b.name)return variantHeader(a);
}

// A tree paired with its source location must use the span type returned
// by that tree. Other opaque span consumers may expose different operations.
export function pairedSpan(ctx:RecordIndex,b:RecordBinding|undefined,span:RecordBinding|undefined){
  if(!b||!span||!sameBinding(b.owner.find(["Span"]),span))return;
  const header=recursiveChoiceHeader(b);
  if(!header||!ctx.recordExport?.(b.owner,b.name,header))return;
  need(ctx.load(b.owner)?.includes("  public span():Span{"),"tree span accessor");
  return 'ReturnType<'+b.name+'["span"]>';
}

export function recursiveChoices(tokens:Row,resolve:ResolveUse){
  if(!resolve.recordIndex||!["ThinVec","RustcVersion","Box","Display","iter_mut","for_each","any","all"].every(k=>tokens.includes(k)))return;
  const plan=implementationItems(tokens,["enum","impl"]);
  if(plan?.items.map(i=>i.kind).join()!=="enum,impl,impl")return;
  const {items,groups,notes}=plan,ctx=resolve.recordIndex(),s=ctx.scope;
  const uses=groups.flat(),dep=["std::fmt","rustc_macros::Decodable","rustc_macros::Encodable","rustc_macros::StableHash",
    "rustc_span::Span","rustc_span::Symbol","thin_vec::ThinVec","crate::attr::version::RustcVersion"];
  need(uses.length===dep.length&&uses.every((u,i)=>!u.glob&&u.local===u.path.at(-1)&&u.path.join("::")===dep[i]),"tree dependencies");
  const specs=uses.slice(1,4).map(u=>{
    const m=resolve.deriveType?.(u);
    need(s.find(u.path)?.owner.id==="rustc_macros"&&m?.name===u.local&&!m.attribute&&resolve.isDerive?.(u.local,[]),"tree derive");
    return m.spec;
  });
  const thin=s.find(["ThinVec"]);
  need(thin?.external==="thin_vec::ThinVec"||thin?.name==="ThinVec"&&thin.kind==="struct"&&thin.owner.registry?.startsWith("thin-vec-"),"tree collection");
  definition(s,"Span","struct","rustc_span::span_encoding");
  definition(s,"Symbol","struct","rustc_span::symbol");
  const version=definition(s,"RustcVersion","struct","rustc_ast::attr::version");
  signature(version,`#[derive(Encodable,BlobDecodable,Copy,Clone,Debug,PartialEq,Eq,PartialOrd,Ord,Hash)]
    #[derive(StableHash)] pub struct RustcVersion{pub major:u16,pub minor:u16,pub patch:u16,}`);
  const provider=ctx.load(version);
  need(provider?.includes("constructor(public major: u16, public minor: u16, public patch: u16)")&&
    provider.includes("fmt(formatter: fmt.Formatter): fmt.Result"),"version fmt and structural equality");
  need(new Set(specs).size===1&&s.find(["fmt","Display"])?.owner.id==="core::fmt"&&
    ["Option","Some","None","Box","Ok","write"].every(k=>s.prelude(k))&&s.primitive("bool")&&s.primitive("str"),"tree interfaces");
  const root=items[0].d;
  need(root.attrs.length===1&&root.attrs[0].join("")==="derive(Encodable,Decodable,Clone,Debug,PartialEq,Eq,Hash,StableHash)","tree derives");
  const input=[...root.row.slice(root.start-1),...items[1].d.row,...items[2].d.row];
  const labels:string[]=[];
  for(let i=0;i<input.length;i++)if(input[i-1]==="("&&input[i+1]===","&&input[i+2]==="entries"){
    const name=stringToken(input[i]);
    if(name===undefined)continue;
    input[i]=labels.length?"__right":"__left";
    labels.push(JSON.stringify(name));
  }
  need(labels.length===2,"entry labels");
  const a:Capture=Object.create(null);
  requireShape(input,grammar,a);
  const tags=[a.and,a.or,a.unary,a.flag,a.named,a.version];
  need(new Set(tags).size===tags.length&&tags.every(k=>!["tag","v","prototype","constructor","length","name"].includes(k)),"tree tags");
  Object.values(a).forEach(typeName);
  const versionPath=ctx.relative(version),api=ctx.relative(s,"api");
  ctx.provide(s,"api",treePatternBindings(a,ctx.relative(s),versionPath));
  const head=[...notes(items[0].at+1),attributeComment(["#","[",...root.attrs[0],"]"])].join("\n");
  const comments=(end:number,indent:string)=>notes(end).map(c=>indent+c+"\n").join("");
  const mid=comments(items[2].at,"  "),escape=comments(Infinity,"      ");
  return `import {fmt,str,Box,Option,bool} from "@rc2ts/compat";
import type {Decodable, Encodable, StableHash} from "${specs[0]}"
import {Span,Symbol,ThinVec,write,writeCfg,Ok,Some,None,Self,Variant,match,eq} from "${api}"
import {RustcVersion} from "${versionPath}"
${head}
${variantHeader(a)}
  public ${a.visit}(${a.visitor}:(s:Span)=>Span){
    let self=this
    const ${a.tree}=Self
    match.mut(self,
      ${a.tree}.${a.and},${a.tree}.${a.or},(subs,span)=>{
        span.v=${a.visitor}(span.v)
        subs.iter_mut().for_each(sub=>sub.${a.visit}(${a.visitor}))
      },
      ${a.tree}.${a.unary},(sub,span)=>{
        span.v=${a.visitor}(span.v)
        sub.${a.visit}(${a.visitor})
      },
      ${a.tree}.${a.flag},${a.tree}.${a.named},${a.tree}.${a.version},(_,span)=>{
        span.v=${a.visitor}(span.v)
      })
  }
  public span():Span{
    let self=this
    let span=match.span(self,
      Self.${a.and},(_,span)=>span,
      Self.${a.or},(_,span)=>span,
      Self.${a.unary},(_,span)=>span,
      Self.${a.flag},(_,span)=>span,
      Self.${a.named},({span})=>span,
      Self.${a.version},(_,span)=>span)
    return span
  }
${mid}  public ${a.same}(other:${a.tree}):bool{
    let self=this
    return match.pair(self,other,
      [Self.${a.and}, Self.${a.and}],[Self.${a.or}, Self.${a.or}],(a,b)=>a.len()===b.len()&&a.iter().all(a=>b.iter().any(b=>a.${a.same}(b))),
      [Self.${a.unary},Self.${a.unary}],(a,b)=>a.${a.same}(b),
      [Self.${a.flag},Self.${a.flag}],(a,b)=>a===b,
      [Self.${a.named},Self.${a.named}],({name:name1,value:value1},{name:name2,value:value2})=>name1===name2&&value1===value2,
      [Self.${a.version},Self.${a.version}],(a,b)=>eq(a,b),
      _=>false)
  }
  fmt(f:fmt.Formatter):fmt.Result{
    let self=this
    function ${a.group}(name:str, entries:ThinVec<${a.tree}>, f:fmt.Formatter):fmt.Result{
      let r=write(f,"{name}(",name);if(!r.ok)return r
      for(const [nb,entry] of entries.as_slice().entries()){
        if(nb!==0){
          r=f.write_str(", ");if(!r.ok)return r
        }
        r=entry.fmt(f);if(!r.ok)return r
      }
      return f.write_str(")")
    }
    return match.fmt(self,
      Self.${a.and},(entries,_)=>${a.group}(${labels[0]},entries,f),
      Self.${a.or},(entries,_)=>${a.group}(${labels[1]},entries,f),
      Self.${a.unary},(entry,_)=>writeCfg(f,"not({entry})",entry),
      Self.${a.flag},(value,_)=>write(f,"{value}",value),
${escape}      Self.${a.named},({name,value})=>match.str(value,Some,value=>write(f,"{name} = {:?}",name,value),None,()=>write(f,"{name}",name)),
      Self.${a.version},(version,_)=>match.opt(version,Some,version=>write(f,"{version}",version),None,()=>Ok()))
  }
}
`;
}

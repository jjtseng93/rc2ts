// Numeric enums with a promoted symbol table, fallible symbol conversion,
// and display via a literal match. Each arm is parsed separately. In
// particular the two tables and the conversion need not have the same keys.
import {implementationItems} from "./associated-impl-syntax";
import {sameBinding} from "./input-shapes";
import {attributeComment} from "./item-attributes";
import {parts,type Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {members} from "./receiver-types";
import {stringToken} from "./record-code";
import {typeName} from "./record-fields";
import {shape} from "./record-repetitions";
import {textDiagnosticImpls} from "./text-diagnostic-impls";
import {need} from "./traversal-model";
import type {ResolveUse} from "./use";

export function symbolEnums(tokens:Row,resolve:ResolveUse){
  if(!resolve.recordIndex||!tokens.includes("ContextOrd")||!tokens.includes("TryFrom")||!tokens.includes("IntoDiagArg"))return;
  const plan=implementationItems(tokens,["enum","impl"]);
  if(!plan||plan.items[0].kind!=="enum"||plan.items.slice(1).some(t=>t.kind!=="impl"))return;
  const {groups,items,notes}=plan,[first,...methods]=items,ctx=resolve.recordIndex(),{scope}=ctx;
  const {row,start,attrs,vis}=first.d,name=typeName(row[start+1]);
  need(vis==="pub"&&row[start+2]==="{"&&row.at(-1)==="}"&&scope.find([name])?.kind==="enum"&&scope.find([name])?.owner===scope&&
    scope.primitive("bool")&&["Ord","Ok","Result","Err","TryFrom","FnMut","Default","ToString"].every(k=>scope.prelude(k))&&
    attrs.length===2&&shape(attrs[0],"derive(Copy,Clone,Debug,Hash,PartialEq,Default,PartialOrd,Eq,Ord)")&&
    shape(attrs[1],"derive(StableHash,Encodable_NoContext,Decodable_NoContext)"),"ordered default enum");
  const uses=groups.flat(),syms=uses.find(u=>u.local==="sym"),symbol=uses.find(u=>u.local==="Symbol");
  const symbols=new Map<string,string>(),variants=new Set<string>(),seen=new Set<string>(),derives:Row=[];
  let origin="";
  need(syms&&symbol&&resolve.isSymbol?.(symbol),"interned symbol type");
  for(const u of uses){
    const k=u.local,b=scope.find(u.path);
    need(b&&sameBinding(scope.find([k]),b)&&!u.glob&&!u.selfImport&&k===u.path.at(-1)&&!seen.has(k),"enum dependency "+k);
    seen.add(k);
    if(k==="ContextOrd"){
      need(b.kind==="trait"&&b.owner.id==="rustc_serialize::serialize","ordering trait");
      signature(b.owner,"pub trait ContextOrd<Ctx>{fn stable_cmp_with_context(_context:Ctx)->impl FnMut(&Self,&Self)->std::cmp::Ordering{");
    }else if(k!=="sym"&&k!=="Symbol"){
      const d=resolve.deriveType?.(u);
      need(d&&!d.attribute&&d.name===k&&b.owner.id==="rustc_macros"&&resolve.isDerive?.(k,[])&&
        (!origin||d.spec===origin)&&["StableHash","Decodable_NoContext","Encodable_NoContext"].includes(k),"enum derive "+k);
      origin=d.spec;derives.push(k);
    }
  }
  need(!scope.macro(["debug_assert_eq"])&&["Display","Formatter","Result"].every(k=>scope.find(["std","fmt",k])?.external==="core::fmt::"+k)&&
    seen.has("ContextOrd")&&derives.length===3&&scope.find(["std","cmp","Ordering"])?.external==="core::cmp::Ordering",
    "ordering and derives");
  function sym(id:string){
    const value=resolve.symbolValue?.(syms!,id);
    need(value!==undefined&&typeName(id)===id&&id!=="__proto__","verified symbol "+id);
    symbols.set(id,value);return "sym."+id;
  }
  const out=[...notes(first.at+start),...attrs.map(a=>attributeComment(["#","[",...a,"]"])),"export enum "+name+" {"];
  let selected="",offset=first.at+start+3;
  for(const p of parts(row.slice(start+3,-1))){
    const v=typeName(p.at(-1)!);
    need(!variants.has(v)&&v!=="__proto__","unique enum member");
    variants.add(v);
    offset+=p.length+1;
    out.push(...notes(offset).map(c=>"    "+c));
    if(p.length!==1){
      need(!selected&&shape(p,"#[default]"+v),"unit variant");
      selected=v;out.push("    // #[default]");
    }
    out.push("    "+v+",");
  }
  need(selected,"default variant");
  out.push("}","","type Self = "+name+";","export const "+name+"_default = () => "+name+"."+selected+";","");
  const left=new Set(["ContextOrd","TryFrom","Display","IntoDiagArg"]),fns=new Set<string>();
  for(const {d,at} of methods){
    const r=d.row;
    need(!d.start&&r.at(-1)==="}","impl without extra metadata");
    out.push(...notes(at+1));
    const ord=shape(r,"impl<@c>ContextOrd<@c>for "+name+"{fn stable_cmp_with_context(@arg:@c)->impl FnMut(&Self,&Self)->std::cmp::Ordering{<Self as Ord>::cmp}}");
    if(ord){
      need(typeName(ord.arg)===ord.arg&&ord.arg!=="std"&&typeName(ord.c)===ord.c&&left.delete("ContextOrd"),"unique comparator");
      out.push("export class impl<"+ord.c+"> implements ContextOrd<"+ord.c+", "+name+"> {",
        "    stable_cmp_with_context("+ord.arg+": "+ord.c+"): FnMut<Self, Self, std.cmp.Ordering> {",
        "        return std.Ord.cmp;","    }","}","");
    }else if(r[1]===name&&r[2]==="{"){
      let cursor=at+3;
      for(const m of members(r,2)){
        const f=m.row,key=typeName(f[2]);
        need(!fns.has(key)&&f[0]==="pub"&&f.at(-1)==="}","unique public method");
        fns.add(key);cursor+=f.length;
        out.push(...notes(cursor));
        const i=f.indexOf("["),j=f.lastIndexOf("[");
        if(i>0){
          need(shape(f.slice(0,j+1),"pub fn "+key+"()->&'static[(Symbol,Self)]{debug_assert_eq!("+name+"::default(),"+name+"::"+selected+");&[")&&
            f.at(-2)==="]","asserted symbol slice");
          out.push("export function "+key+"(): readonly [Symbol, Self][] {","    std.debug_assert_eq("+name+"_default(), "+name+"."+selected+");","    return [");
          for(const entry of parts(f.slice(j+1,-2))){
            const pair=shape(entry,"(sym::@id,"+name+"::@tag)");
            need(pair&&variants.has(pair.tag),"typed symbol pair");
            out.push("        ["+sym(pair.id)+", "+name+"."+pair.tag+"],");
          }
          out.push("    ];","}","");
        }else{
          const brace=f.lastIndexOf("{"),missing=new Set(variants);
          need(shape(f.slice(0,brace+1),"pub fn "+key+"(self)->bool{match self{")&&f.at(-2)==="}","boolean match");
          out.push("export function "+key+"(self: "+name+"): bool {","    return std.match(self, [");
          for(const arm of parts(f.slice(brace+1,-2))){
            const tags:Row=[];
            for(let n=0;n<arm.length-2;n+=4){
              const v=arm[n+2];
              need(arm[n]===name&&arm[n+1]==="::"&&missing.delete(v)&&arm[n+3]===(n+5===arm.length?"=>":"|"),"disjoint pattern");
              tags.push(name+"."+v);
            }
            need(tags.length&&["true","false"].includes(arm.at(-1)!),"boolean arm");
            out.push("        [["+tags.join(", ")+"], "+arm.at(-1)+"],");
          }
          need(!missing.size,"exhaustive boolean match");
          out.push("    ]);","}","");
        }
      }
    }else if(r[1]==="TryFrom"){
      const pos=r.lastIndexOf("{"),head=shape(r.slice(0,pos+1),"impl TryFrom<Symbol> for "+name+"{type Error=();fn try_from(@v:Symbol)->Result<Self,Self::Error>{Ok(match @v{");
      need(head&&typeName(head.v)===head.v&&!["sym","std",name,name+"_default"].includes(head.v)&&left.delete("TryFrom")&&shape(r.slice(-4),"})}}"),"fallible symbol conversion");
      const arms=parts(r.slice(pos+1,-4)),known=new Set<string>();
      need(shape(arms.pop()??[],"_=>return Err(())"),"unit conversion error");
      out.push("export class TryFromSymbolFor"+name+" {","    try_from("+head.v+": Symbol): Result<"+name+", void> {",
        "        return std.try_match("+head.v+", [");
      for(const arm of arms){
        const def=shape(arm,"sym::@id=>"+name+"::default()"),p=def??shape(arm,"sym::@id=>"+name+"::@tag");
        need(p&&(def||variants.has(p.tag)),"conversion variant");
        const k=sym(p.id),text=symbols.get(p.id)!;
        need(!known.has(text),"non-overlapping symbols");known.add(text);
        out.push("            ["+k+", "+name+(def?"_default()":"."+p.tag)+"],");
      }
      out.push("        ])","    }","}","");
    }else if(r[1]==="std"){
      const i=r.lastIndexOf("{"),head=shape(r.slice(0,i+1),
        "impl std::fmt::Display for "+name+"{fn fmt(&self,@f:&mut std::fmt::Formatter<'_>)->std::fmt::Result{match *self{");
      need(head&&typeName(head.f)===head.f&&!["self","std",name].includes(head.f)&&left.delete("Display")&&shape(r.slice(-3),"}}}"),"literal display match");
      out.push("export class DisplayFor"+name+" {","    static fmt(self: "+name+", "+head.f+": std.fmt.Formatter): std.fmt.Result {",
        "        return "+head.f+".pad(std.match(self, [");
      const missing=new Set(variants);
      for(const arm of parts(r.slice(i+1,-3))){
        const text=arm[4]&&stringToken(arm[4]);
        need(text!==undefined&&shape(arm.toSpliced(4,1,"text"),name+"::@tag=>text.fmt("+head.f+")")&&missing.delete(arm[2]),"literal display");
        out.push("            ["+name+"."+arm[2]+", "+JSON.stringify(text)+"],");
      }
      need(!missing.size,"exhaustive display");
      out.push("        ]))","    }","}","");
    }else{
      need(left.delete("IntoDiagArg")&&shape(r,"impl rustc_error_messages::IntoDiagArg for "+name+
        "{fn full_string(self)->rustc_error_messages::DiagArgValue{self.to_string().full_string()}}"),"diagnostic via Display");
      const dep=textDiagnosticImpls(ctx);
      out.push('import { IntoDiagArgForString } from "'+dep+'";',"export class IntoDiagArgFor"+name+" {",
        "    full_string(self: "+name+") {","        return IntoDiagArgForString.full_string(std.to_string(self, DisplayFor"+name+"))","    }","}","");
    }
  }
  need(!left.size&&symbols.size,"complete symbol traits");
  const inputs=ctx.inputs(scope,[
    'export type { bool, Result } from "@rc2ts/host";',
    'export type FnMut<A,B,R> = (a:A,b:B)=>R;',
    'export interface ContextOrd<Ctx,T> { stable_cmp_with_context(context:Ctx):FnMut<T,T,-1|0|1> }',""].join("\n"));
  ctx.provide(scope,"sym",["export type Symbol = string;","export const sym = {",
    ...Array.from(symbols,([k,v])=>"    "+k+": "+JSON.stringify(v)+","),"} as const;",""].join("\n"));
  return ['import type { ContextOrd, FnMut, bool, Result } from "'+inputs+'";',
    'import type { '+derives.join(", ")+' } from "'+origin+'";',
    'import { Symbol, sym } from "'+ctx.relative(scope,"sym")+'";',
    'import { enums as std } from "@rc2ts/host";',"",...out,...notes(Infinity)].join("\n").trimEnd()+"\n";
}

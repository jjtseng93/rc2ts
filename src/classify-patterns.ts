// Collect the payload columns that the Rust match actually reads. Positions
// refer to fields of variants, never to the ordinal of the variant itself.
import {definition} from "./expansion-bridge";
import {item,parts} from "./fragment";
import {signature,variantTags} from "./lint-handler";
import {variants} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";

type Column={name:string,type:string};
const names=new Map([["ExprKind","Expression"],["TyKind","Type"],["GenericArgs","Arguments"],
  ["GenericBound","Bound"],["FnRetTy","Return"]]);

export function caseTypes(ctx:RecordIndex){
  const s=ctx.scope;
  const ast=definition(s,"ast::ExprKind","enum","rustc_ast::ast");
  const token=definition(s,"Delimiter","enum","rustc_ast::token");
  definition(s,"MatchKind","enum",ast.id);
  const source=ast.source().tokens;
  for(const [name,field] of Object.entries({
    Expr:"kind:ExprKind",Ty:"kind:TyKind",MethodCall:"receiver:Box<Expr>",ForLoop:"label:Option<Label>",
    Closure:"body:Box<Expr>",MacCall:"args:Box<DelimArgs>",DelimArgs:"delim:Delimiter",FnPtrTy:"decl:Box<FnDecl>",
    FnDecl:"output:FnRetTy",UnsafeBinderTy:"inner_ty:Box<Ty>",PolyTraitRef:"trait_ref:TraitRef",TraitRef:"path:Path",
    Path:"segments:ThinVec<PathSegment>",PathSegment:"args:Option<Box<GenericArgs>>",ParenthesizedArgs:"output:FnRetTy",
  })){
    need(parts(item(source,"struct",name).body).some(x=>x.join("")==="pub"+field),"field "+name+"."+field);
  }
  signature(ast,"impl YieldKind{pub const fn expr(&self)->Option<&Box<Expr>>");
  signature(ast,"pub enum MatchKind{Prefix,Postfix,}");
  const tables=new Map([...names.keys()].map(k=>[k,variants(item(source,"enum",k).body)]));
  const views=new Map<string,Column[]>();
  function column(owner:string,key:string,idx:number,expected:string,name:string,type:string){
    const row=tables.get(owner)?.get(key)?.tuple?.[idx];
    need(row&&row.join("").replace(/^#\[visitable\(.*?\)\]/,"")===expected,owner+"::"+key+"."+idx);
    const path=owner+"."+key;
    const fields=views.get(path)??[];
    fields.push({name,type});
    views.set(path,fields);
  }
  for(const name of ["Call","Await","Move","Use","Field","Index","Try","Assign","Cast","Match","AssignOp","Binary"]){
    column("ExprKind",name,["AssignOp","Binary"].includes(name)?1:0,"Box<Expr>","left","Expr");
  }
  for(const name of ["Assign","AssignOp","Binary","AddrOf","Let","Unary","Become"]){
    column("ExprKind",name,name==="Become"?0:["AssignOp","Binary","AddrOf"].includes(name)?2:1,"Box<Expr>","right","Expr");
  }
  column("ExprKind","Range",0,"Option<Box<Expr>>","left","Option<Expr>");
  for(const name of ["Break","Ret","Yeet","Range"]){
    column("ExprKind",name,name==="Break"||name==="Range"?1:0,"Option<Box<Expr>>","right","Option<Expr>");
  }
  for(const name of ["Block","While","Loop","ForLoop"]){
    column("ExprKind",name,name==="While"?2:name==="ForLoop"?0:1,name==="ForLoop"?"Box<ForLoop>":"Option<Label>","label","Option<{ident:string}>");
  }
  column("ExprKind","Match",2,"MatchKind","mode","MatchKind");
  column("ExprKind","MethodCall",0,"Box<MethodCall>","method_call","{receiver:Expr}");
  column("ExprKind","Cast",1,"Box<Ty>","ty","Ty");
  column("ExprKind","MacCall",0,"Box<MacCall>","mac_call","MacCall");
  column("ExprKind","Yield",0,"YieldKind","yield_kind","{expr():Option<Expr>}");
  column("ExprKind","Closure",0,"Box<Closure>","closure","{body:Expr}");
  for(const name of ["Ptr","Ref","PinnedRef"])column("TyKind",name,name==="Ptr"?0:1,"Box<Ty>","inner_ty","Ty");
  column("TyKind","UnsafeBinder",0,"Box<UnsafeBinderTy>","binder","{inner_ty:Ty}");
  column("TyKind","FnPtr",0,"Box<FnPtrTy>","fn_ty","{decl:{output:Return}}");
  column("TyKind","Path",1,"Path","path","Path");
  for(const name of ["TraitObject","ImplTrait"])column("TyKind",name,name==="TraitObject"?0:1,"GenericBounds","bounds","readonly Bound[]");
  column("TyKind","MacCall",0,"Box<MacCall>","mac","MacCall");
  column("GenericArgs","Parenthesized",0,"ParenthesizedArgs","output","Return");
  column("GenericBound","Trait",0,"PolyTraitRef","trait_ref","{path:Path}");
  column("FnRetTy","Ty",0,"Box<Ty>","ret","Ty");

  let extra="";
  const code=[variantTags(ast,"MatchKind"),variantTags(token,"Delimiter"),
    matcher([...tables.get("ExprKind")!.keys()].indexOf("MacCall"))];
  for(const [owner,table] of tables){
    const type=names.get(owner)!;
    const wrapper=owner==="ExprKind"?"Expr":owner==="TyKind"?"Ty":"";
    const slots=new Map<string,string>();
    const rows=[...table.values()].map((v,tag)=>{
      need(!v.fields,"tuple payload "+v.name);
      const fields=views.get(owner+"."+v.name)??[];
      for(const f of fields)slots.set(f.name,f.type.replace(/^Option<(.*)>$/,"$1"));
      return {tag,name:v.name,fields,arity:v.tuple?.length??0};
    });
    if(wrapper){
      code.push("    export class "+type+"{",
        "        private constructor(readonly tag:"+type+"Data[\"tag\"],"+
        [...slots].map(([n,t])=>"readonly "+n+":"+t+"|null").join(",")+"){}");
      for(const {tag,name,fields} of rows){
        const params=fields.map(f=>f.name+":"+f.type).join(",");
        const args=[...slots.keys()].map(slot=>fields.some(f=>f.name===slot)?slot:"null");
        code.push("        static "+name+"("+params+"){return new "+wrapper+"(new "+type+"("+[tag,...args].join(",")+"))}");
      }
      code.push("    }");
    }
    const model=type+(wrapper?"Data":"");
    code.push("    export type "+model+"=");
    for(const {tag,fields} of rows)code.push("        |{tag:"+tag+fields.map(f=>","+f.name+":"+f.type).join("")+"}");
    const selectors=rows.map(({tag,name,arity})=>selector(owner,model,name,arity,tag));
    const text="    export const "+owner+"={\n        "+selectors.join(",\n        ")+"\n    }";
    if(owner==="ExprKind")extra=text.replace(/^    /gm,"");else code.push(text);
  }
  code.push("}",extra,"");
  ctx.provide(s,"cases",code.join("\n"));
  return tables;
}

function selector(owner:string,model:string,name:string,n:number,tag:number){
  const base="Extract<ast."+model+",{tag:"+tag+"}>";
  const create="new Pattern<"+base+">(";
  if(!n)return name+":"+create+tag+")";
  if(owner==="ExprKind"){
    if(name==="Match")return name+"(...p:[Wild]|[Wild,Wild,MatchKind]){if(p[0]!==_||p.length!==1&&(p.length!==3||p[1]!==_||p[2]!==MatchKind.Prefix&&p[2]!==MatchKind.Postfix))throw Error();return "+create+tag+',p.length===1?"":"mode",p[2])}';
    if(name==="Range")return name+'<A extends [Wild,Test,Wild]|[Test,Wild,Wild]>(...p:A){if(p.length!==3||p[2]!==_||!(p[0]===_&&test(p[1])||p[1]===_&&test(p[0])))throw Error();return new Pattern<'+base+
      '&Filter<"left",A[0]>&Filter<"right",A[1]>>('+tag+',p[0]===_?"right":"left",p[0]===_?p[1]:p[0])}';
    if(["Break","Ret","Yeet"].includes(name)){
      const opt=name==="Break";
      const guard=opt?'if(first!==_||test!==undefined&&test!==1&&test!==null)throw Error();':'if(test!==_&&test!==1&&test!==null)throw Error();';
      return name+'<A extends Test|Wild>('+ (opt?'first:Wild,test?:A':'test:A') +'){'+guard+'return new Pattern<'+base+
        '&Filter<"right",A>>('+tag+',test===undefined||test===_?"":"right",test)}';
    }
  }
  const shape="["+Array(n).fill("Wild").join(",")+"]";
  return name+"(...p:"+shape+(n>1?"|[Wild]":"")+"){wild(p,"+n+");return "+create+tag+")}";
}

function matcher(macro:number){
  return `export const _=-1
type Wild=typeof _
export const None=null
export type Option<T>=T|null
export type bool=boolean
export function Some(x:Wild):1
export function Some<T extends object>(x:T):T
export function Some<T extends object>(x:T|Wild){return x===_?1:x}
export function map<T,R>(x:Option<T>,fn:(arg:T)=>R){return x===null?null:fn(x)}
type Test=1|null
function test(value:Test|Wild){return value===1||value===null}
function wild(p:Wild[],arity:number){
    if(p.length!==1&&p.length!==arity)throw Error()
    for(const v of p)if(v!==_)throw Error()
}
type Filter<K extends string,T>=T extends 1?Record<K,ast.Expr>:T extends null?Record<K,null>:{}
type Gate=""|"left"|"right"|"mode"
class Pattern<V>{
    declare readonly shape:V
    constructor(readonly tag:number,readonly field:Gate="",readonly test:number|null=null){}
}
type Narrow<P>=P extends Pattern<infer T>?T:never
type Input={tag:number,left?:ast.Expr|null,right?:ast.Expr|null,mode?:MatchKind|null}
export function is<V extends Input,P extends Pattern<unknown>[]>(v:V,...choices:P):v is V&Narrow<P[number]>{
    for(const choice of choices){
        if(v.tag!==choice.tag)continue
        if(!(v instanceof ast.Expression))return true
        switch(choice.field){
            case "":return true
            case "mode":if(v.mode===choice.test)return true;break
            case "left":if((v.left===null)===(choice.test===null))return true;break
            case "right":if((v.right===null)===(choice.test===null))return true;break
        }
    }
    return false
}
export const TrailingBrace={MacCall(mac:ast.MacCall){return {MacCall:mac}},Expr(expr:ast.Expr){return {Expr:expr}}}
export function match<R>(k:ast.Expr["kind"],arms:{MacCall:(call:ast.MacCall)=>R;_:()=>R}){
    return k.tag===${macro}?arms.MacCall(k.mac_call!):arms._()
}
export namespace ast {
    export type MacCall={args:{delim:Delimiter}}
    export class Ty{constructor(readonly kind:Type){}}
    export class Expr{constructor(readonly kind:Expression){}}
    export class Segment{constructor(readonly args:Option<Arguments>){}}
    export class Segments{
        constructor(readonly values:readonly Segment[]){}
        last(){return this.values[this.values.length-1]}
    }
    export class Path{readonly segments:Segments;constructor(list:readonly Segment[]){this.segments=new Segments(list)}}
`;
}

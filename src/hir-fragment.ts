import {resolve} from "node:path";
import {item,parts,top,matchArms} from "./fragment";
import {rustTokens,groupEnd} from "./rust";
import {numericEnum} from "./unit-enum";
import {modulePath} from "./modules";
import {macroUses} from "./mbe-fragment";
import {checkSimilarity} from "./similarity";

type Tokens=string[];
function check(ok:unknown,t:Tokens):asserts ok {
  if(!ok)throw SyntaxError("不支援的 HIR 型別 "+t.slice(0,36).join(" "));
}
function type(t:Tokens){
  const value=t.join("").replaceAll("<'hir,Unambig>","<hir, Unambig>").replaceAll("<'hir>","<hir>")
    .replaceAll(/&'hir(\[?\w+<hir>\]?)/g,"$hir<$1>");
  check(/^[\w$ ,<>\[\]]+$/.test(value),t);
  return value;
}
function fields(body:Tokens){
  const result:string[]=[];
  let start=0,depth=0;
  for(let i=0;i<body.length;i++){
    if(body[i]==="<")depth++;
    if(body[i]===">")depth--;
    if(body[i]==="," && depth===0){result.push(field(body.slice(start,i)));start=i+1;}
  }
  check(depth===0,body);
  if(start<body.length)result.push(field(body.slice(start)));
  return result;
}
function field(t:Tokens){
  // Stable hashing skips these IDs, but the HIR always stores them.
  if(t[0]==="#"){
    const end=groupEnd(t,1);
    check(t.slice(0,end).join("")==="#[stable_hash(ignore)]",t);
    t=t.slice(end);
  }
  check(t[0]==="pub" && t[2]===":",t);
  return "    "+t[1]+": "+type(t.slice(3))+",";
}

// Store a primitive as its interned spelling, shared with literal suffixes.
// Both lists come from hir.rs so changed mappings and added types are visible.
function primitiveTypes(t:Tokens,source:string[],out:string[]){
  const kind=item(t,"enum","PrimTy"),impl=item(t,"impl","PrimTy");
  const fn=item(impl.body,"fn","from_name");
  const index=top(impl.body,"ALL"),decl=impl.body.slice(index-2,top(impl.body,";",index)+1);
  check(decl.slice(0,3).join("")==="pubconstALL",decl);
  const values=parts(decl.slice(top(decl,"=")+2,-2));
  check(values.length===Number(decl[7]),decl);
  check(fn.body.slice(0,6).join("")==="letty=matchname{",fn.body);
  const arms=matchArms(fn.body.slice(6,groupEnd(fn.body,5)-1));
  check(arms.pop()?.value.join("")==="returnNone",fn.body);
  function variant(v:Tokens){
    const s=v.join("");
    check(/^Self::(Bool|Char|Str|(Int|Uint|Float)\(\2Ty::\w+\))$/.test(s),v);
    return s.replaceAll("::",".");
  }
  source.push(kind.tokens.join(" "),impl.head.join(" ")+" {",decl.join(" "),fn.tokens.join(" "),"}");
  check(kind.body.join("")==="Int(IntTy),Uint(UintTy),Float(FloatTy),Str,Bool,Char,",kind.body);
  out.push("export type PrimTy = string;", "const ALL = [",...values.map(v=>"    "+variant(v)+","),"];","","const names = new Map<string, PrimTy>([");
  for(const {pattern,value} of arms){
    check(pattern.length===3 && pattern[0]==="sym",pattern);
    out.push("    ["+pattern.join("").replace("::",".")+", "+variant(value)+"],");
  }
  out.push("]);","","export const PrimTy = {","    ALL,",
    "    from_name(name: string): Option<PrimTy> {","        return names.get(name) ?? None;","    },","};","");
}

export async function hirFragment(input?:string){
  const path="rustc_hir/src/hir",file=resolve(import.meta.dir,"../compiler",path+".rs"),target=resolve(import.meta.dir,"../output",path+".partial.ts");
  const t=rustTokens(input??await Bun.file(file).text());
  const source=macroUses(t,["IntTy","FloatTy","UintTy","sym","Label","LitKind","BindingMode","BinOp","AssignOp","UnOp","HirId","OwnerId","LocalDefId","DUMMY_SP","Ident","Span","Spanned","Res"]);
  const out=['import { hir, $hir, IntTy, FloatTy, UintTy, sym, Self, Label, LitKind, AssignOp, BinOp, BindingMode, UnOp, HirId, OwnerId, LocalDefId, DUMMY_SP, Ident, Span, Spanned, Res, usize, ParamName, GenericParamKind, WherePredicateKind, GenericArg, AssocItemConstraint, Option, bool, None, Enum, Kind as K, one, unit } from "'+modulePath(target,resolve(import.meta.dir,"hir"))+'";',""];
  function record(name:string){
    const def=item(t,"struct",name);
    source.push(def.tokens.join(" "));
    const generic=def.head.slice(3).join("").replace("'hir","hir").replace("=()","=void");
    check(!generic || /^<hir(,R=Res|,Unambig=void)?>$/.test(generic),def.head);
    if(name==="Stmt"){
      out.push("export class "+name+generic+" {","    constructor(",...fields(def.body).map(f=>"        public "+f.trim()),"    ) {}");
      out.push("}","");
      return;
    }
    out.push("export interface "+name+generic+" {",...fields(def.body),"}","");
  }
  function enumeration(name:string,tags?:string[]){
    const def=item(t,"enum",name);
    if(!tags){
      source.push(def.tokens.join(" "));
      out.push(numericEnum(name,def.body,name).ts,"");
      return;
    }
    const selected=new Set(tags);
    const variants=parts(def.body).filter(p=>selected.delete(p[0]));
    check(!selected.size,[...selected]);
    source.push(def.head.join(" ")+" { "+variants.map(v=>v.join(" ")+",").join(" ")+" }");
    if(variants.every(v=>v.length===1)){
      out.push(numericEnum(name,variants.flatMap(v=>[...v,","]),name).ts,"");
      return;
    }
    out.push("export const "+name+" = {");
    for(const v of variants){
      const tag=JSON.stringify(v[0]);
      if(v.length===1)out.push("    "+v[0]+": unit("+tag+"),");
      else{
        check(v[1]==="(" && groupEnd(v,1)===v.length,v);
        const args=parts(v.slice(2,-1)).map(type);
        check(args.length>0 && args.length<=4,v);
        if(v[0]==="Infer" && args[0]==="Unambig"){
          out.push("    Infer: K.Infer(),");
          continue;
        }
        if((name==="ExprKind" && v[0]==="Tup") || ["Let","Binding","Binary","Unary","Assign","AssignOp","Lit","Path","Call","Block","Expr","Semi","UnsafeBlock","Resolved","TypeRelative"].includes(v[0])){
          out.push("    "+v[0]+": K."+v[0]+"<"+args.join(", ")+">(),");
          continue;
        }
        check(args.length===1,v);
        out.push("    "+v[0]+": one<"+args[0]+">()("+tag+"),");
      }
    }
    const params=def.head.slice(3).join("").replace("'hir","hir").replace("=()","=void");
    out.push("};","export type "+name+params+" = Enum<typeof "+name+">;","");
  }
  record("Path");
  record("PathSegment");
  const impl=item(t,"impl","PathSegment"),fn=item(impl.body,"fn","new");
  const args=item(impl.body,"fn","args");
  check(args.body.join("")==="ifletSome(refargs)=self.args{args}else{GenericArgs::NONE}",args.body);
  source.push(impl.head.join(" ")+" { "+fn.tokens.join(" ")+" "+args.tokens.join(" ")+" }");
  check(fn.body.slice(0,2).join("")==="PathSegment{",fn.body);
  const init=parts(fn.body.slice(2,-1));
  out.push("export const PathSegment = {","    new<hir>(ident: Ident, hir_id: HirId, res: Res): PathSegment<hir> {","        return {",
     ...init.map(p=>"            "+p.join("").replace(":",": ")+","),"        };","    },",
    "    args<hir>(self: PathSegment<hir>): GenericArgs<hir> {","        return self.args ?? GenericArgs.NONE;","    }","};","");
  enumeration("GenericArgsParentheses");
  record("GenericArgs");
  const ga=item(t,"impl","GenericArgs");
  const none=ga.body.slice(0,top(ga.body,";")+1),left=top(none,"{");
  check(none.slice(0,left).join("")==="pubconstNONE:&'hirGenericArgs<'hir>=&GenericArgs",none);
  source.push(ga.head.join(" ")+" { "+none.join(" ")+" }");
  out.push("export const GenericArgs = {","    NONE: {",
    ...parts(none.slice(left+1,-2)).map(f=>"        "+f.join("").replace("&[]","[]").replace("::",".").replace(":",": ")+","),
    "    } as const","};","");
  record("GenericParam");
  enumeration("GenericParamSource");
  record("GenericParamCount");
  record("Generics");
  const generics=item(t,"impl","Generics"),empty=item(generics.body,"fn","empty");
  source.push(generics.head.join(" ")+" { "+empty.tokens.join(" ")+" }");
  const open=top(empty.body,"{"),end=groupEnd(empty.body,open);
  check(empty.body.slice(0,open).join("")==="constNOPE:Generics<'_>=Generics" &&
    empty.body.slice(end).join("")===";&NOPE",empty.body);
  const entries=parts(empty.body.slice(open+1,end-1));
  out.push("export const Generics = {","    empty<hir>(): $hir<Generics<hir>> {",
    "        const NOPE: Generics<hir> = {",...entries.map(f=>"            "+f.join("").replace("&[]","[]").replace(":",": ")+","),
    "        };","        return NOPE;","    }","};","");
  record("WherePredicate");
  record("Block");
  record("Pat");
  record("PatField");
  enumeration("PatKind",["Missing","Wild","Binding"]);
  record("Stmt");
  enumeration("StmtKind",["Let","Item","Expr","Semi"]);
  record("LetStmt");
  enumeration("LocalSource");
  record("ExprField");
  enumeration("BlockCheckMode",["DefaultBlock","UnsafeBlock"]);
  enumeration("UnsafeSource");
  record("BodyId");
  record("Body");
  const body=item(t,"impl","Body"),id=item(body.body,"fn","id");
  check(id.body.join("")==="BodyId{hir_id:self.value.hir_id}",id.body);
  source.push(body.head.join(" ")+" { "+id.tokens.join(" ")+" }");
  out.push("export const Body = {","    id<hir>(self: Body<hir>): BodyId { return { hir_id: self.value.hir_id }; }","};","");
  const lit=top(t,"Lit");
  check(t[lit-1]==="type",t.slice(lit-2));
  const alias=t.slice(lit-2,top(t,";",lit)+1);
  source.push(alias.join(" "));
  out.push("export type Lit = "+type(alias.slice(4,-1))+";","");
  record("Expr");
  enumeration("ExprKind",["Array","Call","Tup","Lit","Block","Path","Binary","Unary","Assign","AssignOp"]);
  enumeration("QPath",["Resolved","TypeRelative"]);
  record("Ty");
  enumeration("TyKind",["Tup","Path","Infer"]);
  record("Param");
  primitiveTypes(t,source,out);
  record("ItemId");
  const ts=out.join("\n");
  const report=checkSimilarity(path+".rs 片段",source.join("\n"),ts);
  return {target,report,ts};
}
if(import.meta.main){
  const {target,report,ts}=await hirFragment();
  console.log(report);
  await Bun.write(target,ts);
}

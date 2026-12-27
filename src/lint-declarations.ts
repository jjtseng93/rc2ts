// Lower shared declaration helpers only after checking the ABI patterns,
// function pointer payloads and span diagnostics at every callback site.
import type {RecordIndex,RecordScope} from "./record-index";
import type {Use} from "./use";
import type {Helper} from "./lint-functions";
import type {Callback} from "./lint-multi";
import {signature,variantTags} from "./lint-handler";
import {MethodSyntax} from "./method-syntax";
import {decodeRustString} from "./unescape";
import {shape} from "./record-repetitions";
import {recordFields,typeName,variants} from "./record-fields";
import {decl,formals} from "./receiver-types";

function check(test:unknown,message:string):asserts test{
  if(!test)throw SyntaxError("unverified declaration visitor "+message);
}
export function declarations(index:RecordIndex,hir:RecordScope,context:RecordScope,pass:{keys:string[];name:string},uses:Use[],methods:Callback[],helper:Helper){
  const {scope}=index;

  const fn=scope.find(["FnKind"]),abi=scope.find(["ExternAbi"]),res=scope.find(["Res"]);
  check(fn?.name==="FnKind"&&abi?.name==="ExternAbi"&&res?.name==="Res"&&methods.some(m=>m.fn==="check_fn"),"types");
  signature(scope.find(["LocalDefId"])?.owner,"pub struct LocalDefId { pub local_def_index:DefIndex, }");
  signature(fn.owner,"ItemFn(Ident,&'a Generics<'a>,FnHeader),");
  signature(abi.owner,"pub enum ExternAbi {");
  signature(res.owner,"Def(DefKind,DefId),");
  signature(context,"pub fn qpath_res(&self,qpath:&hir::QPath<'_>,id:hir::HirId)->Res");
  signature(context.find(["Session"])?.owner.find(["SourceMap"])?.owner,"pub fn span_extend_to_prev_char(&self,sp:Span,c:char,accept_newlines:bool)->Span");
  check(scope.prelude("matches")&&!scope.macro(["matches"])&&scope.primitive("bool")&&
    fn.owner===hir.find(["crate","intravisit"])?.owner.child("intravisit")&&
    context.find(["Res"])?.owner===res.owner&&hir.find(["ExternAbi"])?.owner===abi.owner&&
    scope.find(["Span"])?.owner===hir.find(["Span"])?.owner&&scope.find(["LocalDefId"])?.owner===hir.find(["LocalDefId"])?.owner,"imports");
  signature(hir,"pub enum AmbigArg {}");
  signature(hir,"pub output:FnRetTy<'hir>,");
  signature(hir,"pub asyncness:IsAsync,pub abi:ExternAbi,");
  signature(hir,"pub struct FnSig<'hir>{pub header:FnHeader,pub decl:&'hir FnDecl<'hir>,");
  signature(hir,"pub struct FnPtrTy<'hir>{pub safety:Safety,pub abi:ExternAbi,pub generic_params:&'hir [GenericParam<'hir>],pub decl:&'hir FnDecl<'hir>,");
  signature(hir,"pub kind:ForeignItemKind<'hir>,");
  signature(hir,"Fn(FnSig<'hir>,&'hir [Param<'hir>],&'hir Generics<'hir>),");
  signature(hir,"FnPtr(&'hir FnPtrTy<'hir>),");
  signature(hir,"Return(&'hir Ty<'hir>),");
  signature(hir,"Path(QPath<'hir>),");
  signature(hir,"pub fn span(&self)->Span {match *self {Self::DefaultReturn(span)=>span,Self::Return(ref ty)=>ty.span,}}");
  const reserved=[pass.name,...pass.keys,...uses.map(u=>u.local),"Level","matches",helper.name];
  function locals(...names:string[]){
    const all=[...reserved,...names];
    check(new Set(all).size===all.length&&names.every(n=>typeName(n)===n),"shadowed binding");
  }
  const variantsByName=variants(decl(abi).row.slice(formals(abi).end+1,-1));
  function unit(name:string){
    const v=variantsByName.get(name);
    check(v&&!v.tuple&&!v.fields,"unit ABI");
    return "ExternAbi."+typeName(name);
  }
  const bodies=methods.map(({body:c,p,fn})=>{
    const {cx,arg}=p;
    if(fn==="check_fn"){
      const {kind,decl}=p;
      locals(cx,kind,decl,"_1","_2");
      c.need(helper.name);
      const args=c.group("(");if(args.at(-1)===",")args.pop();
      const pattern=shape(args,"@cx,@decl,!matches!(@kind,FnKind::ItemFn(..,hir::FnHeader{abi:ExternAbi::@abi,..}))",{cx,kind,decl});
      check(pattern,"ABI pattern");c.need(";");c.done();
      return helper.name+"("+cx+", "+decl+", !matches("+kind+", FnKind.ItemFn, hir.FnHeader({ abi: "+unit(pattern.abi)+" })));";
    }
    const foreign=fn==="check_foreign_item",kind=foreign?"ForeignItemKind":"TyKind",variant=foreign?"Fn":"FnPtr";
    c.need("if","let","hir","::",kind,"::",variant,"(");
    const sig=c.take();locals(cx,arg,sig);
    if(foreign)c.need(",","..");
    c.need(")","=",arg,".","kind","{",helper.name,"(",cx,",",sig,".","decl",",");
    let condition:string;
    if(c.peek()==="true"||c.peek()==="false")condition=c.take();
    else{
      check(!foreign,"function pointer");
      c.need(sig,".","abi");
      const op=c.take();
      check(op==="!="||op==="==","comparison");
      c.need("ExternAbi","::");
      condition=sig+".abi "+op+"= "+unit(c.take());
    }
    c.need(")",";","}");c.done();
    return "let "+sig+" = hir."+kind+"."+variant+"("+arg+".kind);\nif ("+sig+") {\n    "+helper.name+"("+cx+", "+sig+".decl, "+condition+");\n}";
  });
  const params=shape(helper.args,"@cx:&LateContext<'_>,@decl:&hir::FnDecl<'_>,@foreign:bool");
  check(params&&helper.returns==="void","helper args");
  const {cx,decl:input,foreign}=params,c=new MethodSyntax(helper.body);
  c.need("if","let","hir","::","FnRetTy","::","Return","(");
  const output=c.take();
  c.need(")","=",input,".","output","&&","let","hir","::","TyKind","::","Path","(");
  const path=c.take();
  c.need(")","=",output,".","kind","&&","let","Res","::","Def","(","..",",");
  const id=c.take();
  c.need(")","=",cx,".","qpath_res","(","&",path,",",output,".","hir_id",")","&&",cx,".","tcx",".","is_lang_item","(",id,",","LangItem","::");
  const lang=typeName(c.take());
  check(scope.variant(["LangItem",lang])?.name==="LangItem","lang item");
  c.need(")","{","let");
  const span=c.take();locals(cx,input,foreign,output,path,id,span);
  c.need("=",cx,".","sess","(",")",".","source_map","(",")",".","span_extend_to_prev_char","(",input,".","output",".","span","(",")",",");
  const token=c.take(),character=decodeRustString(token.slice(1,-1));
  check(token.startsWith("'")&&token.endsWith("'")&&character.isWellFormed()&&Array.from(character).length===1,"character");
  c.need(",");
  const lines=c.take();check(["true","false"].includes(lines),"line crossing");
  c.need(")",";","if",foreign);
  const diagnostics=new Map<string,string>();
  function emit(){
    const e=new MethodSyntax(c.group("{"));
    e.need(cx,".","emit_span_lint","(");
    const key=e.take();
    e.need(",",input,".","output",".","span","(",")",",");
    const name=typeName(e.take()),b=scope.find([name]),d=b?.owner.source().items.get(name);
    check(pass.keys.includes(key)&&b?.kind==="struct"&&d&&d.attrs.some(a=>shape(a,"derive(Diagnostic)")),"diagnostic "+name);
    const fields=recordFields(d.row.slice(d.row.indexOf("{",d.start)+1,-1),a=>["suggestion","primary_span","label"].includes(a[0]));
    const field=fields.get(span);
    check(fields.size===1&&field&&scope.accessible(b.owner,field.vis)&&shape(field.type,"Span")&&
      b.owner.find(["Span"])?.owner===hir.find(["Span"])?.owner,"span field");
    e.need("{",span,"}",")",";");e.done();
    diagnostics.set(name,"export function "+name+"(fields: { "+span+": Span }) { return { tag: "+JSON.stringify(name)+", "+span+": fields."+span+" }; }");
    return cx+".emit_span_lint("+key+", "+input+".output.span(), "+name+"({ "+span+" }));";
  }
  const positive=emit();c.need("else");const negative=emit();c.need("}");c.done();
  const extras=[
    ...helper.docs,"function "+helper.name+"("+cx+": LateContext, "+input+": hir.FnDecl, "+foreign+": boolean) {",
    "    let "+output+" = hir.FnRetTy.Return("+input+".output);",
    "    if ("+output+") {",
    "        let "+path+" = hir.TyKind.Path("+output+".kind);",
    "        if ("+path+") {",
    "            let "+id+" = Res.Def("+cx+".qpath_res("+path+", "+output+".hir_id));",
    "            if ("+id+" !== null && "+cx+".tcx.is_lang_item("+id+", LangItem."+lang+")) {",
    "                let "+span+" = "+cx+".sess().source_map().span_extend_to_prev_char("+input+".output.span(), "+JSON.stringify(character)+", "+lines+");",
    "                if ("+foreign+") {","                    "+positive,"                } else {","                    "+negative,"                }",
    "            }","        }","    }","}",""
  ];
  const contracts=[
    variantTags(abi.owner,"ExternAbi"),
    variantTags(fn.owner,"FnKind","FnTag"),
    variantTags(res.owner,"Res","ResTag"),
    variantTags(hir,"ForeignItemKind","ForeignTag"),
    variantTags(hir,"TyKind","TyTag"),
    variantTags(hir,"FnRetTy","ReturnTag"),
    'export type Span = {};',
    'export type LocalDefId = {};',
    'type DefId = {};',
    'type Resolution = { tag: ResTag.Def; id: DefId } | { tag: Exclude<ResTag, ResTag.Def>; id: null };',
    'export const Res = { Def(r: Resolution) { return r.tag === ResTag.Def ? r.id : null; } };',
    'export type FnKind = { tag: FnTag.ItemFn; header: hir.FnHeader } | { tag: Exclude<FnTag, FnTag.ItemFn>; header: null };',
    'export const FnKind = FnTag;',
    'export function matches(kind: FnKind, tag: FnTag.ItemFn, pattern: (header: hir.FnHeader) => boolean) {',
    '    return kind.tag === tag && pattern(kind.header);',
    '}',
    'export namespace hir {',
    '    export type AmbigArg = never;',
    '    export type Body = {};',
    '    export interface FnHeader { abi: ExternAbi }',
    '    export function FnHeader(pattern: FnHeader) { return (header: FnHeader) => header.abi === pattern.abi; }',
    '    export interface FnDecl { output: FnRetTy }',
    '    interface FnSig { decl: FnDecl }',
    '    interface FnPtrTy extends FnSig { abi: ExternAbi }',
    '    type ForeignItemKind = { tag: ForeignTag.Fn; sig: FnSig } | { tag: Exclude<ForeignTag, ForeignTag.Fn>; sig: null };',
    '    export interface ForeignItem { kind: ForeignItemKind }',
    '    export const ForeignItemKind = { Fn(k: ForeignItemKind) { return k.tag === ForeignTag.Fn ? k.sig : null; } };',
    '    type TyKind = { tag: TyTag.FnPtr; pointer: FnPtrTy; path: null } | { tag: TyTag.Path; pointer: null; path: object } |',
    '        { tag: Exclude<TyTag, TyTag.FnPtr | TyTag.Path>; pointer: null; path: null };',
    '    export interface Ty<A = void> { kind: TyKind; hir_id: unknown; span: Span }',
    '    export const TyKind = {',
    '        FnPtr(k: TyKind) { return k.tag === TyTag.FnPtr ? k.pointer : null; },',
    '        Path(k: TyKind) { return k.tag === TyTag.Path ? k.path : null; }',
    '    };',
    '    type Output = { tag: ReturnTag.Return; ty: Ty; span: null } | { tag: ReturnTag.DefaultReturn; ty: null; span: Span };',
    '    export class FnRetTy {',
    '        constructor(readonly value: Output) {}',
    '        static Return(o: FnRetTy) { return o.value.tag === ReturnTag.Return ? o.value.ty : null; }',
    '        span() { return this.value.tag === ReturnTag.DefaultReturn ? this.value.span : this.value.ty.span; }',
    '    }',
    '}',
    ...diagnostics.values(),
    'export interface LateContext {',
    '    tcx: { is_lang_item(id: DefId, lang: LangItem): boolean };',
    '    qpath_res(path: object, id: unknown): Resolution;',
    '    sess(): { source_map(): { span_extend_to_prev_char(sp: Span, c: string, accept_newlines: boolean): Span } };',
    '    emit_span_lint(lint: Lint, span: Span, diagnostic: { tag: string; '+span+': Span }): void;',
    '}'
  ];
  return {bodies,contracts,extras,required:["ExternAbi","FnKind","Res","Span","LocalDefId",...diagnostics.keys()],runtime:[],additional:["matches"]};
}

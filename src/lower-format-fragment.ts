import {formatBytecode} from "./format-bytecode";
import {resolve} from "node:path";
import {item,parts,top} from "./fragment";
import {groupEnd,rustTokens} from "./rust";
import {symbols} from "./token-type-fragment";
import {modulePath} from "./modules";
import {macroUses} from "./mbe-fragment";
import {checkSimilarity} from "./similarity";
type Tokens=string[];
function check(ok:unknown,t:Tokens):asserts ok {
  if(!ok)throw SyntaxError("不支援的格式 lowering "+t.slice(0,60).join(" "));
}

async function names(root:string,kind:string,keys:string[]){
  const read=async(name:string)=>rustTokens(await Bun.file(resolve(root,name+".rs")).text());
  const table=item(await read("rustc_attr_ir/src/lang_items"),"language_item_table","!").body;
  const entry=parts(table,";").find(p=>p[0]===kind);
  check(entry && entry[2]==="sym" && entry[8]==="Target",entry??[kind]);
  const values=symbols(await read("rustc_span/src/symbol"));
  function symbol(name:string){
    const value=values.get("sym."+name);
    check(value,[name]);
    return value;
  }
  return ["const LangItem = { "+kind+": new LanguageItem("+symbol(entry[4])+", "+JSON.stringify(entry[10])+") };",
    "const symbols = { "+keys.map(k=>k+": "+symbol(k)).join(", ")+" };"];
}

export async function lowerFormatFragment(input?:string){
  const root=resolve(import.meta.dir,"../compiler"),path="rustc_ast_lowering/src/format",file=resolve(root,path+".rs"),target=resolve(import.meta.dir,"../output",path+".partial.ts");
  const t=rustTokens(input??await Bun.file(file).text());
  const source=macroUses(t,["Cow","LangItem","FxIndexMap","hir","ByteSymbol","DesugaringKind","Span","Symbol","sym","LoweringContext"]);
  const argument=item(t,"enum","ArgumentType");
  check(argument.body.join("")==="Format(FormatTrait),Usize,",argument.body);
  source.splice(1,0,"use rustc_ast::*;");

  const impl=item(t,"impl","LoweringContext"),lower=item(impl.body,"fn","lower_format_args"),l=lower.body;
  // No nested arguments can be flattened or inlined on the literal path.
  const gate=top(l,"if"),after=groupEnd(l,top(l,"{",gate));
  check(l.slice(0,gate).join("")==="letallow_const=fmt.arguments.all_args().is_empty();letmutfmt=Cow::Borrowed(fmt);letsp=self.mark_span_with_reason(DesugaringKind::FormatLiteral{is_source_literal_for_diagnostics_only:fmt.is_source_literal,},sp,sp.ctxt().outer_expn_data().allow_internal_unstable,);" &&
    l.slice(after).join("")==="expand_format_args(self,sp,&fmt,allow_const)",l);
  source.push([...impl.head,"{",...lower.head,"{",...l.slice(0,gate),...l.slice(after),"}","}"].join(" "));
  const expand=item(t,"fn","expand_format_args"),b=expand.body;
  const lit=top(b,"incomplete_lit")-2,bytecode=top(b,"bytecode")-2,loop=top(b,"for");
  const arm=b.indexOf("=>",loop),first=top(b,"if",arm+2),next=groupEnd(b,top(b,"{",first)),last=top(b,"if",top(b,";",next));
  const call=top(b,"{",last),end=groupEnd(b,call);
  check(b.slice(arm-7,arm).join("")==="&FormatArgsPiece::Literal(sym)" &&
    b.slice(first,next).join("")==="ifletSome(FormatArgsPiece::Literal(_))=template.get(i+1){incomplete_lit.push_str(sym.as_str());continue;}" &&
    b.slice(next,last).join("")==="letmuts=ifincomplete_lit.is_empty(){sym.as_str()}else{incomplete_lit.push_str(sym.as_str());&incomplete_lit};" &&
    b.slice(last,call).join("")==="ifi+1==template.len()&&bytecode.is_empty()",b.slice(arm-7,call));
  const body=b.slice(call+1,end-1);
  const binding=/^letfrom_str=ctx\.arena\.alloc\(ctx\.expr_lang_item_type_relative\(macsp,LangItem::(\w+),ifallow_const\{sym::(\w+)\}else\{sym::(\w+)\},\)\);/.exec(body.join(""));
  check(binding && body.slice(top(body,";")+1).join("")==="letsym=ifincomplete_lit.is_empty(){sym}else{Symbol::intern(s)};lets=ctx.expr_str(fmt.span,sym);letargs=ctx.arena.alloc_from_iter([s]);returnhir::ExprKind::Call(from_str,args);",body);
  const empty=b[b.indexOf("sym",bytecode)+2];
  check(b.slice(bytecode,loop).join("")==="letmutbytecode=Vec::new();lettemplate=iffmt.template.is_empty(){&[FormatArgsPiece::Literal(sym::"+empty+")][..]}else{&fmt.template[..]};",b.slice(bytecode,loop));
  source.push(argument.tokens.join(" "));
  const {makeCount,tail,rs}=formatBytecode(t,b,end,source);
  check(b.slice(top(b,";")+1,lit).join("")==="letmutargmap=FxIndexMap::default();" && b.slice(top(b,";",lit)+1,bytecode).join("")==="letmutimplicit_arg_index=0;",b);
  source.push([...expand.head,"{",...b.slice(0,end),...rs,"}"].join(" "));
  const [,kind,regular,nonconst]=binding;
  const out=['import { Cow, LanguageItem, hir, DesugaringKind, Span, Symbol, Base, FormatArgs, FormatArgsPiece, bool, String, Vec, as_str, outer_expn_data, ByteSymbol, FxIndexMap, FormatTrait, FormatAlignment, FormatSign, FormatDebugHex, FormatCount, None, u16, usize, unwrap_or, as_bytes, floor_char_boundary } from "'+modulePath(target,resolve(import.meta.dir,"lower-format"))+'";',"",
    ...await names(root,kind,[empty,regular,nonconst,"new"]),"",
    "export class LoweringContext<hir> extends Base<hir> {",
    "    lower_format_args(sp: Span, fmt: FormatArgs): hir.ExprKind<hir> {",
    "        let self = this;","        let allow_const = fmt.arguments.all_args().length === 0;",
    "        fmt = Cow.Borrowed(fmt);","        sp = self.mark_span_with_reason(",
    "            DesugaringKind.FormatLiteral({ is_source_literal_for_diagnostics_only: fmt.is_source_literal }),",
    "            sp, outer_expn_data(sp).allow_internal_unstable,","        );","        return expand_format_args(self, sp, fmt, allow_const);","    }","}","",
    "const ArgumentType = { Format: (ty: FormatTrait) => ty, Usize: -1 as const };","",makeCount,"","function expand_format_args<hir>(","    ctx: LoweringContext<hir>,","    macsp: Span,","    fmt: FormatArgs,","    allow_const: bool,",
    "): hir.ExprKind<hir> {","    macsp = ctx.lower_span(macsp);","    let argmap = FxIndexMap.default();","    let incomplete_lit = String.new();","    let implicit_arg_index = 0;",
    "    let bytecode = Vec.new();","    let template = !fmt.template.length ? [FormatArgsPiece.Literal(symbols."+empty+")] : fmt.template;",
    "    for (let i = 0; i < template.length; i++) {","        let piece = template[i];",
    '        if (piece.tag === "Literal") {',
    "        let sym = piece.text;",'        if (template[i + 1]?.tag === "Literal") {',
    "            incomplete_lit.push_str(as_str(sym));","            continue;","        }",
    "        let s = as_str(sym);","        if (!incomplete_lit.is_empty()) {","            incomplete_lit.push_str(as_str(sym));",
    "            s = incomplete_lit.value;","        }",
    "        if (i + 1 === template.length && !bytecode.length) {",
    "            let from_str = ctx.arena.alloc(ctx.expr_lang_item_type_relative(",
    "                macsp, LangItem."+kind+", allow_const ? symbols."+regular+" : symbols."+nonconst+",","            ));",
    "            sym = incomplete_lit.is_empty() ? sym : Symbol.intern(s);",
    "            let arg = ctx.expr_str(fmt.span, sym);","            let args = ctx.arena.alloc_from_iter([arg]);",
    "            return hir.ExprKind.Call(from_str, args);","        }"];
  const start=out.indexOf("        let sym = piece.text;");
  check(start>=0,body);
  for(let i=start;i<out.length;i++)out[i]="    "+out[i];
  out.push(tail,"");
  const ts=out.join("\n");
  const report=checkSimilarity(path+".rs 片段",source.join("\n"),ts);
  return {target,report,ts};
}
if(import.meta.main){
  const {target,report,ts}=await lowerFormatFragment();
  console.log(report);
  await Bun.write(target,ts);
}

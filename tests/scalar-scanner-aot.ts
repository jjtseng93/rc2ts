import {Parser, ParseMode, Alignment, DebugHex} from "../output/rustc_parse_format/src/lib";

const raw="\n        .intel_syntax noprefix\n        nop";
const asm=Parser.new(raw,0,'r"'+raw+'"',false,ParseMode.InlineAsm);
if(!asm.is_source_literal||asm.next()?.data!==raw||asm.next()!==null)throw Error("source literal");
const spans=asm.line_spans;
let lines="";
for(const span of spans)lines+=span.start+".."+span.end+",";
if(lines!=="2..2,11..33,42..45,")throw Error("asm spans");

const cooked=Parser.new("\t{}",null,'"\\t{}"',false,ParseMode.Format);
if(!cooked.is_source_literal||cooked.next()?.data!=="\t")throw Error("escaped tab");
const implicit=cooked.next()?.data;
if(!implicit||typeof implicit==="string"||implicit.position.index()!==0||implicit.position_span.start!==4||implicit.position_span.end!==4)throw Error("implicit argument");

const flags=Parser.new("{thing:blah}",null,null,false,ParseMode.Diagnostic);
const item=flags.next()?.data;
if(!item||typeof item==="string"||item.position.index()!==null||item.format.ty!=="blah"||item.format.ty_span?.start!==7||item.format.ty_span.end!==12)throw Error("diagnostic modifiers");

const text="{3:🦀>+#08.2x?}";
const spec=Parser.new(text,2,'r##"'+text+'"##',false,ParseMode.Format);
const arg=spec.next()?.data;
if(!arg||typeof arg==="string"||!spec.is_source_literal||arg.position.index()!==3||arg.format.fill!=="🦀"||
   arg.format.align!==Alignment.AlignRight||arg.format.debug_hex!==DebugHex.Lower||arg.format.ty!=="?"||
   !arg.format.zero_pad||!arg.format.alternate)throw Error("Unicode fill and numeric index");

for(const s of ["{","}","{3a}","{:|}","{:>>>}","{18446744073709551616}","{:18446744073709551616}",
  "{: .18446744073709551616}","{:.18446744073709551616}","{_}","{r#變數}","{x!r}","{?}","{=}",
  "{x.y}","{x.0}","{,}","{+}","{>}", "{:?#}","{+:}","{x🦀}"]){
  const p=Parser.new(s,null,null,false,ParseMode.Format);
  p.next();
  const first=p.errors.at(0);
  if(!first)throw Error("missing diagnostics: "+s);
  console.log(s,first.description,first.span.start,first.span.end);
}

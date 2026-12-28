import { StrCursor } from "../output/rustc_builtin_macros/src/format_foreign";
import { Utf8View } from "../src/utf8-view";
import {Ok,Err} from "../src/compat";
function check(ok:boolean,label:string){if(!ok)throw Error(label);}
export function walk(){
  const text='é🦀a中文\n"\\',s=Utf8View.from(text);
  const start=StrCursor.new_at(s,0);
  const next=start.at_next_cp();
  if(!next)throw Error("empty");
  const cp=next.next_cp();
  if(!cp)throw Error("short");
  const emoji=cp.cp,end=cp.self;
  check(start.at===0&&next.at===2&&end.at===6&&emoji.value==="🦀"&&emoji.len_utf8()===4,"scalar offset");
  check(end.slice_before().to_string()==="é🦀"&&end.slice_after().to_string()==='a中文\n"\\',"byte slices");
  check(end.slice_between(next)?.to_string()==="🦀"&&next.slice_between(end)?.to_string()==="🦀","reversed bounds");
  check(start.slice_between(StrCursor.new_at(Utf8View.from(text),2))===null,"different allocation");
  check(start.slice_between(StrCursor.new_at(s.slice(0,2),2))===null,"different length");
  check(start.slice_between(StrCursor.new_at(s.slice(0),2))?.to_string()==="é","same location and length");
  const a=StrCursor.new_at(s.slice(2),0),b=StrCursor.new_at(s.slice(2),4);
  check(a.slice_between(b)?.to_string()==="🦀","shared range");
  let message="";
  let reject=false;
  const error=Error("formatter");
  const writer={write_str(piece:string){if(reject)return Err(error);message+=piece;return Ok(undefined);}};
  const result=end.fmt(writer);
  if(!result.ok)throw result.error;
  check(message==='StrCursor("é🦀" | "a中文\\n\\"\\\\")',"debug "+message);
  reject=true;
  const failure=end.fmt(writer);
  check(!failure.ok&&failure.error===error,"write error");
  check(start.try_seek_right_cp()&&start.at===2,"borrowed");
  start.seek_right(s.len()-2);
  check(!start.try_seek_right_cp()&&start.at_next_cp()===null&&start.next_cp()===null,"end");
  let invalid=0;
  try{StrCursor.new_at(s,1).cp_after();}catch{invalid++;}
  try{s.slice(1,2);}catch{invalid++;}
  try{s.slice(0,s.len()+1);}catch{invalid++;}
  check(invalid===3,"invalid range");
}
if(import.meta.main)walk();

import {iter_subs,parse_next_substitution,Substitution} from "../output/rustc_builtin_macros/src/format_foreign/shell/mod";
export function shell(){
   const s=Utf8View.from("🦀$0é$NAME!$$$9$_a_0-$");
   let iter=iter_subs(s,3);
   check(iter.size_hint()[0]===0&&iter.size_hint()[1]===s.len(),"size");
   let out="";
   for (;;) {
       let match=iter.next();
       if(!match)break;
       const translated=match.translate();
       const p=match.position();
       out+=match.to_string()+":"+(translated.ok?translated.value:"<escape>")+"@"+p.start+".."+p.end+";";
   }
   check(out==="$0:{0}@7..9;$NAME:{NAME}@11..16;$$:<escape>@17..19;$9:{9}@19..21;$_a_0:{_a_0}@21..26;",out);
   check(!parse_next_substitution(Utf8View.from("$🦀$NAME")),"invalid char");
   check(!parse_next_substitution(Utf8View.from("")),"empty");
   check(iter.size_hint()[1]===2,"invalid retained");
   const result=parse_next_substitution(Utf8View.from("a$10"));
   if(!result)throw Error("missing");
   check(result.sub.to_string()==="$1"&&result.tail.to_string()==="0","one digit");
   const copy=Substitution.Escape([0,2]);
   copy.set_position(4,6);
   check(copy.position().start===4&&copy.position().end===6,"moved");
   return out;
}
if(import.meta.main)shell();
import {test_escape,test_parse,test_iter,test_translation} from "../output/rustc_builtin_macros/src/format_foreign/shell/tests";
export function suite(){
  test_escape();
  test_parse();
  test_iter();
  test_translation();
}
if(import.meta.main)suite();

import * as printf from "../output/rustc_builtin_macros/src/format_foreign/printf/tests";
import {iter_subs as formats,parse_next_substitution as parse} from "../output/rustc_builtin_macros/src/format_foreign/printf/mod";
export function c_formats(){
    printf.test_escape();
    printf.test_parse();
    printf.test_iter();
    printf.test_translation();
    const text=Utf8View.from("🦀%04d中%% %s");
    const iter=formats(text,2);
    check(iter.size_hint()[1]===Math.floor(text.len()/2),"printf size");
    const first=iter.next();
    if(!first)throw Error("expected format");
    const p=first.position();
    check(p.start===6&&p.end===10&&first.to_string()==="%04d","byte offsets");
    const escape=iter.next();
    if(!escape)throw Error("expected escape");
    check(escape.position().start===13&&escape.to_string()==="%%","escape offset");
    const fallback=parse(Utf8View.from("%123456789d"));
    check(fallback?.part.to_string()==="%1"&&fallback.rest.to_string()==="23456789d","overflow fallback");
    const invalid=parse(Utf8View.from("%🦀"));
    check(invalid?.part.to_string()==="%🦀"&&!invalid.part.translate().ok,"unknown scalar");
}
if(import.meta.main)c_formats();

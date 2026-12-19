import {item} from "./fragment";
import {select} from "./projection";

// The format parser indexes the cooked string in UTF-8 bytes. Keep that
// position distinct from input_vec_index, which counts Unicode scalars.
export function positionMethods(impl:string[],source:string[]){
  const out:string[]=[];
  function method(name:string,signature:string,ranges:string[],body:string[]){
    const fn=item(impl,"fn",name);
    const selected=select(fn.body,...ranges);
    source.push(fn.head.join(" ")+" { "+selected.join(" ")+" }");
    out.push("    "+name+signature+" {","        let self = this;",...body.map(v=>"        "+v),"    }","");
  }
  method("consume","(c: char): bool",["self.consume_pos(c).is_some()"],
    ["return self.consume_pos(c) !== null;"]);
  method("consume_pos","(ch: char): Option<InputChar>",[
    "if let Some((r,i,c))=self.peek() && ch==c {self.input_vec_index+=1;return Some((r,i));} None"],
    ["let current = self.peek();","if (current && ch === current.ch) {","    self.input_vec_index += 1;","    return current;","}","return null;"]);
  method("ws","(): void",[
    "let rest = &self.input_vec[self.input_vec_index..];let step=rest.iter().position(|&(_,_,c)| !c.is_whitespace()).unwrap_or(rest.len());self.input_vec_index+=step;"],
    ["for (let c; (c = self.peek()) && /\\p{White_Space}/u.test(c.ch);) self.input_vec_index += 1;"]);
  method("argument","(): Argument",[
    "let start_idx=self.input_vec_index; let position=self.position(); self.ws(); let end_idx=self.input_vec_index; let format=match self.mode { ParseMode::Format=>self.format(),",
    "};let position=position.unwrap_or_else(||{let i=self.curarg; self.curarg+=1; ArgumentImplicitlyIs(i)});",
    "let position_span=self.input_vec_index2range(start_idx).start..self.input_vec_index2range(end_idx).start;Argument{position,position_span,format}"],
    ["let start_idx = self.input_vec_index;","let position = self.position();","self.ws();",
      "let end_idx = self.input_vec_index;",'if (self.mode !== ParseMode.Format) throw SyntaxError("format mode");',
      "let format = self.format();","if (position === null) {","    let i = self.curarg;","    self.curarg += 1;",
      '    position = ["ArgumentImplicitlyIs", i];',"}",
      "let position_span = {start: self.input_vec_index2range(start_idx).start, end: self.input_vec_index2range(end_idx).start};",
      "return {position, position_span, format};"]);
  method("position","(): Option<Position>",[
    "if let Some(i)=self.integer(){Some(ArgumentIs(i.into()))}else{match self.peek(){Some((range,_,c)) if rustc_lexer::is_id_start(c)=>{",
    "let word=self.word();","Some(ArgumentNamed(word)) } _=>None,}}"],
    ["let i = self.integer();",'if (i !== null) return ["ArgumentIs", i];',
      "let c = self.peek();","if (c && rustc_lexer.is_id_start(c.ch)) {","    let word = self.word();",
      '    return ["ArgumentNamed", word];',"}","return null;"]);
  // Keep flag order and byte positions from the upstream parser. Unsupported
  // formatting options are diagnosed later by make_format_args.
  const pos=item(impl,"fn","format").body;
  const flags=select(pos,
    "if self.consume('<'){spec.align=AlignLeft;} else if self.consume('>'){spec.align=AlignRight;} else if self.consume('^'){spec.align=AlignCenter;}",
    "if self.consume('+'){spec.sign=Some(Sign::Plus);}else if self.consume('-'){spec.sign=Some(Sign::Minus);}",
    "if self.consume('#'){spec.alternate=true;}");
  const flagCode=flags.join(" ").replaceAll(" :: ",".").replaceAll(" . ",".").replace(/ \( (.*?) \)/g,"($1)")
    .replace(/if (self.consume\('[^']'\))/g,"if ($1)").replaceAll("Some(Sign.","(Sign.").replaceAll("= Align","= Alignment.Align")
    .replaceAll(" ;",";").replaceAll("} if","}\nif").split("\n");
  method("format","(): FormatSpec",[
    "let mut spec=FormatSpec::default(); if !self.consume(':'){return spec;}",
    "if let (Some((r,_,c)),Some((_,_,'>'|'<'|'^')))=(self.peek(),self.peek_ahead()){self.input_vec_index+=1;spec.fill=Some(c);spec.fill_span=Some(r);}",
    flags.join(" "),
    "let mut havewidth=false;if let Some((range,_))=self.consume_pos('0'){if let Some((r,_))=self.consume_pos('$'){spec.width=CountIsParam(0);spec.width_span=Some(range.start..r.end);havewidth=true;}else{spec.zero_pad=true;}}",
    "if !havewidth {let start_idx=self.input_vec_index; spec.width=self.count(); if spec.width!=CountImplied {let end=self.input_vec_index2range(self.input_vec_index).start; spec.width_span=Some(self.input_vec_index2range(start_idx).start..end);}}",
    "if let Some((range,_))=self.consume_pos('.') {if self.consume('*'){let i=self.curarg; self.curarg+=1; spec.precision=CountIsStar(i);}else{spec.precision=self.count();} spec.precision_span=Some(range.start..self.input_vec_index2range(self.input_vec_index).start);}",
    "let start_idx=self.input_vec_index;",
    `if self.consume('x'){if self.consume('?'){spec.debug_hex=Some(DebugHex::Lower);spec.ty="?";}else{spec.ty="x";}}
      else if self.consume('X'){if self.consume('?'){spec.debug_hex=Some(DebugHex::Upper);spec.ty="?";}else{spec.ty="X";}}
      else if let Some((range,_))=self.consume_pos('?'){spec.ty="?";`,
    "} else {spec.ty=self.word(); if !spec.ty.is_empty(){let start=self.input_vec_index2range(start_idx).start;let end=self.input_vec_index2range(self.input_vec_index).start;spec.ty_span=Some(start..end);}}spec"],
    ["let spec = FormatSpec.default();","if (!self.consume(':')) return spec;",
      "let fill = self.peek(), align = self.peek_ahead()?.ch;",
      "if (fill && (align === '>' || align === '<' || align === '^')) {","    self.input_vec_index += 1;",
      "    spec.fill = fill.ch;","    spec.fill_span = fill.r;","}",...flagCode,
      "let havewidth = false;","let range = self.consume_pos('0')?.r;","if (range) {",
      "    let r = self.consume_pos('$')?.r;","    if (r) {",'        spec.width = ["CountIsParam", 0];',
      "        spec.width_span = {start: range.start, end: r.end};","        havewidth = true;","    } else {","        spec.zero_pad = true;","    }","}",
      "if (!havewidth) {","    let start_idx = self.input_vec_index;","    spec.width = self.count();",'    if (spec.width !== "CountImplied") {',
      "        let end = self.input_vec_index2range(self.input_vec_index).start;","        spec.width_span = {start: self.input_vec_index2range(start_idx).start, end};","    }","}",
      "range = self.consume_pos('.')?.r;","if (range) {","    if (self.consume('*')) {","        let i = self.curarg;","        self.curarg += 1;",
      '        spec.precision = ["CountIsStar", i];',"    } else {","        spec.precision = self.count();","    }",
      "    spec.precision_span = {start: range.start, end: self.input_vec_index2range(self.input_vec_index).start};","}",
      "let start_idx = self.input_vec_index;",
      ...["x","X"].flatMap((c,i)=>[(i?"} else ":"")+"if (self.consume('"+c+"')) {","    if (self.consume('?')) {",
        "        spec.debug_hex = DebugHex."+(i?"Upper":"Lower")+";",'        spec.ty = "?";','    } else {','        spec.ty = "'+c+'";',"    }"]),
      "} else if (self.consume('?')) {",'    spec.ty = "?";',"} else {",
      "    spec.ty = self.word();","    if (spec.ty.length) {",
      "        let start = self.input_vec_index2range(start_idx).start;","        let end = self.input_vec_index2range(self.input_vec_index).start;",
      "        spec.ty_span = {start, end};","    }","}","return spec;"]);
  method("count","(): Count",[
    "if let Some(i)=self.integer(){if self.consume('$'){CountIsParam(i.into())}else{CountIs(i)}}else{",
    "let start_idx=self.input_vec_index;let word=self.word(); if word.is_empty(){CountImplied}else if let Some((r,_))=self.consume_pos('$'){CountIsName(word,self.input_vec_index2range(start_idx).start..r.start)}else{self.input_vec_index=start_idx;CountImplied}}"],
    ["let i = self.integer();",`if (i !== null) return self.consume('$') ? ["CountIsParam", i] : ["CountIs", i];`,
      "let start_idx = self.input_vec_index;","let word = self.word();",'if (!word.length) return "CountImplied";',
      "let r = self.consume_pos('$')?.r;",'if (r) return ["CountIsName", word, {start: self.input_vec_index2range(start_idx).start, end: r.start}];',
      "self.input_vec_index = start_idx;",'return "CountImplied";']);
  method("word","(): str",[
    'let index=self.input_vec_index;match self.peek(){Some((ref r,i,c)) if rustc_lexer::is_id_start(c)=>{self.input_vec_index+=1; (r.start,i)} _=>{return "";}};',
    "let (err_end,end):(usize,usize)=loop{if let Some((ref r,i,c))=self.peek(){if rustc_lexer::is_id_continue(c){self.input_vec_index+=1;}else{break (r.start,i);}}else{break (self.end_of_snippet,self.input.len());}};",
    'let word=&self.input[self.input_vec_index2pos(index)..end];if word=="_"{','description:"invalid argument name `_`".into(),',"} word"],
    ["let index = self.input_vec_index;","let c = self.peek();",'if (!c || !rustc_lexer.is_id_start(c.ch)) return "";',
      "self.input_vec_index += 1;","while ((c = self.peek()) && rustc_lexer.is_id_continue(c.ch)) self.input_vec_index += 1;",
      "let end = self.input_vec_index2pos(self.input_vec_index);","let word = slice(self.input, self.input_vec_index2pos(index), end);",
      'if (word === "_") throw SyntaxError("invalid argument name `_`");',"return word;"]);
  method("integer","(): Option<u16>",[
    "let mut cur:u16=0;let mut found=false;let mut overflow=false;let start_index=self.input_vec_index;",
    "while let Some((_,_,c))=self.peek(){if let Some(i)=c.to_digit(10){self.input_vec_index+=1;let (tmp,mul_overflow)=cur.overflowing_mul(10);let (tmp,add_overflow)=tmp.overflowing_add(i as u16);if mul_overflow || add_overflow {overflow=true;} cur=tmp;found=true;}else{break;}}",
    'if overflow {','label:"integer out of range for `u16`".into(),',"} found.then_some(cur)"],
    ["let cur = 0;","let found = false;","let overflow = false;","let start_index = self.input_vec_index;",
      "for (let c; (c = self.peek());) {","    let i = c.ch.charCodeAt(0) - 48;","    if (i < 0 || i > 9) break;",
      "    self.input_vec_index += 1;","    let tmp = cur * 10 + i;","    if (tmp > 65535) overflow = true;",
      "    cur = tmp & 65535;","    found = true;","}",
      'if (overflow) throw SyntaxError("integer out of range for `u16` at " + self.input_vec_index2pos(start_index));',
      "return found ? cur : null;"]);
  return out;
}

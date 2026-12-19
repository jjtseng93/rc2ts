import {positionMethods} from "./format-position";
import {select} from "./projection";
import {numericEnum} from "./unit-enum";
import {resolve} from "node:path";
import {item,parts,top,matchArms} from "./fragment";
import {groupEnd,rustTokens} from "./rust";
import {modulePath} from "./modules";
import {checkSimilarity} from "./similarity";

type Tokens=string[];
function declarations(t:Tokens,source:string[]){
  const out:string[]=[];
  const ty=(s:Tokens)=>s.join("").replaceAll("&'input","").replaceAll("<'input>","")
    .replaceAll("String","string").replaceAll("(","[").replaceAll(")","]").replaceAll(",",", ");
  for(const name of ["Argument","FormatSpec","Position","Alignment","Sign","DebugHex","Count","ParseError","Suggestion"]){
    const struct=["Argument","FormatSpec","ParseError"].includes(name);
    const def=item(t,struct?"struct":"enum",name);
    source.push(def.tokens.join(" "));
    if(struct && name!=="FormatSpec"){
      out.push("export type "+name+" = {");
      for(const f of parts(def.body)){
        check(f[0]==="pub" && f[2]===":",f);
        out.push("    "+f[1]+": "+ty(f.slice(3))+",");
      }
      out.push("}","");
    }else if(name==="FormatSpec"){
        const defaults=parts(def.body).map(f=>{
          const type=ty(f.slice(3));
          const value=type.startsWith("Option<")?"null":type==="bool"?"false":type==="str"?'""':
            type==="Alignment"?"Alignment.AlignUnknown":type==="Count"?'"CountImplied"':undefined;
          if(!value)throw SyntaxError(type);
          return "    "+f[1]+": "+type+" = "+value+";";
        });
        out.push("export class FormatSpec {",...defaults,"    static default() { return new FormatSpec(); }","}","");
    }else if(["Alignment","Sign","DebugHex"].includes(name)){
      out.push(numericEnum(name,def.body,name,true).ts,"");
    }else{
      const tags=parts(def.body).map(v=>{
        if(v[0]==="#"){
          check(v.slice(0,4).join("")==="#[default]",v);
          v=v.slice(4);
        }
        if(v.length===1)return JSON.stringify(v[0]);
        check(v[1]==="(" && groupEnd(v,1)===v.length,v);
        return "["+JSON.stringify(v[0])+", "+ty(v.slice(2,-1))+"]";
      });
      out.push("export type "+name+" =\n    "+tags.join("\n    | ")+";","");
    }
  }
  return out;
}
function check(ok:unknown,t:Tokens):asserts ok {
  if(!ok)throw SyntaxError("不支援的格式解析 "+t.slice(0,45).join(" "));
}
function next(body:Tokens,source:string[]){
  const fn=item(body,"fn","next"),b=fn.body,m=b.indexOf("match"),end=groupEnd(b,m+2);
  const arms=matchArms(b.slice(m+3,end-1));
  const out=["    next(): Option<Piece> {","        let self = this;","        let current = self.peek();","        if (current) {",
    "            let { r: {start, end}, idx, ch } = current;","            switch (ch) {"];
  const selected=b.slice(0,m+3);
  for(const {pattern,value} of arms){
    if(pattern[0]==="_"){
      check(value.join("")==="Some(Piece::Lit(self.string(idx)))",value);
      out.push("                default: return Piece.Lit(self.string(idx));");
      selected.push("_","=>",...value);
      continue;
    }
    const c=pattern[0],open=top(value,"{",1),last=groupEnd(value,open);
    check((c==="'{'" || c==="'}'") && value.slice(1,open).join("")==="self.input_vec_index+=1;ifletSome((_,i,"+c+"))=self.peek()" &&
      value.slice(open+1,last-1).join("")==="self.input_vec_index+=1;Some(Piece::Lit(self.string(i)))",value);
    selected.push(c,"=>",...value);
    out.push("                case "+c+":","                    self.input_vec_index += 1;",
      "                    if (self.peek()?.ch === "+c+") {","                        let i = self.peek()!.idx;",
      "                        self.input_vec_index += 1;","                        return Piece.Lit(self.string(i));","                    }",
    );
    if(c==="'{'"){
      const tail=value.slice(last);
      check(select(tail,"else{self.last_open_brace=Some(start..end);let arg=self.argument();self.ws();if let Some((close_brace_range,_))=self.consume_pos('}'){if self.is_source_literal{self.arg_places.push(start..close_brace_range.end);}}else{self.missing_closing_brace(&arg);} Some(Piece::NextArgument(Box::new(arg)))}}").length===tail.length,tail);
      out.push("                    self.last_open_brace = {start, end};","                    let arg = self.argument();",
        "                    self.ws();","                    let close_brace_range = self.consume_pos('}')?.r;",
        '                    if (!close_brace_range) throw SyntaxError("expected closing brace for format argument at " + idx);',
        "                    if (self.is_source_literal) self.arg_places.push({start, end: close_brace_range.end});",
        "                    return Piece.NextArgument(arg);");
    }
    else {
      const at=value.indexOf("ParseError")+1,fields=parts(value.slice(at+1,groupEnd(value,at)-1));
      check(fields.length===6 && value.slice(last).join("").startsWith("else{self.errors.push(ParseError{"),value);
      out.push("                    self.errors.push({");
      for(const f of fields){
        const expr=f.slice(2).join("").replace(".into()","").replace(/^Some\((.*),\)$/,"$1")
          .replace("start..end","{start, end}").replace("Suggestion::None",'"None"').replace(/^None$/,"null");
        out.push("                        "+f[0]+": "+expr+",");
      }
      out.push("                    });","                    return null;");
    }
  }
  check(arms.length===3,b);
  source.push([...fn.head,"{",...selected,"}","}","else","{",...b.slice(end+3,-1),"}","}"].join(" "));
  check(b.slice(end+3,-1).join("")==="ifself.is_source_literal{letspan=self.cur_line_start..self.end_of_snippet;ifself.line_spans.last()!=Some(&span){self.line_spans.push(span);}}None",b.slice(end));
  out.push("            }","        }","        if (self.is_source_literal) {",
    "            let span = {start: self.cur_line_start, end: self.end_of_snippet};",
    "            let last = self.line_spans.at(-1);","            if (!same(last, span)) self.line_spans.push(span);",
    "        }","        return null;","    }","");
  return out;
}

export async function parseFormatFragment(input?:string){
  const path="rustc_parse_format/src/lib",file=resolve(import.meta.dir,"../compiler",path+".rs"),target=resolve(import.meta.dir,"../output",path+".partial.ts");
  const t=rustTokens(input??await Bun.file(file).text());
  const mode=item(t,"enum","ParseMode"),piece=item(t,"enum","Piece"),def=item(t,"struct","Parser");
  const iter=item(t,"impl","Iterator"),impl=item(t,"impl","Parser");
  const lit=parts(piece.body)[0];
  check(lit.join("")==="Lit(&'inputstr)",lit);
  check(parts(piece.body)[1].join("")==="NextArgument(Box<Argument<'input>>)",piece.body);
  const source=[mode.tokens.join(" "),piece.tokens.join(" ")];
  const types=declarations(t,source);
  source.push(def.tokens.join(" "),iter.head.join(" ")+" {");
  const out=['import { usize, Option, bool, str, Vec, Range, InputChar, u16, char, slice, same, rustc_lexer } from "'+modulePath(target,resolve(import.meta.dir,"parse-format"))+'";',"",
    "export enum ParseMode { "+parts(mode.body).map(p=>p.join("")).join(", ")+" }",
    "export type Piece = { data: str | Argument };",
    "export const Piece = {","    Lit: (data: str) => ({ data }),",
    "    NextArgument: (data: Argument) => ({ data }),","};","",...types,"export class Parser {","    private constructor() {}"];
  const ctor=item(impl.body,"fn","new"),b=ctor.body;
  const init=parts(b.slice(b.lastIndexOf("Parser")+2,-1));
  const fields=parts(def.body);
  check(init.length===fields.length,b);
  for(const [i,field] of fields.entries()){
    const colon=field.indexOf(":"),name=field[colon-1];
    check(init[i][0]===name,field);
    const ty=field.slice(colon+1).join("").replace("&'input","").replace("(Range<usize>,usize,char)","InputChar").replace("Vec<InputChar>","Map<usize, InputChar>");
    out.push("    "+name+"!: "+ty+";");
  }
  out.push("",...next(iter.body,source));
  // Select the no-snippet branch and its char_indices fallback.
  const vec=b.indexOf("input_vec"),map=top(b,"{",vec),end=groupEnd(b,map);
  const fallback=b.lastIndexOf("false",vec),quote=top(b,";");
  check(b.slice(0,quote).join("")==="letquote_offset=style.map_or(1,|nr_hashes|nr_hashes+2)" &&
    b.slice(fallback,vec-4).join("").startsWith("false,input.len()-ifappended_newline{1}else{0}") &&
    b.slice(map+1,end-1).join("")==="input.char_indices().map(|(idx,c)|{leti=idx+quote_offset;(i..i+c.len_utf8(),idx,c)}).collect()",b.slice(map,end));
  source.push("}",impl.head.join(" ")+" {",[...ctor.head,"{",...b.slice(0,b.indexOf("=",quote)+1), ...b.slice(fallback-1,vec-3),";",...b.slice(vec-1,b.indexOf("if",vec)),...b.slice(map,end),";",...b.slice(b.lastIndexOf("Parser")),"}"].join(" "));
  out.push("    static new(input: str, style: Option<usize>, snippet: Option<string>, appended_newline: bool, mode: ParseMode): Parser {",
    '        if (snippet !== null) throw SyntaxError("snippet");',"        let quote_offset = style === null ? 1 : style + 2;",
    "        let is_source_literal = false, end_of_snippet = Buffer.byteLength(input) - (appended_newline ? 1 : 0);",
    "        let input_vec = new Map<usize, InputChar>(), idx = 0;","        for (let ch of input) {",
    "            let i = idx + quote_offset;","            let len = Buffer.byteLength(ch);",
    "            input_vec.set(input_vec.size, new InputChar({start: i, end: i + len}, idx, ch));","            idx += len;","        }",
    "        return Object.assign(new Parser(), {");
  for(const f of init)out.push("            "+f.join("").replace("vec![]","[]").replace("None","null").replace(":",": ")+",");
  out.push("        });","    }","");
  for(const name of ["peek","peek_ahead"]){
    const fn=item(impl.body,"fn",name);
    source.push(fn.tokens.join(" "));
    check(/^self\.input_vec\.get\(self\.input_vec_index(\+\d+)?\)\.cloned\(\)$/.test(fn.body.join("")),fn.body);
    out.push("    "+name+"(): Option<InputChar> {","        let self = this;","        return self.input_vec.get("+fn.body.slice(6,-5).join(" ").replace("self . ","self.")+") ?? null;","    }","");
  }
  const str=item(impl.body,"fn","string");
  source.push(str.tokens.join(" "));
  const [braces,line,other]=matchArms(str.body.slice(str.body.indexOf("match")+3,str.body.lastIndexOf("}")-1));
  check(braces.value.join("")==="{return&self.input[start..i];}" && line.pattern.join("")==="'\\n'ifself.is_source_literal" &&
    other.value.join("").includes("c.is_whitespace()"),str.body);
  out.push("    string(start: usize): str {","        let self = this;","        for (let p; (p = self.peek());) {","            let {r, idx: i, ch: c} = p;",
    "            if ("+parts(braces.pattern,"|").map(p=>"c === "+p.join("")).join(" || ")+") return slice(self.input, start, i);",
    "            if (c === "+line.pattern[0]+" && self.is_source_literal) {","                self.input_vec_index += 1;",
    "                self.line_spans.push({start: self.cur_line_start, end: r.start});","                self.cur_line_start = r.end;",
    "            } else {","                self.input_vec_index += 1;",
    "                if (self.is_source_literal && r.start === self.cur_line_start && /\\p{White_Space}/u.test(c)) self.cur_line_start = r.end;",
    "            }","        }","        return slice(self.input, start);","    }","");
  for(const name of ["input_vec_index2pos","input_vec_index2range"]){
    const fn=item(impl.body,"fn",name);
    source.push(fn.tokens.join(" "));
    const pos=name.endsWith("pos");
    check(fn.body.join("")===(pos?"ifletSome((_,pos,_))=self.input_vec.get(index){*pos}else{self.input.len()}":
      "ifletSome((r,_,_))=self.input_vec.get(index){r.clone()}else{self.end_of_snippet..self.end_of_snippet}"),fn.body);
    out.push("    "+name+"(index: usize): "+(pos?"usize":"Range<usize>")+" {","        let self = this;",
      pos?"        return self.input_vec.get(index)?.idx ?? Buffer.byteLength(self.input);":
          "        return self.input_vec.get(index)?.r ?? {start: self.end_of_snippet, end: self.end_of_snippet};","    }","");
  }
  out.push(...positionMethods(impl.body,source));
  source.push("}");
  out.push("}","");
  const ts=out.join("\n");
  const report=checkSimilarity(path+".rs 片段",source.join("\n"),ts);
  return {target,report,ts};
}
if(import.meta.main){
  const {target,report,ts}=await parseFormatFragment();
  console.log(report);
  await Bun.write(target,ts);
}

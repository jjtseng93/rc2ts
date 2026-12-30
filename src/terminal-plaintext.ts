import type {ParserItems} from "./terminal-parser-items";

export function plaintext(p:ParserItems){
  p.fn("expand","<'@a>(@txt:&'@a str,@out:&mut Vec<@tree<'@a>>,mut @f:fn(&'@a str)->@tree<'@a>,)",
    "(@txt: str, @out: Vec<@tree>, @f: @treeFn)",
    String.raw`if @txt.is_empty(){return;}else if @txt=="\n"{
      if let Some(@tt)=@out.last(){let @tmp=@tree::PlainText(" ");
        if @should_break(@tt,&@tmp)==@rule::Optional{@out.push(@tmp);}}return;}
    let mut @q1=Vec::new();let mut @q2=Vec::new();let @len=@out.len();
    for @paragraph in @txt.split("\n\n"){
      if @paragraph.is_empty(){@out.push(@tree::ParagraphBreak);continue;}
      let @paragraph=@trim_extra(@paragraph);@q1.clear();@q1.push(@paragraph);
      for (@from,@to) in @replacements{
        @q2.clear();
        for @item in &@q1{
          for @s in @item.split(@from){@q2.extend(&[@s,@to]);}
          if @q2.len()>1{let _=@q2.pop();}
        }
        mem::swap(&mut @q1,&mut @q2);
      }
      @q1.retain(|@s|!@s.is_empty());
      for @idx in 0..@q1.len(){
        @q1[@idx]=@trim_extra(@q1[@idx]);
        if @idx<@q1.len()-1&&@q1[@idx].ends_with(char::is_whitespace)&&@q1[@idx+1].starts_with(char::is_whitespace){
          @q1[@idx]=@q1[@idx].trim_end();
        }
      }
      @out.extend(@q1.iter().copied().filter(|@txt|!@txt.is_empty()).map(&mut @f));@out.push(@tree::ParagraphBreak);
    }
    if @out.len()-@len>1{let _=@out.pop();}`,
    String.raw`if (!@txt.length) return;
else if (@txt === "\n") {
    const @tt = @out.last().value;
    if (@tt) {
        const @tmp = @tree.PlainText(" ");
        if (@should_break(@tt, @tmp) === @rule.Optional) @out.push(@tmp);
    }
    return;
}
const @q1 = TextVec.new();
const @q2 = TextVec.new();
const @len = @out.len();
for (let @paragraph of @txt.split("\n\n")) {
    if (!@paragraph.length) {
        @out.push(@tree.ParagraphBreak());
        continue;
    }
    @paragraph = @trim_extra(@paragraph);
    @q1.clear();
    @q1.push(@paragraph);
    for (const [@from, @to] of @replacements) {
        @q2.clear();
        for (const @item of @q1.iter()) {
            for (const @s of str.split(@item, @from)) @q2.extend([@s, @to]);
            if (@q2.len() > 1) @q2.pop();
        }
        mem.swap(@q1, @q2);
    }
    @q1.retain(@s => @s.length > 0);
    for (let @idx = 0; @idx < @q1.len(); @idx++) {
        @q1.set(@idx, @trim_extra(@q1.get(@idx)));
        if (@idx < @q1.len() - 1 && str.ends_with_whitespace(@q1.get(@idx)) && str.starts_with_whitespace(@q1.get(@idx + 1))) {
            @q1.set(@idx, str.trim_end(@q1.get(@idx)));
        }
    }
    for (const @txt of @q1.iter()) if (@txt.length) @out.push(@f.call(@txt));
    @out.push(@tree.ParagraphBreak());
}
if (@out.len() - @len > 1) @out.pop();`);
  p.fn("reflink","<'@a>(@defs:&[@tree<'@a>],disp:&'@a str,@id:Option<&str>)->@tree<'@a>",
    "(@defs: readonly @tree[], disp: str, @id: Option<str>): @tree",
    `let @match=@id.unwrap_or(disp);
    for @def in @defs{if let @tree::LinkDef{id,link}=@def{
      if *id==@match{return @tree::Link{disp,link};}}}
    @tree::Link{disp,link:""}`,
    `const @match = @id ?? disp;
for (const @def of @defs) {
    if (@def.kind === "LinkDef") {
        const { id, link } = @def;
        if (id === @match) return @tree.Link({ disp, link });
    }
}
return @tree.Link({ disp, link: "" });`);
  p.fn("trim_extra","(mut @txt:&str)->&str","(@txt: str): str",
    `let @start=@txt.bytes().position(|@ch|!@ch.is_ascii_whitespace()).unwrap_or(@txt.len()).saturating_sub(1);
      @txt=&@txt[@start..];
      let @end=@txt.bytes().rev().position(|@ch|!@ch.is_ascii_whitespace()).unwrap_or(@txt.len()).saturating_sub(1);
      &@txt[..@txt.len()-@end]`,
    `const @start = str.bytes(@txt).position(@ch => !is_ascii_whitespace(@ch)).unwrap_or(@txt.length).saturating_sub(1);
@txt = @txt.slice(@start);
const @end = str.bytes(@txt).rev().position(@ch => !is_ascii_whitespace(@ch)).unwrap_or(@txt.length).saturating_sub(1);
return @txt.slice(0, @txt.length - @end);`);
}

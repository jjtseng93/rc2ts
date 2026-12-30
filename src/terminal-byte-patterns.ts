import {print} from "./choice-head";
import {ensure} from "./sequence-expr";
import type {ParserItems} from "./terminal-parser-items";

const buf="(@buf:&[u8])",arg="(@buf: Bytes)";
function code(p:ParserItems){
  p.fn("simple","<'@a,@f>(@buf:&'@a [u8],@start:&[u8],@end:&[u8],@flags:@opt,@create:@f,)->@result<'@a> where @f:FnOnce(&'@a str)->@tree<'@a>,",
    "(@buf: Bytes, @start: Bytes, @end: Bytes, @flags: @opt, @create: @treeFn): @result",
    `let @ignore=matches!(@flags,@opt::TrimNoEsc);let @strip=matches!(@flags,@opt::TrimNoEsc);
      let (@txt,@rest)=@end_pat(&@buf[@start.len()..],@end,@ignore)?;
      let mut @txt=str::from_utf8(@txt).unwrap();if @strip{@txt=@txt.trim();}
      Some((@create(@txt),@rest))`,
    `const @ignore = matches(@flags, @opt.TrimNoEsc);
const @strip = matches(@flags, @opt.TrimNoEsc);
const $pair = @end_pat(@buf.slice(@start.len()), @end, @ignore);
if (!$pair) return None;
const [$txt, @rest] = $pair;
let @txt = str.from_utf8($txt).unwrap();
if (@strip) @txt = str.trim(@txt);
return new @parsed(@create.call(@txt), @rest);`,true);
  const sep="let @seps=@buf.iter().take_while(|@ch|**@ch==b'`').count();";
  p.fn("inline",buf+"->@result<'_>",arg+": @result",
    sep+`let (@txt,@rest)=@end_pat(&@buf[@seps..],&@buf[..@seps],true)?;
    Some((@tree::CodeInline(str::from_utf8(@txt).unwrap()),@rest))`,
    `const @seps = @buf.iter().take_while(@ch => @ch === 96).count();
const $pair = @end_pat(@buf.slice(@seps), @buf.slice(0, @seps), true);
if (!$pair) return None;
const [@txt, @rest] = $pair;
return new @parsed(@tree.CodeInline(str.from_utf8(@txt).unwrap()), @rest);`,true);
  p.fn("block",buf+"->@parsed<'_>",arg+": @parsed",
    sep+String.raw`let @end=&@buf[..@seps];let mut @working=&@buf[@seps..];
      let @next=@working.iter().take_while(|@ch|!@ch.is_ascii_whitespace()).count();
      let lang=if @next>0{let @tmp=str::from_utf8(&@working[..@next]).unwrap();
        @working=&@working[@next..];Some(@tmp)}else{None};
      let mut @end_pat_buf=vec![b'\n'];@end_pat_buf.extend(@end);
      let mut @found=None;
      for @idx in (0..@working.len()).filter(|@idx|@working[*@idx..].starts_with(&@end_pat_buf)){
        let (@eol,@rest)=@newline(&@working[(@idx+@end_pat_buf.len())..]);
        if @eol.iter().all(u8::is_ascii_whitespace){@found=Some((&@working[..@idx],@rest));break;}
      }
      let (txt,@rest)=@found.unwrap_or((@working,&[]));
      let txt=str::from_utf8(txt).unwrap().trim_matches('\n');
      (@tree::CodeBlock{txt,lang},@rest)`,
    String.raw`const @seps = @buf.iter().take_while(@ch => @ch === 96).count();
const @end = @buf.slice(0, @seps);
let @working = @buf.slice(@seps);
const @next = @working.iter().take_while(@ch => !is_ascii_whitespace(@ch)).count();
let lang: Option<str> = None;
if (@next > 0) {
    const @tmp = str.from_utf8(@working.slice(0, @next)).unwrap();
    @working = @working.slice(@next);
    lang = Some(@tmp);
}
const @end_pat_buf = b("\n").extend(@end);
let @found: Option<[Bytes, Bytes]> = None;
for (const @idx of range(0, @working.len()).filter(@idx => @working.slice(@idx).starts_with(@end_pat_buf))) {
    const [@eol, @rest] = @newline(@working.slice(@idx + @end_pat_buf.len()));
    if (@eol.iter().all(is_ascii_whitespace)) {
        @found = [@working.slice(0, @idx), @rest];
        break;
    }
}
const [$txt, @rest] = @found ?? [@working, b("")];
const txt = str.trim_matches(str.from_utf8($txt).unwrap(), "\n");
return new @parsed(@tree.CodeBlock({ txt, lang }), @rest);`,true);
}

function lists(p:ParserItems){
  p.fn("heading",buf+"->@result<'_>",arg+": @result",
    `let @level=@buf.iter().take_while(|@ch|**@ch==b'#').count();let @buf=&@buf[@level..];
      if @level>6||(@buf.len()>1&&!@buf[0].is_ascii_whitespace()){return None;}
      let (@txt,@rest)=@newline(&@buf[1..]);let @ctx=@context{..};let @st=@recursive(@txt,@ctx);
      Some((@tree::Heading(@level.try_into().unwrap(),@st),@rest))`,
    `const @level = @buf.iter().take_while(@ch => @ch === 35).count();
@buf = @buf.slice(@level);
if (@level > 6 || (@buf.len() > 1 && !is_ascii_whitespace(@buf.at(0)))) return None;
const [@txt, @rest] = @newline(@buf.slice(1));
const @ctx = new @context();
const @st = @recursive(@txt, @ctx);
return new @parsed(@tree.Heading(@level, @st), @rest);`,true);
  for(const ordered of [false,true]){
    const kind=ordered?"OrderedListItem":"UnorderedListItem",offset=ordered?"@pos":"2",number=ordered?"@num, ":"";
    p.fn(ordered?"ordered":"unordered",buf+"->@parsed<'_>",arg+": @parsed",
      (ordered?"let (@num,@pos)=@ordered_start(@buf).unwrap();":"")+
      "let (@txt,@rest)=@indented(&@buf["+offset+"..]);let @ctx=@context{..};"+
      "let @st=@recursive(@txt.trim_ascii_start(),@ctx);(@tree::"+kind+"("+number+"@st),@rest)",
      (ordered?"const [@num, @pos] = unwrapOption(@ordered_start(@buf));\n":"")+
      `const [@txt, @rest] = @indented(@buf.slice(${offset}));
const @ctx = new @context();
const @st = @recursive(@txt.trim_ascii_start(), @ctx);
return new @parsed(@tree.${kind}(${number}@st), @rest);`,true);
  }
  p.fn("indented",buf+"->(&[u8],&[u8])",arg+": [Bytes, Bytes]",
    String.raw`let mut @lines=@buf.split(|&@byte|@byte==b'\n');
      let mut @end=@lines.next().map_or(0,|@line|@line.len());
      for @line in @lines{if let Some(@first)=@line.first(){
        if @unordered_start(@line)||!@first.is_ascii_whitespace(){break;}}
        @end+=@line.len()+1;}(&@buf[..@end],&@buf[@end..])`,
    `const @lines = @buf.split(10);
let @end = @lines.next()?.len() ?? 0;
for (let @line = @lines.next(); @line; @line = @lines.next()) {
    const @first = @line.get(0);
    if (@first !== None && (@unordered_start(@line) || !is_ascii_whitespace(@first))) break;
    @end += @line.len() + 1;
}
return [@buf.slice(0, @end), @buf.slice(@end)];`,true);
  // The @ in a slice pattern is a Rust binding operator.
  p.fn("unordered_start","(mut @buf:&[u8])->bool",arg+": boolean",
    "while let [b' ',@rest @@at ..]=@buf{@buf=@rest;}matches!(@buf,[b'*'|b'-',b' ',..])",
    a=>{
      ensure(a.at.join()==="@");
      return print(a,`while (@buf.get(0) === 32) @buf = @buf.slice(1);
return (@buf.get(0) === 42 || @buf.get(0) === 45) && @buf.get(1) === 32;`);
    });
  p.fn("ordered_start",buf+"->Option<(u16,usize)>",arg+": Option<[u16, usize]>",
    `let @pos=@buf.iter().take(10).position(|@ch|*@ch==b'.')?;
      let @n=str::from_utf8(&@buf[..@pos]).ok()?;
      if !@buf.get(@pos+1)?.is_ascii_whitespace(){return None;}
      @n.parse::<u16>().ok().map(|@v|(@v,@pos+2))`,
    `const @pos = @buf.iter().take(10).position(@ch => @ch === 46).value;
if (@pos === None) return None;
const @n = str.from_utf8(@buf.slice(0, @pos)).ok();
const $next = @pos + 1 < @buf.len() ? @buf.at(@pos + 1) : None;
if (@n === None || $next === None || !is_ascii_whitespace($next)) return None;
const @v = str.parse_u16(@n);
return @v === None ? None : [@v, @pos + 2];`);
}

export function bytePatterns(p:ParserItems){
  code(p);lists(p);
  p.fn("link","(@buf:&[u8],@can:bool)->@result<'_>","(@buf: Bytes, @can: boolean): @result",
    `let (@bracketed,@rest)=@end_pat(&@buf[1..],@close,true)?;
      if @rest.is_empty(){return None;}let disp=str::from_utf8(@bracketed).unwrap();
      match(@can,@rest[0]){
        (true,b':')=>{let (link,@tmp)=@newline(&@rest[1..]);let link=str::from_utf8(link).unwrap().trim();
          Some((@tree::LinkDef{id:disp,link},@tmp))}
        (_,b'(')=>@simple(@rest,b"(",b")",@opt::TrimNoEsc,|link|@tree::Link{disp,link,}),
        (_,b'[')=>@simple(@rest,b"[",b"]",@opt::TrimNoEsc,|id|{@tree::RefLink{disp,id:Some(id)}}),
        _=>Some((@tree::RefLink{disp,id:None},@rest)),
      }`,a=>{
        ensure(p.bytes.has(a.close[0]));
        return print(a,`const $pair = @end_pat(@buf.slice(1), @close, true);
if (!$pair) return None;
const [@bracketed, @rest] = $pair;
if (@rest.is_empty()) return None;
const disp = str.from_utf8(@bracketed).unwrap();
if (@can && @rest.at(0) === 58) {
    const [$link, @tmp] = @newline(@rest.slice(1));
    const link = str.trim(str.from_utf8($link).unwrap());
    return new @parsed(@tree.LinkDef({ id: disp, link }), @tmp);
}
if (@rest.at(0) === 40) return @simple(@rest, b("("), b(")"), @opt.TrimNoEsc,
    @treeFn.Link(disp));
if (@rest.at(0) === 91) return @simple(@rest, b("["), b("]"), @opt.TrimNoEsc,
    @treeFn.RefLink(disp));
return new @parsed(@tree.RefLink({ disp, id: None }), @rest);`);
      },true);
  p.fn("end_pat","<'@a>(@buf:&'@a [u8],@end:&[u8],@ignore:bool,)->Option<(&'@a [u8],&'@a [u8])>",
    "(@buf: Bytes, @end: Bytes, @ignore: boolean): Option<[Bytes, Bytes]>",
    String.raw`for @idx in (0..@buf.len()).filter(|@idx|@buf[*@idx..].starts_with(@end)){
      if !@ignore&&@idx>0&&@buf[@idx-1]==b'\\'{continue;}
      return Some((&@buf[..@idx],&@buf[@idx+@end.len()..]));}None`,
    `for (const @idx of range(0, @buf.len()).filter(@idx => @buf.slice(@idx).starts_with(@end))) {
    if (!@ignore && @idx > 0 && @buf.at(@idx - 1) === 92) continue;
    return [@buf.slice(0, @idx), @buf.slice(@idx + @end.len())];
}
return None;`);
  p.fn("newline",buf+"->(&[u8],&[u8])",arg+": [Bytes, Bytes]",
    String.raw`@buf.iter().position(|@ch|*@ch==b'\n').map_or((@buf,&[]),|@pos|@buf.split_at(@pos))`,
    `return @buf.iter().position(@ch => @ch === 10).map_or<[Bytes, Bytes]>([@buf, b("")], @pos => @buf.split_at(@pos));`);
}

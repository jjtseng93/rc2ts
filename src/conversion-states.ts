// Translate sequential enum tests as independent ifs. A transition to a
// later state must run during this pass. A switch with breaks would skip it.
import {sections,distinct} from "./expansion-bridge";
import {parts,type Row} from "./item-syntax";
import {MethodSyntax} from "./method-syntax";
import {typeName} from "./record-fields";
import {requireShape,shape,type Capture} from "./record-repetitions";
import {need} from "./traversal-model";
import {substitute} from "./visitor-walker";

type Item=ReturnType<typeof sections>["items"][number];
type Env={a:Capture,states:Row,slots:Set<string>};

function ascii(s:string){
  if(s==="'\\''")return JSON.stringify("'");
  need(/^'[ -~]'$/.test(s)&&s!=="'\\'","one ASCII character");
  return s;
}
function alternatives(c:MethodSyntax){
  const values:Row=[];
  do{values.push(ascii(c.take()));}while(c.accept("|"));
  need(new Set(values).size===values.length,"duplicate character pattern");
  return values;
}

export function flagPattern(item:Item,a:Capture){
  const c=new MethodSyntax(item.body);
  c.need("fn",a.isFlag,"(");
  const ch=typeName(c.take());
  c.need(":","&","char",")","->","bool","{","matches","!","(",ch,",");
  const flags=alternatives(c);
  c.need(")","}");c.done();
  return [...item.docs,...item.comments,"function "+a.isFlag+"("+ch+": char): bool {",
    "    return ["+flags.join(",")+"].includes("+ch+".value);","}"].join("\n");
}

function start(c:MethodSyntax,a:Capture){
  c.need("let");a.loc=typeName(c.take());c.need("=");
  const marker="'"+a.marker+"'";
  requireShape(c.group("{"),`let @byte=@input.find(${marker})?;
    if let ${marker}=@input[@byte+1..].chars().next()?{
      return Some((@Substitution::@Escape((@byte,@byte+2)),&@input[@byte+2..]));
    }
    @cur::@new_at(@input,@byte)`,a);
  c.need(";","let");a.start=typeName(c.take());
  c.need("=",a.loc,";","let","mut",a.loc,"=",a.loc,".",a.advance,"(",")","?",";","let");
  requireShape(c.group("("),"mut @ch,mut @ahead",a);
  c.need("=",a.loc,".",a.next,"(",")","?",";");
  distinct([a.loc,a.byte,a.input,a.ch,a.cur]);
  return substitute(`    let @loc: @cur;
    {
        let @byte = @input.find(${marker});
        if (@byte === None) return None;
        let @ch = @input.slice(@byte + 1).chars().next();
        if (!@ch) return None;
        if (@ch.value === ${marker}) {
            return Some(pair(@Substitution.@Escape([@byte, @byte + 2]), @input.slice(@byte + 2)));
        }
        @loc = @cur.@new_at(@input, @byte);
    }
    let @start = @loc;
    let current = @loc.@advance();
    if (!current) return None;
    @loc = current;
    let cp = @loc.@next();
    if (!cp) return None;
    let {cp:@ch, self:@ahead} = cp;`,a);
}

function moveMacro(c:MethodSyntax,a:Capture){
  c.need("macro_rules","!");a.move=typeName(c.take());
  const b={...a};
  requireShape(c.group("{"),`($@to:expr)=>{{
    @loc=$@to;
    let (@key,@value)=@loc.@next()?;
    @ch=@key;
    @ahead=@value;
  }};`,b);
  distinct([b.to,b.key,b.value,b.loc,b.ch,b.ahead,"Stop"]);
  // A '?' in an expanded macro exits the outer function. Propagate
  // precisely that exit with a private sentinel and rethrow other errors.
  return substitute(`    function @move(@to: @cur) {
        @loc = @to;
        let {cp:@key, self:@value} = @loc.@next() ?? {};
        if (!@key || !@value) throw Stop;
        @ch = @key;
        @ahead = @value;
    }`,b);
}

function movedFallback(c:MethodSyntax,a:Capture){
  c.need("let");a.fallback=typeName(c.take());
  c.need("=","move","||");
  requireShape(c.group("{"),`Some((
    @Substitution::@Case(@Format{
      span:@start.@between(@ahead).unwrap(),parameter:None,flags:"",width:None,precision:None,length:None,
      type_:@loc.@between(@ahead).unwrap(),position:InnerSpan::new(@start.@at,@ahead.@at),
    }),@ahead.@after(),
  ))`,a);
  c.need(";");
  // Capture both Copy cursors now. Later move_to! calls rebind them.
  return substitute(`    let @fallback = ((@loc: @cur, @ahead: @cur) => () =>
        Some(pair(
            @Substitution.@Case(@Format({
                span: @start.@between(@ahead)!.to_string(),
                parameter: None,
                flags: "",
                width: None,
                precision: None,
                length: None,
                type_: @loc.@between(@ahead)!.to_string(),
                position: InnerSpan.new(@start.@at, @ahead.@at),
            })),
            @ahead.@after(),
        ))
    )(@loc,@ahead);`,a);
}

function declarations(c:MethodSyntax,env:Env){
  const {a,states}=env;
  c.need("let","mut");a.state=typeName(c.take());
  c.need("=");const initial=c.take();c.need(";");
  need(states.includes(initial),"initial state");
  const names=["parameter","flags","width","precision","length","type_"];
  const lines=["    let "+a.state+" = "+initial+";"];
  for(const name of names){
    c.need("let","mut",name,":");
    if(name==="flags"||name==="type_"){
      c.need("&","str","=",'""',";");
      lines.push("    let "+name+': string = "";');
    }else{
      c.need("Option","<");
      const type=name==="parameter"?"u16":name==="length"?"string":a.Num;
      if(type==="string")c.need("&","str");else c.need(type);
      c.need(">","=","None",";");
      lines.push("    let "+name+": Option<"+type+"> = None;");
    }
  }
  c.need("let");a.end=typeName(c.take());
  c.need(":",a.cur,"<","'","_",">",";");
  distinct([...states,...names,a.loc,a.ahead,a.ch,a.start,a.end,a.move,a.state,a.input,a.fallback,
    a.Substitution,a.Format,a.Num,a.cur,"current","cp","Some","None","Stop","and_then","parse","char"]);
  env.slots.add(a.loc);
  env.slots.add(a.ahead);
  lines.push("    let "+a.end+": "+a.cur+";");
  return lines.join("\n")+"\n";
}

function finish(c:MethodSyntax,a:Capture){
  requireShape(c.rest(),`let _=@ch; @end=@loc;
    let position=InnerSpan::new(@start.@at,@end.@at);
    let @value=@Format{
      span:@start.@between(@end).unwrap(),parameter,flags,width,precision,length,type_,position,
    };
    Some((@Substitution::@Case(@value),@end.@after()))`,a);
  return substitute(`    @end = @loc;
    let position = InnerSpan.new(@start.@at, @end.@at);
    let @value = @Format({
        span: @start.@between(@end)!.to_string(),
        parameter,
        flags,
        width,
        precision,
        length,
        type_,
        position,
    });
    return Some(pair(@Substitution.@Case(@value), @end.@after()));`,a);
}

function child(env:Env,keys:Row=[]){
  return {...env,slots:new Set([...env.slots,...keys])};
}
const pad=(level:number)=>"    ".repeat(level);

function assignment(key:string,row:Row,env:Env,arm:number){
  const {a,slots,states}=env;
  const match=(pattern:string)=>{
    const b={...a};
    return shape(row,pattern,b);
  };
  if(key===a.state&&row.length===1&&states.includes(row[0]))return row[0];
  if(key===a.loc&&row.length===1&&row[0]===a.ahead)return a.ahead;
  if(["parameter","width","precision","length"].includes(key)&&match("None"))return "None";
  if(key==="flags"&&match('""'))return '""';
  const direct=match("@from.@between(@to).unwrap()");
  if((key==="type_"||key==="flags")&&direct&&slots.has(direct.from)&&slots.has(direct.to))
    return substitute("@from.@between(@to)!.to_string()",direct);
  if(key==="parameter"){
    const capture=match("@loc.@between(@to).unwrap().parse().ok()");
    if(capture&&slots.has(capture.to))return substitute("parse(@loc.@between(@to)!.to_string()).value",capture);
  }
  if(key==="length"){
    const capture=match("Some(@loc.@between(@to).unwrap())");
    if(capture&&slots.has(capture.to))return substitute("Some(@loc.@between(@to)!.to_string())",capture);
  }
  if(key==="width"||key==="precision"){
    if(match("Some(@Num::@Next)"))return substitute("Some(@Num.@Next)",a);
    const number=match("@loc.@between(@to).and_then(|@n|@Num::@from_str(@n,None))");
    if(number&&slots.has(number.to))return substitute("and_then."+(arm===0?"start":key)+
      "(@loc.@between(@to), @n => @Num.@from_str(@n, None))",number);
    const lit=row[4];
    const arg=(lit==='""'||lit==='"*"')&&match(`@Num::@from_str(${lit},@from.@between(@to))`);
    if(arg&&slots.has(arg.from)&&slots.has(arg.to))return substitute(`@Num.@from_str(${lit}, @from.@between(@to))`,arg);
  }
  throw SyntaxError("unsupported scanner assignment to "+key);
}

function advance(c:MethodSyntax,env:Env){
  const {a,slots}=env;
  const end=typeName(c.take());
  c.need("=");
  const call=typeName(c.take());
  need(!a.skip||call===a.skip,"cursor advance function");
  a.skip=call;
  c.need("(");const at=c.take();
  need(slots.has(at),"cursor argument");
  c.need(",");
  let predicate="char.is_ascii_digit";
  if(!c.accept("char","::","is_ascii_digit")){
    predicate=typeName(c.take());
    need(!a.isFlag||a.isFlag===predicate,"flag predicate");
    a.isFlag=predicate;
  }
  c.need(")",";");
  need(!slots.has(end),"cursor shadowing");
  slots.add(end);
  return "let "+end+" = "+call+"("+at+", "+predicate+");";
}

function peekMatch(c:MethodSyntax,env:Env,level:number,arm:number){
  const {a,slots}=env,id=c.take();
  need(slots.has(id),"lookahead receiver");
  c.need(".",a.next,"(",")");
  const m=new MethodSyntax(c.group("{")),indent=pad(level);
  m.need("Some","(","(");
  const key=ascii(m.take());m.need(",");
  const target=typeName(m.take());
  need(!slots.has(target)&&target!=="cp","cursor binding");
  m.need(")",")","=>");
  const lines=[indent+"let cp = "+id+"."+a.next+"();",
    indent+"if (cp && cp.cp.value === "+key+") {",indent+"    let "+target+" = cp.self;",
    ...block(m.group("{"),child(env,[target]),level+1,arm)];
  if(m.accept("Some","(","_",")","=>")){
    lines.push(indent+"} else if (cp) {",...block(m.group("{"),env,level+1,arm));
    m.need("None","=>","return",a.fallback,"(",")",",");
    lines.push(indent+"} else return "+a.fallback+"();");
  }else{
    m.need("_","=>");
    lines.push(indent+"} else {",...block(m.group("{"),env,level+1,arm),indent+"}");
  }
  m.done();
  return lines;
}

function matchChar(c:MethodSyntax,env:Env,level:number,arm:number){
  const {a}=env,m=new MethodSyntax(c.group("{")),indent=pad(level),lines:Row=[];
  const seen=new Set<string>();
  while(m.peek()!=="_"){
    const start=ascii(m.take());
    let condition=a.ch+".value === "+start;
    if(m.accept("..","=")){
      const stop=ascii(m.take());
      need(start<=stop,"empty character range");
      condition=start==="'0'"&&stop==="'9'"?a.ch+".is_ascii_digit()":
        start+" <= "+a.ch+".value && "+a.ch+".value <= "+stop;
    }
    m.need("=>");
    need(!seen.has(condition),"duplicate match");
    seen.add(condition);
    lines.push(indent+(lines.length?"} else ":"")+"if ("+condition+") {",
      ...block(m.group("{"),env,level+1,arm));
  }
  need(lines.length,"default-only scanner match");
  m.need("_","=>");
  if(m.accept("return",a.fallback,"(",")",","))lines.push(indent+"} else return "+a.fallback+"();");
  else lines.push(indent+"} else {",...block(m.group("{"),env,level+1,arm),indent+"}");
  m.done();
  return lines;
}

function block(row:Row,env:Env,level:number,arm:number):Row{
  const c=new MethodSyntax(row),indent=pad(level),lines:Row=[],local=child(env);
  const {a,slots}=local;
  while(c.peek()){
    if(c.accept("let"))lines.push(indent+advance(c,local));
    else if(c.accept("match")){
      if(c.accept(a.ch))lines.push(...matchChar(c,local,level,arm));
      else lines.push(...peekMatch(c,local,level,arm));
    }else if(c.accept(a.move,"!","(")){
      const cursor=c.take();
      need(slots.has(cursor),"unbound move operand");
      c.need(")",";");lines.push(indent+a.move+"("+cursor+");");
    }else if(c.accept("if")){
      const value=c.take();
      need(value==="width"||value==="precision","count fallback");
      c.need(".","is_none","(",")","{","return",a.fallback,"(",")",";","}");
      lines.push(indent+"if ("+value+" === None) return "+a.fallback+"();");
    }else{
      const key=c.take();c.need("=");
      const rhs:Row=[];
      while(!c.accept(";"))rhs.push(c.take());
      lines.push(indent+key+" = "+assignment(key,rhs,local,arm)+";");
    }
  }
  return lines;
}

// A two-character modifier may match repeated scalars or a measured
// suffix. Keep the lookahead optional and consume it only in a winning arm.
function lengthPair(c:MethodSyntax,env:Env,level:number,arm:number){
  const {a}=env,indent=pad(level);
  c.need("let");const ahead=typeName(c.take());
  c.need("=",a.ahead,".",a.next,"(",")",";","match","(",a.ch,",",ahead,")");
  const m=new MethodSyntax(c.group("{")),twice:Row=[];
  let following="";
  do{
    m.need("(");const ch=ascii(m.take());
    m.need(",","Some","(","(",ch,",");
    const cursor=typeName(m.take());
    need((!following||following===cursor)&&!twice.includes(ch),"incompatible or-pattern");
    following=cursor;twice.push(ch);
    m.need(")",")",")");
  }while(m.accept("|"));
  m.need("=>");
  const lines=[indent+"let "+ahead+" = "+a.ahead+"."+a.next+"();",
    indent+"if (("+twice.map(ch=>a.ch+".value === "+ch).join(" || ")+") && "+
      ahead+" && "+ahead+".cp.value === "+a.ch+".value) {",
    indent+"    let "+following+" = "+ahead+".self;",
    ...block(m.group("{"),child(env,[following]),level+1,arm)];
  m.need("(");
  const singles=alternatives(m);
  m.need(",","_",")","=>");
  lines.push(indent+"} else if (["+singles.join(",")+"].includes("+a.ch+".value)) {",
    ...block(m.group("{"),env,level+1,arm));
  m.need("(");const key=ascii(m.take());
  m.need(",","_",")","=>");
  const width=new MethodSyntax(m.group("{"));
  width.need("let");const to=typeName(width.take());
  distinct([ahead,to,"size",a.ahead,a.loc,a.ch]);
  width.need("=",a.ahead,".",a.advance,"(",")",".","and_then","(","|",to,"|",to,".",a.advance,"(",")",")",
    ".","map","(","|",to,"|","(",a.ahead,".",a.between,"(",to,")",".","unwrap","(",")",",",to,")",")",";",
    "let",to,"=","match",to,"{","Some","(","(");
  const sizes:Row=[];
  do{
    const n=width.take();
    need(/^"[0-9]{2}"$/.test(n),"two-digit size");
    sizes.push(n);
  }while(width.accept("|"));
  width.need(",",to,")",")","=>",to,",","_","=>",a.ahead,",","}",";");
  lines.push(indent+"} else if ("+a.ch+".value === "+key+") {",
    indent+"    let "+to+" = "+a.ahead+"."+a.advance+"()?."+a.advance+"();",
    indent+"    let size = "+to+" && "+a.ahead+"."+a.between+"("+to+")!.to_string();",
    indent+"    "+to+" = "+to+" && ("+sizes.map(n=>"size === "+n).join(" || ")+") ? "+to+" : "+a.ahead+";",
    ...block(width.rest(),child(env,[to]),level+1,arm));
  m.need("_","=>");
  lines.push(indent+"} else {",...block(m.group("{"),env,level+1,arm),indent+"}");
  m.done();c.done();
  return lines;
}

function transitions(c:MethodSyntax,env:Env){
  const lines=["    try {"],seen=new Set<string>();
  const {a,states}=env;
  while(c.accept("if","let")){
    const state=c.take();
    need(states.includes(state)&&!seen.has(state),"unresolved or repeated state");
    seen.add(state);
    c.need("=",a.state);
    const body=c.group("{");
    const arm=states.indexOf(state);
    const steps=body[0]==="let"&&body[3]===a.ahead&&body[4]==="."&&body[5]===a.next?
      lengthPair(new MethodSyntax(body),env,2,arm):block(body,env,2,arm);
    need(steps.length,"missing transition");
    lines.push("    if ("+state+" === "+a.state+") {",...steps,"    }");
  }
  need(seen.size===states.length&&a.skip&&a.isFlag,"incomplete scanner");
  lines.push("    } catch (e) { if(e===Stop)return None; throw e; }");
  return lines.join("\n");
}

export function scanStates(decl:Item,parse:Item,a:Capture){
  const d=new MethodSyntax(decl.body);
  d.need("enum");a.State=typeName(d.take());
  const states=parts(d.group("{")).map(row=>{
    need(row.length===1,"unit state");
    return typeName(row[0]);
  });
  d.done();distinct([...states,a.State]);
  const c=new MethodSyntax(parse.body);
  c.need("fn",a.parse,"(");a.input=typeName(c.take());
  c.need(":","&","str",")","->","Option","<","(",a.Substitution,"<","'","_",">",",","&","str",")",">");
  const body=new MethodSyntax(c.group("{"));c.done();
  body.need("use","self","::",a.State,"::","*",";");
  const env={a,states,slots:new Set<string>()};
  return [
    [...decl.docs,...decl.comments,"enum "+a.State+" {",...states.map(s=>"    "+s+","),"}"].join("\n"),
    [...parse.docs,...parse.comments,
      substitute("export function @parse(@input: str): Option<pair<@Substitution, str>> {",a),
      "    let {"+states.join(", ")+"} = "+a.State+";",
      start(body,a),moveMacro(body,a),movedFallback(body,a),declarations(body,env),
      transitions(body,env),finish(body,a),"}"].join("\n")
  ];
}

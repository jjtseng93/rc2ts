// Read each literal and pattern from the source. Reject ambiguous captures
// or unsupported control flow before emitting any of the conversion code.
import {distinct} from "./expansion-bridge";
import {parts,type Row} from "./item-syntax";
import {MethodSyntax} from "./method-syntax";
import {typeName} from "./record-fields";
import {requireShape,type Capture} from "./record-repetitions";
import {need} from "./traversal-model";
import {decodeRustString} from "./unescape";
import {substitute} from "./visitor-walker";

function text(token:string){
  need(token.startsWith('"')&&token.endsWith('"'),"string literal");
  return JSON.stringify(decodeRustString(token.slice(1,-1)));
}
function diagnostic(row:Row){
  const msg=row.find(t=>t.startsWith('"'));
  need(msg,"missing diagnostic text");
  requireShape(row,`return Err(Some(${msg}.to_string(),));`,{});
  return text(msg);
}
function flags(c:MethodSyntax,a:Capture){
  c.need("let");
  const names=parts(c.group("(")).map(field=>{
    need(field.length===1,"flag name");
    return typeName(field[0]);
  });
  distinct(names);
  c.need("=");
  const b=new MethodSyntax(c.group("{"));
  c.need(";");
  const lines=names.map(name=>{
    b.need("let","mut",name,"=","false",";");
    return "        let "+name+" = false;";
  });
  b.need("for");
  const ch=typeName(b.take());
  b.need("in","self",".","flags",".","chars","(",")");
  const body=new MethodSyntax(b.group("{"));
  body.need("match",ch);
  const arms=new MethodSyntax(body.group("{"));
  body.done();
  b.need("(",...names.flatMap((n,i)=>i?[",",n]:[n]),")");
  b.done();
  distinct([...names,ch,"format","Err","Some","self"]);
  lines.push("        for (let "+ch+" of self.flags) {");
  const seen=new Set<string>();
  while(arms.peek()!=="_"){
    const key=arms.take();
    need(/^'[ -~]'$/.test(key)&&!seen.has(key),"distinct ASCII flag");
    arms.need("=>");const name=arms.take();
    need(names.includes(name),"undeclared flag");
    arms.need("=","true",",");
    lines.push("            "+(seen.size?"else ":"")+"if ("+ch+" === "+key+") "+name+" = true;");
    seen.add(key);
  }
  arms.need("_","=>","{","return","Err","(","Some","(","format","!","(");
  const error=text(arms.take());
  need(error.includes("{"+ch+"}")&&!/[{}]/.test(error.replace("{"+ch+"}",""))&&seen.size,"flag diagnostic");
  arms.need(")",")",")",";","}");arms.done();
  lines.push("            else return Err(Some(format("+error+", "+ch+")));","        }");
  for(const field of ["fill","align","sign"]){
    c.need("let");
    const dest=a[field]=typeName(c.take());c.need("=");
    const flag=c.take();need(names.includes(flag),"flag source");
    c.need(".","then_some","(");
    const value=text(c.take());
    c.need(")",";");
    lines.push("        let "+dest+" = then_some("+flag+", "+value+");");
  }
  c.need("let");
  a.alt=typeName(c.take());c.need("=");
  const alternate=c.take();need(names.includes(alternate),"alternate flag");c.need(";");
  lines.push("        let "+a.alt+" = "+alternate+";");
  return {lines,names};
}

function counts(c:MethodSyntax,a:Capture){
  c.need("let");a.width=typeName(c.take());
  c.need("=","match","self",".","width");
  const arms=new MethodSyntax(c.group("{"));
  arms.need("Some","(",a.Num,"::",a.Next,")","=>");
  const error=diagnostic(arms.group("{"));
  for(const key of [a.Arg,a.Literal]){
    const name=typeName(arms.take());
    arms.need("@","Some","(",a.Num,"::",key,"(","_",")",")","=>",name,",");
  }
  arms.need("None","=>","None",",");arms.done();
  c.need(";","let");
  a.precision=typeName(c.take());c.need("=","self",".","precision",";");
  return [
    substitute(`        let @width = self.width;
        if (@width === Some(@Num.@Next)) {`,a),
    "            return Err(Some("+error+"));",
    "        }","        let "+a.precision+" = self.precision;",
  ];
}

function truth(c:MethodSyntax){
  const value=c.take();
  need(value==="true"||value==="false","boolean conversion result");
  return value;
}

function conversion(c:MethodSyntax,a:Capture){
  c.need("let");
  requireShape(c.group("("),"@type_,@use_zero_fill,@is_int",a);
  c.need("=","match","self",".","type_");
  const arms=new MethodSyntax(c.group("{")),seen=new Set<string>();
  const lines=[substitute("        let [@type_, @use_zero_fill, @is_int] = match.type(self.type_,",a)];
  while(arms.peek()!=="_"){
    const keys:Row=[];
    do{
      const token=text(arms.take());
      need(!seen.has(token),"duplicate conversion");
      keys.push(token);seen.add(token);
    }while(arms.accept("|"));
    arms.need("=>","(");
    let result="None";
    if(arms.accept("Some","(")){
      result="Some("+(arms.accept("self",".","type_")?"self.type_":text(arms.take()))+")";
      arms.need(")");
    }else arms.need("None");
    arms.need(",");const zero=truth(arms);
    arms.need(",");const integer=truth(arms);
    arms.need(")",",");
    lines.push("            [["+keys.join(",")+"], ["+result+", "+zero+", "+integer+"]],");
  }
  arms.need("_","=>","{","return","Err","(","Some","(","format","!","(");
  const msg=text(arms.take());
  need(msg.includes("{}")&&!/[{}]/.test(msg.replace("{}",""))&&seen.size,"unknown conversion message");
  arms.need(",","self",".","type_",")",")",")",";","}");arms.done();c.need(";");
  lines.push("        );","        if ("+a.is_int+" === None) {",
    "            return Err(Some(format("+msg+", self.type_)));","        }");
  return lines;
}

// Integer precision becomes a zero-padded field. Preserve the Rust shadowing
// order by updating the same option slots only after the scrutinee was read.
function adjustments(c:MethodSyntax,a:Capture){
  c.need("let");
  requireShape(c.group("("),"@fill,@width,@precision",a);
  c.need("=","match");
  requireShape(c.group("("),"@is_int,@width,@precision",a);
  const m=new MethodSyntax(c.group("{"));
  m.need("(","true",",","Some","(","_",")",",","Some","(","_",")",")","=>");
  const msg=diagnostic(m.group("{"));
  requireShape(m.rest(),`(true,None,Some(@p))=>(Some("0"),Some(@p),None),
    (true,@w,None)=>(@fill,@w,None),(false,@w,@p)=>(@fill,@w,@p),`,{...a});
  c.need(";","let",a.align,"=","match");
  requireShape(c.group("("),"self.type_,@width.is_some(),@align.is_some()",a);
  requireShape(c.group("{"),`("s",true,false)=>Some(">"),_=>@align,`,a);
  c.need(";","let");
  requireShape(c.group("("),"@fill,@zero_fill",a);
  c.need("=","match");
  requireShape(c.group("("),"@fill,@use_zero_fill",a);
  requireShape(c.group("{"),`(Some("0"),true)=>(None,true),(@fill,_)=>(@fill,false),`,a);
  c.need(";","let",a.alt,"=","match",a.type_);
  const alt=new MethodSyntax(c.group("{")),keys:Row=[];
  alt.need("Some","(");
  do{keys.push(text(alt.take()));}while(alt.accept("|"));
  alt.need(")","=>",a.alt,",","_","=>","false",",");alt.done();
  c.need(";");
  return [
    "        if ("+a.is_int+" && "+a.width+" && "+a.precision+") {",
    "            return Err(Some("+msg+"));",
    "        }",
    substitute(`        if (@is_int && !@width && @precision) {
            @fill = Some("0");
            @width = Some(@precision);
            @precision = None;
        }
        @align = self.type_ === "s" && is_some(@width) && !is_some(@align) ? Some(">") : @align;
        let @zero_fill: bool;
        [@fill, @zero_fill] = @fill === Some("0") && @use_zero_fill ? [None, true] : [@fill, false];`,a),
    "        "+a.alt+" = "+keys.map(k=>a.type_+" === Some("+k+")").join(" || ")+" ? "+a.alt+" : false;"
  ];
}

function output(c:MethodSyntax,a:Capture){
  c.need("let");a.has_options=typeName(c.take());c.need("=");
  const args=[a.fill,a.align,a.sign,a.alt,a.zero_fill,a.width,a.precision,a.type_];
  const conditions:Row=[];
  do{
    const name=c.take();
    need(args.includes(name),"format option");
    if(name===a.alt||name===a.zero_fill)conditions.push(name);
    else{
      c.need(".","is_some","(",")");
      conditions.push(name+" !== None");
    }
  }while(c.accept("||"));
  c.need(";","let");a.cap=typeName(c.take());
  c.need("=","self",".","span",".","len","(",")","+","if",a.has_options,"{","2","}","else","{","0","}",";",
    "let","mut");
  a.s=typeName(c.take());
  c.need("=","String","::","with_capacity","(",a.cap,")",";",a.s,".","push","(","'{'",")",";","if","let");
  c.need("Some");requireShape(c.group("("),"@arg",a);c.need("=","self",".","parameter");
  requireShape(c.group("{"),`write!(@s,"{}",@arg.checked_sub(1).ok_or(None)?).map_err(|_|None)?;`,a);
  c.need("if",a.has_options);
  const body=new MethodSyntax(c.group("{"));
  body.need(a.s,".","push","(","':'",")",";","let",a.align,"=","if","let","Some","(",a.fill,")","=",a.fill);
  requireShape(body.group("{"),`@s.push_str(@fill);@align.or(Some(">"))`,a);
  body.need("else","{",a.align,"}",";");
  const lines=[
    "        let "+a.has_options+" = "+conditions.slice(0,4).join(" || ")+
      (conditions.length>4?"\n            || "+conditions.slice(4).join(" || "):"")+";",
    substitute(`        let @cap = byte_len(self.span) + (@has_options ? 2 : 0);
        let @s = String.with_capacity(@cap);
        @s.push('{');
        let @arg = self.parameter;
        if (is_some(@arg)) {
            if (@arg === 0 || !write(@s, "{}", @arg - 1).ok) return Err(None);
        }
        if (@has_options) {
            @s.push(':');
            if (is_some(@fill)) {
                @s.push_str(@fill);
                @align = @align ?? Some(">");
            }`,a)
  ];
  const seen=new Set<string>();
  while(body.peek()){
    body.need("if");
    const unwrap=body.accept("let","Some","("),id=body.take();
    if(unwrap)body.need(")","=",id);
    need(args.includes(id)&&id!==a.fill&&!seen.has(id),"option write");
    seen.add(id);
    const block=new MethodSyntax(body.group("{"));
    if(id===a.alt||id===a.zero_fill){
      need(!unwrap,"boolean write");
      block.need(a.s,".","push","(");
      const ch=block.take();need(/^'[!-~]'$/.test(ch),"flag character");
      block.need(")",";");
      lines.push("            if ("+id+") { "+a.s+".push("+ch+"); }");
    }else if(id===a.width||id===a.precision){
      need(unwrap,"numeric write");
      const dot=block.accept(a.s,".","push","(","'.'",")",";");
      requireShape(block.rest(),"@n.@numTranslate(&mut @s).map_err(|_|None)?;",{...a,n:id});
      lines.push("            if (is_some("+id+")) {"+(dot?"\n                "+a.s+".push('.');\n                ":" ")+
        "if (!"+id+"."+a.numTranslate+"("+a.s+").ok) return Err(None);"+(dot?"\n            }":" }"));
      continue;
    }else{
      need(unwrap,"string write");
      block.need(a.s,".","push_str","(",id,")",";");
      lines.push("            if (is_some("+id+")) { "+a.s+".push_str("+id+"); }");
    }
    block.done();
  }
  need(seen.size===args.length-1,"incomplete format writes");
  c.need(a.s,".","push","(","'}'",")",";","Ok","(",a.s,")");c.done();
  lines.push("        }","        "+a.s+".push('}');","        return Ok("+a.s+".to_string());");
  return lines;
}

export function formatTranslation(row:Row,names:Capture){
  const a={...names};
  const head=row.indexOf("{");
  requireShape(row.slice(0,head),"pub(crate)fn @fmtTranslate(&self)->Result<String,Option<String>>",a);
  need(row.at(-1)==="}","format method");
  const c=new MethodSyntax(row.slice(head+1,-1));
  c.need("use","std","::","fmt","::","Write",";");
  const f=flags(c,a);
  const lines=[...f.lines,...counts(c,a),...conversion(c,a),...adjustments(c,a),...output(c,a)];
  distinct([...f.names,a.fill,a.align,a.sign,a.alt,a.width,a.precision,a.type_,a.use_zero_fill,a.is_int,a.zero_fill,
    a.has_options,a.cap,a.s,a.arg,a.Num,"match","is_some","then_some","Some","None","Err","Ok","String","self","format","write","byte_len"]);
  return [
    "export const "+a.Format+" = impl."+a.Format+"({",
    "    "+a.fmtTranslate+"(self): Result<String, Option<String>> {",
    ...lines,"    }","});"
  ].join("\n");
}

import {groupEnd} from "./rust";
import {matchArms,parts,top} from "./fragment";

type Tokens=string[];
function check(ok:unknown,t:Tokens):asserts ok {
  if(!ok) throw new SyntaxError("不支援的游標模式 "+t.slice(0,24).join(" "));
}
function block(head:string,body:string) {
  return head+" {\n"+body.replace(/^./gm,c=>"    "+c)+"\n}";
}
function expr(t:Tokens) {
  check(t.length && t.every(s=>/^(?:\w+|::|[().!,])$/.test(s)),t);
  return t.join("").replaceAll("::",".").replaceAll(",",", ")
    .replace("token.Eof","token.TokenKind.Eof")
    .replace(/([\w.]+)\.(skip|is_delim|as_open_token_kind|as_close_token_kind)\(\)/,"token.$2($1)")
    .replace(/\btoken\.kind\b/g,"tok.kind");
}
function pair(t:Tokens) {
  check(t[0]==="(" && groupEnd(t,0)===t.length && parts(t.slice(1,-1)).length===2,t);
  return "new Pair"+expr(t).replace("(token,","(tok,");
}
function bind(pattern:Tokens,value:string) {
  const p=pattern[0]==="&"?pattern.slice(1):pattern;
  const arity=p[2]==="Token"?2:p[2]==="Delimited"?4:0;
  check(p.slice(0,2).join("")==="TokenTree::" && p[3]==="(" && p.at(-1)===")",p);
  const fields=parts(p.slice(4,-1));
  check(fields.length===arity,p);
  const keys=fields.map((f,i)=>{
    if(f[0]==="ref") f=f.slice(1);
    check(f.length===1,f);
    return f[0]==="_"?"":["first","second","third","fourth"][i]+": "+(f[0]==="token"?"tok":f[0]);
  }).filter(Boolean);
  return "let { "+keys.join(", ")+" } = "+value+";";
}

function optionBranch(t:Tokens) {
  const open=top(t,"{"),end=groupEnd(t,open);
  check(t.slice(0,4).join("")==="ifletSome(" && t[5]===")" && t[6]==="=" && t[end]==="else",t);
  return {name:t[4],value:expr(t.slice(7,open)),body:t.slice(open+1,end-1),rest:t.slice(end+1)};
}

function traversal(t:Tokens):string {
  const output:string[]=[];
  for(const s of parts(t,";")) {
    if(s[0]==="return") {
      output.push("return "+(s[1]==="("?pair(s.slice(1)):expr(s.slice(1)))+";");
    } else if(s[0]==="if") {
      const start=top(s,"{");
      check(groupEnd(s,start)===s.length,s);
      output.push(block("if ("+expr(s.slice(1,start))+")",traversal(s.slice(start+1,-1))));
    } else if(s[0]==="debug_assert") {
      check(s[1]==="!" && s[2]==="(" && groupEnd(s,2)===s.length,s);
      const condition=expr(s.slice(3,-1));
      const guard=condition.includes("tok.kind")?"tok instanceof Token && ":"";
      output.push(s[0]+"("+guard+condition+");");
    } else if(s[0]==="let" && s[1]==="Some") {
      const end=groupEnd(s,2),alt=top(s,"else");
      check(s[end]==="=" && s.slice(alt+1,alt+5).join("")==="{panic!(" && s.at(-1)==="}",s);
      output.push("let tree = "+expr(s.slice(end+1,alt))+";",
        "if (!(tree instanceof Quad)) throw Error("+s[alt+5]+");",bind(s.slice(3,end-1),"tree"));
    } else if(s[0]==="let") {
      check(s[2]==="=",s);
      output.push("let "+s[1]+" = "+(s[3]==="("?pair(s.slice(3)):expr(s.slice(3)))+";");
    } else if(s.includes("replace")) {
      const open=top(s,"(");
      check(s.slice(open+1,open+7).join("")==="mem::replace(&mut" && s.slice(-2).join("")==="))",s);
      const [place,value]=parts(s.slice(open+7,-2));
      // The stack push cannot observe the assignment. Avoid a dynamic key write.
      output.push(expr(s.slice(0,open))+"("+expr(place)+");",expr(place)+" = "+expr(value)+";");
    } else if(s.includes("=")) {
      output.push(parts(s,"=").map(expr).join(" = ")+";");
    } else output.push(expr(s)+";");
  }
  return output.join("\n");
}

// Restoring the parent before the read lets Bun resolve the cursor class.
// Only reorder the infallible assignment for the checked let-else pattern.
function restoreParent(body:Tokens,name:string) {
  const end=top(body,";");
  const assign=body.slice(end+1,top(body,";",end+1));
  const eq=top(body,"=");
  check(body[0]==="let" && body[eq+1]===name &&
    body.slice(eq+2,eq+6).join("")===".curr()" && assign.join("")==="self.curr="+name,body);
  return [...assign,";",...body.slice(0,eq+1),...assign.slice(0,3),
    ...body.slice(eq+2,end+1),...body.slice(end+assign.length+2)];
}

export function nextToken(t:Tokens) {
  check(t[0]==="loop" && groupEnd(t,1)===t.length,t);
  const child=optionBranch(t.slice(2,-1)),parent=optionBranch(child.rest);
  const m=child.body;
  check(m[0]==="match" && m[1]===child.name && m[2]==="{" && m.slice(-2).join("")==="};",m);
  const arms=matchArms(m.slice(3,-2));
  check(arms.length===2 && arms[0].pattern[3]==="Token" && arms[1].pattern[3]==="Delimited",m);
  // Narrow both tuple shapes before reading fields. Bun otherwise merges
  // Pair.first (the token) with Quad.first (the delimiter's span).
  const leaf="if (!("+child.name+" instanceof Pair)) throw TypeError(\"TokenTree\");\n";
  const branches=arms.map(({pattern,value},i)=>block(i?"else":"if (!("+child.name+" instanceof Quad))",
    (i?"":leaf)+bind(pattern,child.name)+"\n"+traversal(value.slice(1,-1)))).join(" ");
  check(parent.rest[0]==="{" && groupEnd(parent.rest,0)===parent.rest.length,parent.rest);
  return block("for (;;)","let "+child.name+" = "+child.value+";\n"+
    block("if ("+child.name+")",branches)+" "+block("else","let "+parent.name+" = "+parent.value+";\n"+
      block("if ("+parent.name+")",traversal(restoreParent(parent.body,parent.name)))+" "+block("else",traversal(parent.rest.slice(1,-1)))));
}

export function enclosing(t:Tokens) {
  const sep=top(t,"&&"),open=top(t,"{"),end=groupEnd(t,open);
  const first=t.slice(0,sep),next=t.slice(sep+1,open);
  check(first.slice(0,4).join("")==="ifletSome(" && first.slice(5,7).join("")===")=" &&
    next.slice(0,3).join("")==="letSome(" && t.slice(end).join("")==="else{None}",t);
  const eq=top(next,"="),value=t.slice(open+1,end-1);
  check(next[eq+1]===first[4] && value.slice(0,3).join("")==="Some((" && value.slice(-2).join("")==="))",t);
  const fields=parts(value.slice(3,-2)).map(p=>{check(p.length===2 && p[0]==="*",p);return p[1]});
  check(fields.join(",")==="delim,span",t);
  return "let "+first[4]+" = "+expr(first.slice(7))+".value;\nlet tree = "+
    expr(next.slice(eq+1)).replace(".","?.")+";\n"+block("if (tree instanceof Quad)",
      bind(next.slice(3,eq-1),"tree")+"\nreturn Some({ "+fields.join(", ")+" })")+" else { return None }";
}

import { resolve } from "node:path";
import type { ResolveUse } from "./use";
import { modulePath } from "./modules";
import { hostCfg, identifierToken, importHeader, rustTokens } from "./rust";
import { translateItems } from "./items";
import { decodeRustString } from "./unescape";

// Keep comments before the top-level declaration they interrupt, so that
// "pub // ... \n const" still has adjacent pub and const tokens. Nested groups
// have their own comment handling, e.g. parameters and match alternatives.
function itemComments(tokens:string[]) {
  if(!tokens.some(t=>t.startsWith("//")))return tokens;
  const out:string[]=[],head:string[]=[];
  let depth=0;
  for(const token of tokens){
    if(token.startsWith("//")){
      // Rust ends a line comment at LF. JS has three more line terminators.
      out.push(token.replace(/\r$/,"").replace(/[\r\u2028\u2029]/g,"$&//"));
      continue;
    }
    const open=token==="(" || token==="{" || token==="[";
    if(depth || open || token===";"){
      for(const part of head)out.push(part);
      head.length=0;
      out.push(token);
      if(open)depth++;
      else if(token===")" || token==="}" || token==="]")depth--;
    }else{
      head.push(token);
    }
  }
  return out.concat(head);
}

// Choose the item translator by Rust tokens, even with trivia between them.
function startsItem(tokens:string[],pos:number) {
  const next=()=>{
    while(tokens[pos]?.startsWith("//"))pos++;
    return tokens[pos++];
  };
  const first=next();
  if (["pub","const","impl","use","mod"].includes(first)) return true;
  if (first==="extern") return next()==="crate";
  if (first==="#") {
    const bracket=next();
    if ((bracket==="!"?next():bracket)!=="[") return false;
    return ["allow","deny","warn","expect","forbid","derive","repr","path","cfg","cfg_attr","doc"].includes(next());
  }
  if (!identifierToken(first)) return false;
  let op=next(),qualified=false;
  while(op==="::" && identifierToken(next())) {
    qualified=true;
    op=next();
  }
  return op==="!" && (qualified || ["macro_rules","include","cfg_select"].includes(first));
}

// Only accept the small Rust grammar that this version can translate completely.
export function translate(source: string, target = "main.ts", resolveUse?: ResolveUse, declarations?: ReadonlySet<string>): string {
  // Both entry paths must agree on where comments, strings and tokens end.
  // Keep line comments available to translateItems for its documentation.
  const offsets:number[]=[];
  const tokens=rustTokens(source,"docs",offsets);
  let pos=0;
  function peek():string|undefined {
    while(tokens[pos]?.startsWith("//"))pos++;
    return tokens[pos];
  }
  const first=peek();
  const item=startsItem(tokens,pos);
  if (first==="#" || item) {
    const items=itemComments(tokens);
    const body=first==="#" ? importHeader(items,resolveUse?.cfg ?? hostCfg()) : items;
    let prepared=body,comments="";
    if (body!==items) {
      // Import lowering consumes trivia before use statements.
      let start=0;
      while (body[start]?.startsWith("//")) comments+=body[start++]+"\n";
      prepared=body.slice(start);
    }
    if (item || body!==items) {
      const path = modulePath(target, resolve(import.meta.dir, "compat"));
      return comments+translateItems(source, path, resolveUse, prepared, declarations);
    }
  }
  const lines = ["function main() {"];

  function fail(message: string): never {
    const line = source.slice(0, offsets[pos]??source.length).split("\n").length;
    throw new SyntaxError(`第 ${line} 行：${message}`);
  }

  function take(token:string):boolean {
    if(peek()!==token)return false;
    pos++;
    return true;
  }

  function expect(token: string) {
    take(token) || fail(`預期 ${token}`);
  }

  for (const token of ["fn", "main", "(", ")", "{"]) expect(token);
  while (!take("}")) {
    expect("println");
    expect("!");
    expect("(");
    const literal = peek();
    if (!literal?.startsWith('"') || literal.length<2 || !literal.endsWith('"')) fail("預期字串常值");
    const message = formatLiteral(literal.slice(1, -1).replaceAll("\r\n","\n"), fail);
    pos++;
    expect(")");
    lines.push(`    console.log(${JSON.stringify(message)});`);
    if (!take(";")) {
      expect("}");
      break;
    }
  }
  if (peek()!==undefined) fail("只支援單一 fn main()");
  return [...lines, "}", "", "main();", ""].join("\n");
}

function formatLiteral(value: string, fail: (message: string) => never): string {
  let decoded:string;
  try { decoded=decodeRustString(value); }
  catch(error) {
    if(error instanceof SyntaxError)fail(error.message);
    throw error;
  }
  // println! interprets format braces after Rust has decoded the string.
  return decoded.replace(/{{|}}|[{}]/g, (part) => {
    if (part.length === 1) fail("目前不支援 println! 格式化參數");
    return part[0];
  });
}

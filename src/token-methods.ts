import { groups, item, matchArms, parts, top } from "./fragment";
import { groupEnd } from "./rust";
import { tupleFields } from "./tuple-enum";

function requirePattern(ok:unknown,body:string[]):asserts ok {
  if (!ok) throw new SyntaxError("不支援的列舉模式 "+body.slice(0,24).join(" "));
}

function tailMatch(body:string[],head:string,tail="") {
  const open=top(body,"{"),end=groupEnd(body,open);
  requirePattern(body.slice(0,open).join("")===head && body.slice(end).join("")===tail,body);
  return matchArms(body.slice(open+1,end-1));
}

export function tokenMethods(tokens:string[]) {
  const members=tupleFields(item(tokens,"enum","TokenKind").body)!;
  const targets=tupleFields(item(tokens,"enum","Delimiter").body)!;
  const source:string[]=[],lines=["const K = TokenKind;"];
  function methods(owner:string,names:string[]) {
    const blocks=groups(tokens,"impl",owner);
    source.push("impl "+owner+" {");
    const result=names.map(name=>{
      const defs=blocks.flatMap(b=>groups(b.body,"fn",name));
      requirePattern(defs.length===1,[owner,name]);
      source.push(defs[0].tokens.join(" "));
      return defs[0];
    });
    source.push("}");
    return result;
  }
  function pattern(p:string[]) {
    const fields=members.get(p[0]);
    requirePattern(fields!==undefined,p);
    if (!fields.length) requirePattern(p.length===1,p);
    else requirePattern(p.slice(1).join("")==="(..)" ||
      (fields.length===1 && p.slice(1).join("")==="(_)"),p);
    return p[0];
  }
  const delimiters=methods("TokenKind",["open_delim","close_delim"]);
  for (const {head,body} of delimiters) {
    const arms=tailMatch(body,"match*self");
    const rest=arms.pop(),forward=arms.pop();
    requirePattern(rest?.tokens.join("")==="_=>None," && forward && arms.length>0,body);
    lines.push("", "export function "+head[2]+"(self: TokenKindValue): Option<DelimiterValue> {",
      "    return match(self, [");
    for (const {pattern:p,value} of arms) {
      const to=value[4];
      requirePattern(value.join("")==="Some(Delimiter::"+to+")" && targets.get(to)?.length===0,p);
      lines.push("        K."+pattern(p)+", Some(Delimiter."+to+"),");
    }
    const [from,,arg]=forward.pattern,to=forward.value[4];
    requirePattern(forward.pattern.join("")===from+"("+arg+")" &&
      forward.value.join("")==="Some(Delimiter::"+to+"("+arg+"))" &&
      members.get(from)?.length===1 && targets.get(to)?.length===1 &&
      members.get(from)![0].join("::")===targets.get(to)![0].join("::"),forward.tokens);
    lines.push("    ], K."+from+", Delimiter."+to+", None);","}");
  }

  const [isDelim]=methods("TokenKind",["is_delim"]);
  const checks=parts(isDelim.body,"||").map(call=>{
    requirePattern(["open_delim","close_delim"].includes(call[2]) &&
      call.join("")==="self."+call[2]+"().is_some()",call);
    return call[2]+"(self) !== null";
  });
  lines.push("","export function is_delim(self: TokenKindValue) {",
    "    return "+checks.join(" || ")+";","}");

  for (const [owner,names] of [["InvisibleOrigin",["skip"]],
    ["Delimiter",["skip","as_open_token_kind","as_close_token_kind"]]] as const) {
    const variants=tupleFields(item(tokens,"enum",owner).body)!;
    for (const {head,body} of methods(owner,[...names])) {
      const name=head[2],predicate=name==="skip";
      const pending=new Set(variants.keys());
      const arms=tailMatch(body,body[1]==="*"?"match*self":"matchself");
      if (predicate) {
        const payloads=[...variants].filter(([,fields])=>fields.length);
        requirePattern(arms.length===2 && payloads.length===1 &&
          arms[1].pattern.length>=3 && arms[1].pattern[2]!==undefined &&
          (arms[0].pattern[4]==="_" ? arms[0].pattern[2]===payloads[0][0] :
           arms[1].pattern[2]===payloads[0][0] && arms[1].pattern[4]!=="_"),body);
      }
      const pairs:string[]=[];
      let forward="";
      for (const arm of arms) {
        const value=arm.value.join("");
        const keys=parts(arm.pattern,"|").map(p=>{
          const key=p[2],fields=variants.get(key);
          requirePattern(p[0]===owner && p[1]==="::" && fields && pending.delete(key),p);
          if(!fields.length) requirePattern(p.length===3,p);
          else {
            requirePattern(fields.length===1 && p.length===6 && p[3]==="(" && p[5]===")",p);
            const arg=p[4],to=arm.value[0];
            if(predicate && arg!=="_") {
              requirePattern(value===arg+".skip()" && fields[0].join("")==="InvisibleOrigin",arm.tokens);
              forward=owner+"."+key+", skip_origin";
            } else if(!predicate) {
              requirePattern(value===to+"("+arg+")" && members.get(to)?.[0]?.join("")===fields[0].join(""),arm.tokens);
              forward=owner+"."+key+", K."+to;
            }
          }
          return owner+"."+key;
        });
        if(forward) {
          requirePattern(arm===arms.at(-1) && keys.length===1,arm.tokens);
          continue;
        }
        requirePattern(predicate?/^(true|false)$/.test(value):members.get(value)?.length===0 && keys.length===1,arm.tokens);
        pairs.push((keys.length===1?keys[0]:"["+keys.join(", ")+"]")+", "+(predicate?value:"K."+value));
      }
      requirePattern(!pending.size && (predicate || forward),body);
      lines.push("",(owner==="Delimiter"?"export function "+name:"function "+name+"_origin")+
        "(self: "+owner+"Value) {",
        predicate?"    return "+(forward?"matchBool":"flag")+"(self, "+[...pairs,...(forward?[forward]:[])].join(", ")+");":
          "    return match(self, [\n        "+pairs.join(",\n        ")+",\n    ], "+forward+", None)!;","}");
    }
  }

  const [split]=methods("TokenKind",["break_two_token_op"]);
  const start=split.body.indexOf("{");
  requirePattern(split.body.slice(0,start).join("")==="assert!(n==1||n==2);Some(match(self,n)" &&
    split.body.slice(-2).join("")==="})",split.body);
  const splits=matchArms(split.body.slice(start+1,-2));
  requirePattern(splits.pop()?.tokens.join("")==="_=>returnNone,",split.body);
  lines.push("","export const break_two_token_op = splitRules<TokenKindValue>(K, [");
  for(const {pattern:p,value} of splits) {
    requirePattern(p.join("")==="("+p[1]+","+p[3]+")" && ["1","2"].includes(p[3]) &&
      value.join("")==="("+value[1]+","+value[3]+")" &&
      [p[1],value[1],value[3]].every(k=>members.get(k)?.length===0),p);
    lines.push('    "'+p.join("")+" => "+value.join("")+'",');
  }
  lines.push("]);");
  const [predicate,join]=methods("Token",["is_punct","glue"]);
  const remaining=new Set(members.keys());
  lines.push("","const punct = cases(K, {");
  for (const {pattern:p,value} of tailMatch(predicate.body,"matchself.kind")) {
    const keys=parts(p,"|").map(pattern);
    requirePattern(value.length===1 && ["true","false"].includes(value[0]) &&
      keys.every(k=>remaining.delete(k)),p);
    lines.push('    "'+keys.join("|")+'": '+value[0]+",");
  }
  requirePattern(!remaining.size,[...remaining]);
  lines.push("});","","export function is_punct(self: Token) {","    return punct(tag(self.kind));","}");

  const arms=tailMatch(join.body,"letkind=match(&self.kind,&joint.kind)",
    ";Some(Token::new(kind,self.span.to(joint.span)))");
  const rows=new Map<string,Set<string>>();
  lines.push("","const join = pairRules<TokenKindValue>([");
  for (const {pattern:p,value} of arms) {
    const [left,right]=parts(p.slice(1,-1));
    const keys=parts(left,"|").map(pattern);
    const wildcard=right.join("")==="_";
    const k=wildcard?"_":right[0];
    for (const key of keys) {
      const seen=rows.get(key) ?? new Set<string>();
      requirePattern(!seen.has("_") && !seen.has(k),p);
      seen.add(k);
      rows.set(key,seen);
    }
    const first=keys.length===1?"K."+keys[0]:'variants(K, "'+keys.join("|")+'")';
    let result:string;
    if (wildcard) {
      requirePattern(["returnNone","{returnNone;}"].includes(value.join("")),value);
      result="returnNone";
    } else if (right.length===1) {
      requirePattern(members.get(k)?.length===0 && value.length===1 && members.get(value[0])?.length===0,value);
      result="K."+value[0];
    } else {
      // Forward the second tuple slot and intern a prefixed symbol in
      // the first. Both constructors must carry the same pair of types.
      const [from,,first,,second]=right,to=value[1],format=value[11];
      const fields=members.get(from);
      requirePattern(fields?.length===2 && fields[0].join("")==="Symbol" &&
        JSON.stringify(fields)===JSON.stringify(members.get(to)) &&
        right.join("")===from+"("+first+","+second+")" &&
        value.join("")==="{"+to+"(Symbol::intern(&format!("+format+")),*"+second+")}",value);
      const suffix="{"+first+"}"+'"';
      requirePattern(format.startsWith('"') && format.endsWith(suffix),value);
      const prefix=format.slice(1,-suffix.length);
      requirePattern(!/[{}\\]/.test(prefix),value);
      result=`{tag: K.${to}, prefix: ${JSON.stringify(prefix)}}`;
    }
    lines.push("    ["+first+", "+(wildcard?"_":"K."+k)+", "+result+"],");
  }
  for (const key of members.keys()) requirePattern(rows.get(key)?.has("_"),[key]);
  lines.push("]);","","export function glue(self: Token, joint: Token): Option<Token> {",
    "    const kind = join(self.kind, joint.kind);","    if (kind === None) return None;",
    "    return Some(Token.new(kind, Span.to(self.span, joint.span)));","}");
  return {source:source.join("\n"),ts:lines.join("\n")+"\n"};
}

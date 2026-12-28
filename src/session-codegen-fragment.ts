import {implMethods,item,matchArms,parts} from "./fragment";
import {projection,select,upstream,writeFragments} from "./projection";

// Map the actual switch literals, including the rightmost -O precedence.
// Read the optimization dispatch from config.rs so the CLI and MIR share it.
export function optLevels(t:string[]){
  const level=item(t,"enum","OptLevel"),parse=item(t,"fn","parse_opt_level");
  const variants=parts(level.body).map(p=>p.join(""));
  const header=select(parse.body,`let max_o=matches.opt_positions("O").into_iter().max();
    let max_c=matches.opt_strs_pos("C").into_iter().flat_map(|(i,s)|{
      if let Some("opt-level")=s.split('=').next(){Some(i)}else{None}
    }).max();if max_o>max_c{`);
  const key=parse.body.slice(header.length,header.length+3).join("").replaceAll("::",".");
  if(!variants.includes(key.slice("OptLevel.".length)))throw SyntaxError("unknown -O level");
  const open=select(parse.body.slice(header.length+3),"}else{match cg.opt_level.as_ref(){");
  const arms=matchArms(parse.body.slice(header.length+3+open.length,-2));
  const out=["export enum OptLevel { "+variants.join(", ")+" }","",
    "function parse_opt_level(early_dcx: s.EarlyDiagCtxt, matches: s.Matches, cg: s.CodegenOptions): OptLevel {",
    '    let max_o = matches.opt_positions("O").max();',
    '    let max_c = matches.opt_strs_pos("C").flat_map((i, s) => {',
    `        if ("opt-level" === s.split('=')[0]) return i;`,
    '        return null;',
    '    }).max();',
    '    if (max_o > max_c) {',
    "        return "+key+";",
    "    } else {",
    "        switch (cg.opt_level) {"];
  const order:string[]=[];
  for(const arm of arms){
    const value=arm.value.join("").replaceAll("::",".");
    if(arm.pattern[0]==="arg"){
      const message=arm.value.find(v=>v.startsWith('"optimization level needs to be'));
      if(!message || !message.includes("{arg}"))throw SyntaxError("optimization level diagnostic");
      const literal=message.replace(/\\\n\s*/g,"");
      out.push('            default: return early_dcx.early_fatal('+literal+'.replace("{arg}", cg.opt_level));');
      continue;
    }
    const index=variants.indexOf(value.slice("OptLevel.".length));
    if(index<0 || !/^"[0123sz]"$/.test(arm.pattern[0]) || order[index])throw SyntaxError("opt-level");
    order[index]=arm.pattern[0];
    out.push("            case "+arm.pattern[0]+": return "+value+";");
  }
  if(order.filter(Boolean).length!==variants.length)throw SyntaxError("missing optimization levels");
  out.push("        }","    }","}","","export const opt_levels = ["+order.join(", ")+"];","");
  return {rust:[...level.tokens,...parse.tokens],ts:out.join("\n")};
}

export async function boolOptionsFragment(input?:string){
  const file="rustc_session/src/options",t=await upstream(file,input);
  const parse=item(t,"mod","parse"),source=[select(parse.body,"pub(crate) use super::*;").join(" ")];
  const out=['import { Option, bool, str, matches, Some, None } from "../../../src/option";',""];
  for(const name of ["parse_bool","parse_opt_bool"]){
    const fn=item(parse.body,"fn",name);
    const optional=name==="parse_opt_bool";
    source.push(fn.tokens.join(" "));
    out.push("export function "+name+"(slot: ["+(optional?"Option<bool>":"bool")+"], v: Option<str>): bool {");
    const head=select(fn.body,"match v{");
    for(const arm of matchArms(fn.body.slice(head.length,-1))){
      if(arm.pattern[0]==="_" && arm.value.join("")==="false"){
        out.push("    return false;");
        continue;
      }
      const literal=arm.value.join("").match(/^\{\*slot=(?:Some\()?(true|false)\)?;true\}$/);
      if(!literal)throw SyntaxError(name);
      const keys=arm.pattern.join("").split("|").map(pattern=>{
        if(pattern==="None")return "None";
        const m=pattern.match(/^Some\(("[a-z]+")\)$/);
        if(!m)throw SyntaxError(name);
        return pattern;
      });
      const value=optional?"Some("+literal[1]+")":literal[1];
      out.push("    if (matches(v, "+keys.join(", ")+")) {","        slot[0] = "+value+";","        return true;","    }");
    }
    out.push("}","");
  }
  return projection(file,source,out);
}

export async function sessionChecksFragment(input?:string){
  const file="rustc_session/src/session",t=await upstream(file,input);
  const source=[select(t,"impl Session{").join(" ")];
  const out=['import { Session, bool } from "../../../src/interface";',""];
  const impl=implMethods(t,"Session","overflow_checks");
  for(const [name,expected] of [["verbose_internals","self.opts.unstable_opts.verbose_internals"],
    ["unstable_options","self.opts.unstable_opts.unstable_options"],
    ["overflow_checks","self.opts.cg.overflow_checks.unwrap_or(self.opts.debug_assertions)"],
    ["ub_checks","self.opts.unstable_opts.ub_checks.unwrap_or(self.opts.debug_assertions)"],
    ["contract_checks","self.opts.unstable_opts.contract_checks.unwrap_or(false)"]]){
    const fn=item(impl,"fn",name);
    if(fn.body.join("")!==expected)throw SyntaxError("Session::"+name);
    source.push(fn.tokens.join(" "));
    out.push("export function "+name+"(self: Session): bool {","    return "+expected.replace(/\.unwrap_or\((.+)\)$/, " ?? $1")+";","}","");
  }
  source.push("}");
  return projection(file,source,out);
}
if(import.meta.main)await writeFragments([await boolOptionsFragment(),await sessionChecksFragment()]);

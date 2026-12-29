import {optLevels} from "./session-codegen-fragment";
import {resolve} from "node:path";
import {groupEnd,rustTokens} from "./rust";
import {item,parts,top} from "./fragment";
import {checkSimilarity} from "./similarity";

export function requireShape(ok:unknown,what:string):asserts ok {
  if(!ok)throw SyntaxError("unsupported driver fragment: "+what);
}

export async function fragmentSource(path:string,source?:string){
  return rustTokens(source??await Bun.file(resolve(import.meta.dir,"../compiler",path+".rs")).text());
}

export function fragmentResult(path:string,source:string,ts:string){
  const report=checkSimilarity(path+".rs 片段",source,ts);
  return {target:resolve(import.meta.dir,"../output",path+".partial.ts"),ts,report};
}

// Lower a Rust macro invocation consisting of Variant => { field: literal, ... }
// rows. Retain all fields, including upstream help and default filename strings.
export function variantTable(tokens:string[],name:string){
  let i=top(tokens,name);
  while(i<tokens.length && tokens[i+1]!=="!")i=top(tokens,name,i+1);
  requireShape(tokens[i+1]==="!" && tokens[i+2]==="{",name);
  const end=groupEnd(tokens,i+2);
  const rows=parts(tokens.slice(i+3,end-1)).map(row=>{
    let pos=0;
    while(row[pos]==="#" && row[pos+1]==="[")pos=groupEnd(row,pos+1);
    const variant=row[pos];
    requireShape(/^\w+$/.test(variant) && row[pos+1]==="=>" && row[pos+2]==="{" &&
      groupEnd(row,pos+2)===row.length,name);
    const fields=parts(row.slice(pos+3,-1)).map(field=>{
      const [key,colon,raw]=field;
      requireShape(field.length===3 && /^\w+$/.test(key) && colon===":" &&
        (raw.startsWith('"') || raw==="true" || raw==="false"),name+"."+key);
      return {key,raw};
    });
    return {variant,fields};
  });
  return {source:tokens.slice(i,end).join(" "),rows};
}

export async function outputFragment(source?:string){
  const file="rustc_session/src/output";
  const table=variantTable(await fragmentSource(file,source),"define_output_types");
  const lines=["export const OutputType = {"];
  const seen=new Set<string>();
  for(const {variant,fields} of table.rows){
    const shorthand=fields.find(f=>f.key==="shorthand")?.raw;
    requireShape(shorthand && !seen.has(shorthand) && fields.some(f=>f.key==="extension"),variant);
    seen.add(shorthand);
    lines.push("  "+variant+": {",...fields.map(f=>"    "+f.key+": "+f.raw+","),"  },");
  }
  lines.push("} as const;","");
  return fragmentResult(file,table.source,lines.join("\n"));
}

export async function configFragment(source?:string){
  const file="rustc_session/src/config",t=await fragmentSource(file,source);
  return renderConfig(t,"../../../src/session",file);
}

export function renderConfig(t:string[],session:string,file:string){
  const levels=optLevels(t);
  const parse=item(t,"fn","parse_output_types"),split=item(t,"fn","split_out_file_name");
  const b=parse.body,match=split.body;
  const outer=top(b,"{"),loop=top(b,"{",outer+1),inner=top(b,"{",loop+1);
  const label=b[loop-2],delimiter=b[inner-2],assign=top(b,";",inner+1);
  const defaultAt=groupEnd(b,outer)+1;
  const fallback=b.slice(defaultAt).join("").match(/^ifoutput_types\.is_empty\(\)\{output_types\.insert\(OutputType::(\w+),None\);\}OutputTypes\(output_types\)$/);
  requireShape(fallback && b.slice(0,loop-2).join("")==="letmutoutput_types=BTreeMap::new();if!unstable_opts.parse_crate_root_only{forlistinmatches.opt_strs(" &&
    b.slice(loop+1,inner-2).join("")==="foroutput_typeinlist.split(" &&
    b.slice(inner+1,assign).join("")==="let(shorthand,path)=split_out_file_name(output_type)" &&
    b.slice(groupEnd(b,inner)-10,groupEnd(b,inner)).join("").endsWith("output_types.insert(output_type,path);}"),file);
  const fatal=b.find(x=>x.startsWith('"unknown emission type:'));
  const unstable=b.join("").match(/ifoutput_type==OutputType::(\w+)&&!unstable_opts\.unstable_options/);
  requireShape(fatal && unstable && b.join("").includes("OutputType::from_shorthand(shorthand).unwrap_or_else") &&
    match.slice(0,5).join("")==="matcharg.split_once(" &&
    match.slice(6).join("")==="){None=>(arg,None),Some((kind,\"-\"))=>(kind,Some(OutFileName::Stdout)),Some((kind,path))=>(kind,Some(OutFileName::Real(PathBuf::from(path)))),}",file);
  const build=item(t,"fn","build_session_options");
  const selected:string[]=[],lines:string[]=[];
  const bindings=new Map([
    ["edition",/^parse_crate_edition\(early_dcx,matches,has_input\)$/],
    ["crate_name",/^matches\.opt_str\("[\w-]+"\)$/],
    ["unstable_opts",/^UnstableOptions::build\(early_dcx,matches,&mutcollected_options\)$/],
    ["output_types",/^parse_output_types\(early_dcx,&unstable_opts,matches\)$/],
    ["cg",/^CodegenOptions::build\(early_dcx,matches,&mutcollected_options\)$/],
    ["opt_level",/^parse_opt_level\(early_dcx,matches,&cg\)$/],
    ["debug_assertions",/^cg\.debug_assertions\.unwrap_or\(opt_level==OptLevel::No\)$/],
  ]);
  let cursor=0;
  for(const [name,pattern] of bindings){
    const i=top(build.body,name,cursor),end=top(build.body,";",i);
    const rhs=build.body.slice(i+2,end).join("");
    requireShape(build.body[i+1]==="=" && pattern.test(rhs),name);
    selected.push(...build.body.slice(i-(build.body[i-1]==="mut"?2:1),end+1));
    lines.push("    const "+name+" = "+rhs.replace("parse_crate_edition","s.parse_crate_edition")
      .replace("UnstableOptions::build(early_dcx,matches,&mutcollected_options)","new s.UnstableOptions()")
      .replace("CodegenOptions::build(early_dcx,matches,&mutcollected_options)","s.CodegenOptions.build(early_dcx,matches)")
      .replace("cg.debug_assertions.unwrap_or(opt_level==OptLevel::No)","cg.debug_assertions ?? (opt_level === OptLevel.No)")
      .replace("&cg","cg").replace("&unstable_opts","unstable_opts").replaceAll(",",", ")+";");
    cursor=end+1;
  }
  const fields=parts(build.body.slice(top(build.body,"Options",cursor)+2,-1))
    .filter(f=>f.length===1 && bindings.has(f[0]) || f.join("")==="optimize:opt_level")
    .map(f=>f.join(""));
  requireShape(new Set(fields).size===bindings.size,"Options");
  const projection=[...build.head,"{",...selected,"Options","{",fields.join(","),"}","}"];
  const ts=`import * as s from ${JSON.stringify(session)};

${levels.ts}

export function build_session_options(early_dcx: s.EarlyDiagCtxt, matches: s.Matches, has_input: boolean) {
${lines.join("\n")}
    return { ${fields.join(", ")} };
}

export function parse_output_types(early_dcx: s.EarlyDiagCtxt, unstable_opts: s.UnstableOptions, matches: s.Matches): s.OutputTypes {
    const output_types = new s.OutputTypes();
    if (!unstable_opts.parse_crate_root_only) {
        for (const list of matches.opt_strs(${label})) {
            for (const arg of String(list).split(${delimiter})) {
                const [shorthand, path] = split_out_file_name(arg);
                if (path === "") early_dcx.early_fatal("missing output path");
                const output_type = s.from_shorthand(shorthand);
                if (!output_type) early_dcx.early_fatal(${fatal}.replace("{shorthand}", shorthand).replace("{display}", s.shorthands_display()));
                if (output_type === s.OutputType.${unstable[1]}.shorthand && !unstable_opts.unstable_options) {
                    early_dcx.early_fatal(s.OutputType.${unstable[1]}.shorthand + " requested but -Zunstable-options not specified");
                }
                output_types.insert(output_type, path);
            }
        }
    }
    if (output_types.is_empty()) {
        output_types.insert(s.OutputType.${fallback[1]}.shorthand, undefined);
    }
    return output_types;
}

export function split_out_file_name(arg: string): [string, s.OutFileName] {
    const [kind, path] = s.split_once(arg, ${match[5]});
    if (path === undefined) return [arg, undefined];
    if (path === "-") return [kind, s.OutFileName.Stdout];
    return [kind, s.OutFileName.Real(path)];
}
`;
  return fragmentResult(file,[...levels.rust,...projection,...parse.tokens,...split.tokens].join(" "),ts);
}

if(import.meta.main){
  for(const f of [await outputFragment(),await configFragment()]){
    console.log(f.report);
    await Bun.write(f.target,f.ts);
  }
}

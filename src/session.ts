import {OutputType} from "../output/rustc_session/src/output.partial";
export {OutputType};

export class EarlyDiagCtxt {
  early_fatal(message:string):never { throw SyntaxError(message); }
}

// Stable CLI subset. Unsupported -Z switches are rejected by the option parser.
export class UnstableOptions {
  readonly parse_crate_root_only=false;
  readonly unstable_options=false;
}

export class Matches {
  constructor(readonly emit:string[],readonly edition?:string,readonly crate_name?:string) {}
  opt_strs(key:string){
    if(key==="emit")return this.emit;
    throw Error("unsupported list option "+key);
  }
  opt_str(key:string){
    if(key==="edition")return this.edition;
    if(key==="crate-name")return this.crate_name;
    throw Error("unsupported string option "+key);
  }
}

export function parse_crate_edition(dcx:EarlyDiagCtxt,matches:Matches,_has_input:boolean){
  const arg=matches.opt_str("edition")??"2015";
  if(!["2015","2018","2021","2024"].includes(arg))dcx.early_fatal("unsupported edition: "+arg);
  return arg;
}

export type OutFileName=string|undefined;
export const OutFileName = {
  Stdout:"-",
  Real(path:string){
    if(!path)throw SyntaxError("missing output path");
    return path;
  }
}

export function split_once(s:string,sep:string):[string,string|undefined]{
  const i=s.indexOf(sep);
  return i<0?[s,undefined]:[s.slice(0,i),s.slice(i+sep.length)];
}

export class OutputTypes {
  readonly paths=new Map<string,OutFileName>();
  insert(key:string,path:OutFileName){this.paths.set(key,path);}
  contains_key(key:{shorthand:string}){return this.paths.has(key.shorthand);}
  len(){return this.paths.size;}
  is_empty(){return this.paths.size===0;}
}

export const extensions=new Map<string,string>();
for(const row of Object.values(OutputType)){
  extensions.set(row.shorthand,row.extension?"."+row.extension:process.platform==="win32"?".exe":"");
}
extensions.set("ts",".ts");

export function from_shorthand(name:string){return extensions.has(name)?name:"";}
export function shorthands_display(){const names:string[]=[];for(const k of extensions.keys())names.push("`"+k+"`");return names.join(", ");}

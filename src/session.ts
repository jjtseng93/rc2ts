import {parse_opt_bool} from "../output/rustc_session/src/options.partial";
import {OutputType} from "../output/rustc_session/src/output.partial";
export {OutputType};

export class EarlyDiagCtxt {
  early_fatal(message:string):never { throw SyntaxError(message); }
}

// Stable CLI subset. Unsupported -Z switches are rejected by the option parser.
export class UnstableOptions {
  readonly parse_crate_root_only=false;
  readonly unstable_options=false;
  readonly crate_attr:string[]=[];
  readonly ub_checks:boolean|null=null;
  readonly contract_checks:boolean|null=null;
}

class Positions {
  private last=-1;
  push(pos:number){this.last=Math.max(this.last,pos);}
  max(){return this.last;}
}

class CodegenFlags {
  readonly args:{position:number,raw:string}[]=[];
  push(position:number,raw:string){this.args.push({position,raw});}
  flat_map(f:(i:number,s:string)=>number|null){
    const positions=new Positions();
    for(const {position,raw} of this.args){
      const value=f(position,raw);
      if(value!==null)positions.push(value);
    }
    return positions;
  }
}

export class CodegenOptions {
  opt_level="0";
  overflow_checks:boolean|null=null;
  debug_assertions:boolean|null=null;
  extra_filename="";
  static build(early_dcx:EarlyDiagCtxt,matches:Matches){
    const cg=new CodegenOptions();
    for(const {raw} of matches.opt_strs_pos("C").args){
      const [key,value]=split_once(raw,"=");
      switch(key){
        case "opt-level":
          if(value===undefined)return early_dcx.early_fatal("missing value for opt-level");
          cg.opt_level=value;
          break;
        case "extra-filename":
          if(value===undefined)return early_dcx.early_fatal("missing value for extra-filename");
          cg.extra_filename=value;
          break;
        case "debug-assertions":case "overflow-checks":{
          const slot:[boolean|null]=[null];
          if(!parse_opt_bool(slot,value??null))early_dcx.early_fatal("incorrect value for "+key+": "+value);
          if(key==="overflow-checks")cg.overflow_checks=slot[0];
          else cg.debug_assertions=slot[0];
          break;
        }
        default:early_dcx.early_fatal("unsupported codegen option: "+key);
      }
    }
    return cg;
  }
}

export class Matches {
  private optimization?:Positions;
  private codegen_flags?:CodegenFlags;
  opt_positions(key:string){
    if(key!=="O")throw Error("unsupported flag "+key);
    return this.optimization??=new Positions();
  }
  opt_strs_pos(key:string){
    if(key!=="C")throw Error("unsupported codegen flag "+key);
    return this.codegen_flags??=new CodegenFlags();
  }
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

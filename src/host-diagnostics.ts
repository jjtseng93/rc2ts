import {is_ascii_alphabetic} from "./host-numbers";
export {is_ascii_alphabetic};

export function primary_span<S>(span:S,message:string){return {span,message};}
// A structured fatal diagnostic can be inspected and cancelled by the
// caller before anything reaches its output stream.
export class Diag{
  readonly helps:string[]=[];
  private live=true;
  constructor(readonly message:string){}
  help(message:string){
    if(!this.live)throw Error("cancelled diagnostic");
    this.helps.push(message);
    return this;
  }
  emit_fatal():never{
    this.cancel();
    throw SyntaxError(this.message+(this.helps.length?"\n"+this.helps.join("\n"):""));
  }
  cancel(){
    if(!this.live)throw Error("cancelled diagnostic");
    this.live=false;
  }
}
export class ErrorGuaranteed{
  constructor(readonly message:string){}
  raise_fatal():never{throw SyntaxError(this.message);}
}
export class EarlyDiagCtxt{
  readonly errors:string[]=[];
  early_err(message:string){this.errors.push(message);return new ErrorGuaranteed(message);}
  early_fatal(message:string):never { throw SyntaxError(message); }
  early_struct_fatal(message:string){return new Diag(message);}
}
// The session uses a local subset of options. Explicit namespace support
// on a parsed option does not enable unstable switches in the CLI.
export class UnstableOptions {
  constructor(readonly namespaced_crates=false,readonly unstable_options=false,readonly verbose_internals=false){}
  readonly parse_crate_root_only=false;
  readonly crate_attr:string[]=[];
  readonly ub_checks:boolean|null=null;
  readonly contract_checks:boolean|null=null;
}

export function is_ascii_alphanumeric(ch:string){
  const x=ch.charCodeAt(0);
  return x>=48&&x<=57||is_ascii_alphabetic(ch);
}

// Avoid structuredClone on a diagnostic, which would discard its methods
// on the error path. Keep the message when an Err reaches unwrap.
export function unwrap_diag<T>(result:import("./compat").Result<T,Diag>){
  if(result.ok)return result.value;
  throw Error("called Result::unwrap() on an Err value: "+result.error.message);
}

// Raw messages are string views. An inline Fluent template is a separate
// value, so a string containing braces is never treated as a translation.
export type DiagMessage=string|{inline:string};
export type DiagArgMap=Map<string,string|number>;
export const Default={default():DiagArgMap{return new Map();}};
export type Suggestions<T=never>={tag:"Enabled";data:T[]};
export const Suggestions={Enabled<T>(data:T[]):Suggestions<T>{return {tag:"Enabled",data};}};

// Callers provide the already-parsed getopts collection. Preserve duplicates
// and the order of repeated options (no new argument parsing in this layer).
export declare namespace getopts {
  interface Matches { opt_strs(name:string):string[] }
}

// In a text-only interner, Rust Symbol equality is string equality. Only
// the synchronous scope created by a translated caller records new names.
type InternedSymbol=string;
export {InternedSymbol as Symbol};
type Globals={edition:number;symbols:Set<string>;symbol_interner?:object};
let active:Globals|undefined;
const InternedSymbol={
  as_str(s:string){return s;},
  intern(text:string){
    if(active)active.symbols.add(text);
    return text;
  },
};
export const SessionGlobals={
  new(edition:number,extra_symbols:readonly string[],_sm_inputs:null,storage?:{with_extra_symbols(values:readonly string[]):object}):Globals{
    return {edition,symbols:new Set(extra_symbols),symbol_interner:storage?.with_extra_symbols(extra_symbols)};
  },
};
export const SESSION_GLOBALS={
  is_set(){return !!active;},
  get(){if(!active)throw Error("missing session globals");return active;},
  enter(globals:Globals){
    const previous=active;
    active=globals;
    return {[Symbol.dispose](){active=previous;}};
  },
  set<R>(globals:Globals,run:()=>R):R{
    const previous=active;
    active=globals;
    try{return run();}finally{active=previous;}
  },
};

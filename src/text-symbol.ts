// In a text-only interner, Rust Symbol equality is string equality. Only
// the synchronous scope created by a translated caller records new names.
type InternedSymbol=string;
export {InternedSymbol as Symbol};
type Globals={edition:number;symbols:Set<string>};
let active:Globals|undefined;
const InternedSymbol={
  intern(text:string){
    if(active)active.symbols.add(text);
    return text;
  },
};
export const SessionGlobals={
  new(edition:number,extra_symbols:readonly string[],_sm_inputs:null):Globals{
    return {edition,symbols:new Set(extra_symbols)};
  },
};
export const SESSION_GLOBALS={
  is_set(){return !!active;},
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

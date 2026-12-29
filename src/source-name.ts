// Keep source map lookups on the path-only constructor. A leading NUL
// disambiguates local anonymous inputs from paths accepted by the OS.

export const FileName={
  Real(path:string){return path;},
  Anon(hash:{readonly inner:bigint}){return "\0anon:"+String(hash.inner);}
};

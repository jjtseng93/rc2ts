import { tsName } from "./rust";
import { readDirective, type Directives, type Use } from "./use";

type Marker={docs:string[];name:string;region:string;flags:Map<string,string>};
export type MarkerPlan={trait:Use;context:Use;associated:string;markers:Marker[]};

// A private unit tuple has no public constructor. Project the impl's
// associated items only, keeping the lifetime on each type alias.
export function markerPlan(tokens:string[]):MarkerPlan|undefined {
  const imports:Directives={uses:[],modules:[]};
  let i=0;
  while (tokens[i]==="use") i=readDirective(tokens,i,imports);
  if (imports.uses.length!==2 || imports.uses.some(u=>u.glob || u.vis)) return;
  const names=new Set(["bool","impl"]);
  function reserve(id:string) {
    if (!/^[A-Za-z_]\w*$/.test(id ?? "") || tsName(id)!==id || names.has(id)) return false;
    names.add(id);
    return true;
  }
  if (!imports.uses.every(u=>reserve(u.local))) return;
  const markers:Marker[]=[];
  let plan:MarkerPlan|undefined;
  function take(...seq:string[]) {
    if (!seq.every((t,j)=>tokens[i+j]===t)) return false;
    i+=seq.length;
    return true;
  }
  while (i<tokens.length) {
    const docs:string[]=[];
    while (tokens[i]?.startsWith("//")) docs.push(tokens[i++]);
    if (!take("pub","struct")) return;
    const name=tokens[i++];
    if (!reserve(name) || !take("(","(",")",")",";","impl","<","'")) return;
    const region=tokens[i],base=tokens[i+2];
    if (!/^\w+$/.test(region ?? "") ||
        !take(region,">",base,"<","'",region,">","for",name,"{")) return;
    const associated=tokens[i+1],ty=tokens[i+3];
    if (!take("type",associated,"=",ty,"<","'",region,">",";")) return;
    if (!plan) {
      const trait=imports.uses.find(u=>u.local===base),context=imports.uses.find(u=>u.local===ty);
      if (!trait || !context || trait===context || !reserve(associated)) return;
      plan={trait,context,associated,markers};
    }
    if (plan.trait.local!==base || plan.context.local!==ty || plan.associated!==associated) return;
    const flags=new Map<string,string>();
    while (tokens[i]==="const") {
      const key=tokens[i+1],value=tokens[i+5];
      if (flags.has(key) || (!markers.length && !reserve(key)) || !["true","false"].includes(value) ||
          !take("const",key,":","bool","=",value,";")) return;
      flags.set(key,value);
    }
    if (!flags.size || !take("}") || (markers.length && [...flags.keys()].join()!==[...markers[0].flags.keys()].join())) return;
    markers.push({name,docs,region,flags});
  }
  return plan;
}

export function renderMarkers({trait,context,associated,markers}:MarkerPlan,base:string,ty:string) {
  const lines=[`import { ${trait.local}, bool } from "${base}";`,`import { ${context.local} } from "${ty}";`];
  for (const {name,docs,region,flags} of markers) {
    lines.push("",...docs,`export namespace ${name} {`,
      `    type impl<$${region}> = ${trait.local}<$${region}, typeof ${name}>;`,
      `    export type ${associated}<$${region}> = ${context.local}<$${region}>;`);
    for (const [key,value] of flags) lines.push(`    export const ${key}: bool = ${value};`);
    lines.push("}");
  }
  return lines.join("\n")+"\n";
}

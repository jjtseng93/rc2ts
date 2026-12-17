// Select manifest dependencies before scanning Rust items. Feature requests
// are unified by package directory, including renamed and versioned crates.
export type Dependency = string | {
  package?:string; version?:string; path?:string; optional?:boolean;
  features?:string[]; "default-features"?:boolean;
};
export type DependencyTables = Partial<Record<"dependencies"|"dev-dependencies"|"build-dependencies",Record<string,Dependency>>>;
export type Edge = {
  key:string; value:Dependency; target?:string; bind:()=>void;
};
export type PackageFeatures = {
  cfg:Set<string>; rules:Record<string,string[]>; edges:Edge[]; initial:string[];
};

export function activatePackages(packages:Map<string,PackageFeatures>,roots:string[]) {
  const active=new Set<Edge>();
  const pending=new Map<Edge,Set<string>>();
  const seen=new Map<string,Set<string>>();
  const queue=roots.map(dir=>({dir,feature:""}));
  function enable(edge:Edge) {
    if (active.has(edge)) return;
    active.add(edge);
    edge.bind();
    const {target:dir,value}=edge;
    if (!dir) return;
    queue.push({dir,feature:""});
    if (typeof value==="string" || value["default-features"]!==false) queue.push({dir,feature:"default"});
    if (typeof value==="object") for (const feature of value.features ?? []) queue.push({dir,feature});
    for (const feature of pending.get(edge) ?? []) queue.push({dir,feature});
  }
  for (const {dir,feature} of queue) {
    const pkg=packages.get(dir);
    if (!pkg) continue;
    const visited=seen.get(dir) ?? new Set<string>();
    if (visited.has(feature)) continue;
    visited.add(feature);
    seen.set(dir,visited);
    if (!feature) {
      for (const edge of pkg.edges) if (typeof edge.value==="string" || !edge.value.optional) enable(edge);
      for (const name of pkg.initial) queue.push({dir,feature:name});
      continue;
    }
    if (!Object.hasOwn(pkg.rules,feature)) continue;
    pkg.cfg.add("feature="+feature);
    for (const rule of pkg.rules[feature]) {
      if (rule.startsWith("dep:")) {
        for (const edge of pkg.edges) if (edge.key===rule.slice(4)) enable(edge);
        continue;
      }
      const [key,forwarded]=rule.split("/");
      if (!forwarded) {
        queue.push({dir,feature:key});
        continue;
      }
      const weak=key.endsWith("?");
      const alias=weak ? key.slice(0,-1) : key;
      for (const edge of pkg.edges) {
        if (edge.key!==alias) continue;
        if (!weak) {
          enable(edge);
          if (typeof edge.value==="object" && edge.value.optional && pkg.rules[alias]?.includes("dep:"+alias))
            queue.push({dir,feature:alias});
        }
        if (!edge.target) continue;
        if (active.has(edge)) queue.push({dir:edge.target,feature:forwarded});
        else {
          const requests=pending.get(edge) ?? new Set<string>();
          requests.add(forwarded);
          pending.set(edge,requests);
        }
      }
    }
  }
  return new Set(seen.keys());
}

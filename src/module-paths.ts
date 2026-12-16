// A module re-export names a whole subtree. Keep the defining TS file
// separately from the destination so a single-file rebuild can remove an
// alias even when the original module did not change.
export type ModuleAlias = { owner:string; base:string; target:string; via?:string };

export function containsAlias(name:string,aliases:ReadonlyMap<string,ModuleAlias>) {
  if (!aliases.size) return false;
  while (!aliases.has(name)) {
    const end=name.lastIndexOf("::");
    if (end<0) return false;
    name=name.slice(0,end);
  }
  return true;
}

export function projectAliases(paths:Map<string,string>,aliases:ReadonlyMap<string,ModuleAlias>) {
  if (!aliases.size) return;
  // Index direct children once. A prefix may be an inline module without
  // an independent file. Do not rewrite a descendant to its parent's file.
  const children=new Map<string,Set<string>>();
  for (const path of [...paths.keys(),...aliases.keys()]) {
    if (path.endsWith("::")) continue;
    const segments=path.split("::");
    let parent=segments[0];
    for (const segment of segments.slice(1)) {
      if (!children.has(parent)) children.set(parent,new Set());
      children.get(parent)!.add(segment);
      parent+="::"+segment;
    }
  }
  function add(name:string,target:string) {
    if (paths.has(name) && paths.get(name)!==target) throw new SyntaxError("Rust 路徑衝突 "+name);
    paths.set(name,target);
  }
  function visit(name:string,origin:string,seen:Set<string>) {
    const link=aliases.get(origin);
    if (link) {
      add(name,link.target);
      if (seen.has(origin)) return;
      seen=new Set(seen).add(origin);
      origin=link.base;
    } else {
      const file=paths.get(origin);
      if (file) add(name,file);
    }
    for (const child of children.get(origin) ?? []) {
      visit(name+"::"+child,origin+"::"+child,seen);
    }
  }
  for (const alias of aliases.keys()) visit(alias,alias,new Set());
}

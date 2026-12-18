import { resolve, sep } from "node:path";
import { existsSync, realpathSync, readFileSync } from "node:fs";
import { compilerTargets } from "./compiler-targets";

// Registry directories contain many versions. Only admit matching manifests
// for versions present in the user-supplied lockfile. Never download a crate.
export function lockedSources(registry:string,lockfile:string):string[] {
  const root=realpathSync(registry);
  const lock=Bun.TOML.parse(readFileSync(lockfile,"utf8")) as {package:{name:string;version:string;source?:string}[]};
  const sources=new Set<string>();
  for (const {name,version,source} of lock.package) {
    if (!source?.startsWith("registry+") || !/^[\w-]+$/.test(name) || !/^[\w.+-]+$/.test(version)) continue;
    const dir=resolve(root,name+"-"+version);
    const path=resolve(dir,"Cargo.toml");
    if (!existsSync(path) || !realpathSync(dir).startsWith(root+sep) || !realpathSync(path).startsWith(realpathSync(dir)+sep)) continue;
    const {package:spec}=Bun.TOML.parse(readFileSync(path,"utf8")) as {package?:{name:string;version:string}};
    if (spec?.name===name && spec.version===version) sources.add(dir);
  }
  return [...sources];
}

// Resolve an unqualified lockfile edge against that same lockfile before
// combining independent workspaces. Avoid accidentally upgrading a dependency
// to another backend's compatible but different version.
export type LockWorkspace={id:number;packages:Set<string>;pins:Map<string,Set<string>>};
export type DependencyPins=ReadonlyMap<string,ReadonlySet<string>> & {workspaces?:LockWorkspace[]};
export function lockedDependencies(paths:readonly string[]) {
  const pins=new Map<string,Set<string>>();
  const workspaces:LockWorkspace[]=[];
  for (const path of new Set(paths.map(p=>realpathSync(p)))) {
    const workspace:LockWorkspace={id:workspaces.length,packages:new Set(),pins:new Map()};
    workspaces.push(workspace);
    const lock=Bun.TOML.parse(readFileSync(path,"utf8")) as {package:{name:string;version:string;dependencies?:string[]}[]};
    const versions=new Map<string,string[]>();
    for (const pkg of lock.package) {
      workspace.packages.add(pkg.name+"@"+pkg.version);
      const list=versions.get(pkg.name) ?? [];
      list.push(pkg.version);
      versions.set(pkg.name,list);
    }
    for (const pkg of lock.package) for (const dep of pkg.dependencies ?? []) {
      const [name,version]=dep.split(" ");
      const key=pkg.name+"@"+pkg.version+"/"+name;
      for (const graph of [pins,workspace.pins]) {
        const choices=graph.get(key) ?? new Set<string>();
        for (const v of version ? [version] : versions.get(name) ?? []) choices.add(v);
        graph.set(key,choices);
      }
    }
  }
  return Object.assign(pins,{workspaces});
}

export function isSourceOption(arg:string) {
  return arg==="--tests" || arg==="--compiler-targets" || [
    "--target-os=","--test-entry=","--feature=","--no-default-features=","--cfg=","--without-cfg=","--root=","--crate-root=","--edition=","--extern=","--fragments=",
    "--out-dir=","--macro-env=","--library=","--macro-source=","--crate-source=","--registry=","--lockfile=",
  ].some(key=>arg.startsWith(key));
}

export function sourceOptions(args:string[]) {
  if (args.includes("--compiler-targets")) args=[...new Set([...compilerTargets,...args])];
  const macroFiles = new Map<string,{file:string[];features:string[]}>();
  for (const arg of args) {
    if (!arg.startsWith("--macro-source=")) continue;
    const match = /^--macro-source=(\w+(?:::\w+)*)(?::([^=]+))?=(.+)$/.exec(arg);
    if (!match) throw new SyntaxError("需要 --macro-source=crate[::module][:feature,...]=file.rs");
    const entry = macroFiles.get(match[1]) ?? {file:[],features:[]};
    entry.file.push(match[3]);
    if (match[2]) entry.features.push(...match[2].split(","));
    macroFiles.set(match[1],entry);
  }
  const options=(key:string)=>args.filter(s=>s.startsWith(key)).map(s=>s.slice(key.length));
  const outDirs=new Map<string,string>();
  for (const value of options("--out-dir=")) {
    const split=value.indexOf("=");
    if (split<1 || split===value.length-1) throw new SyntaxError("需要 --out-dir=package-version=path");
    outDirs.set(value.slice(0,split),value.slice(split+1));
  }
  const macroEnv=new Map<string,string>();
  for (const pair of options("--macro-env=")) {
    const split=pair.indexOf("=");
    if (split<1) throw new SyntaxError("需要 --macro-env=NAME=value");
    macroEnv.set(pair.slice(0,split),pair.slice(split+1));
  }
  const crateSources=options("--crate-source=");
  const registries=options("--registry=");
  const locks=options("--lockfile=");
  if (!!registries.length !== !!locks.length) throw new SyntaxError("需要同時指定 --registry 和 --lockfile");
  const found=new Map<string,string>();
  for (const registry of registries) for (const lock of locks) {
    for (const dir of lockedSources(registry,lock)) {
      const id=dir.split(sep).at(-1)!;
      if (!found.has(id)) found.set(id,dir);
    }
  }
  crateSources.push(...found.values());
  const libraries=options("--library=");
  if (libraries.length>1 || libraries[0]==="") throw new SyntaxError("需要單一 --library=path");
  const entries=options("--test-entry=");
  if (entries.length>1 || entries[0]==="") throw new SyntaxError("需要單一 --test-entry=path");
  const operatingSystems=options("--target-os=");
  if (operatingSystems.length>1) throw new SyntaxError("每次只能指定一個目標作業系統");
  const targets={
    targetOS:operatingSystems.at(0),
    tests:args.includes("--tests") || entries.length>0,testEntry:entries.at(0),
    features:options("--feature="),cfg:options("--cfg="),withoutCfg:options("--without-cfg="),
    noDefaultFeatures:options("--no-default-features="),
    crateRoots:options("--crate-root="),
    roots:options("--root="),editions:options("--edition="),externs:options("--extern="),
    fragments:options("--fragments="),
  };
  return {macroFiles,crateSources,locks,library:libraries.at(0),outDirs,macroEnv,targets};
}

export type SourceOptions=ReturnType<typeof sourceOptions>;

import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { existsSync, realpathSync } from "node:fs";

export type AuditTargets={
  tests?:boolean;
  testEntry?:string;
  published?:readonly string[];
  sharedOutputs?:readonly string[];
  arch?:string;
  targetOS?:string;
  editions?:readonly string[];
  fragments?:readonly string[];
  roots?:readonly string[];
  crateRoots?:readonly string[];
  externs?:readonly string[];
  features?:readonly string[];
  noDefaultFeatures?:readonly string[];
  cfg?:readonly string[];
  withoutCfg?:readonly string[];
};

type TestSpec={name?:string;path?:string;"required-features"?:string[]};
export function integrationTests(dir:string,declared:TestSpec[],automatic:boolean) {
  const entries=new Map<string,TestSpec>();
  for (const spec of declared) {
    if (!spec.name && !spec.path) throw new SyntaxError("測試入口缺少 name 或 path");
    const nested=join(dir,"tests",spec.name ?? "","main.rs");
    const flat=join(dir,"tests",spec.name+".rs");
    const entry=spec.path ? resolve(dir,spec.path) : existsSync(flat) ? flat : nested;
    entries.set(entry,spec);
  }
  if (automatic) {
    const names=new Set(declared.map(t=>t.name));
    for (const pattern of ["tests/*.rs","tests/*/main.rs"]) for (const path of new Bun.Glob(pattern).scanSync({cwd:dir})) {
      const file=resolve(dir,path);
      const name=basename(path)==="main.rs" && dirname(path)!=="tests" ? basename(dirname(path)) : basename(path,".rs");
      if (!names.has(name) && !entries.has(file)) entries.set(file,{name});
    }
  }
  return entries;
}

export function standaloneTargets(root:string,opts:AuditTargets) {
  const entries=new Set<string>();
  for (const pattern of opts.roots ?? []) {
    if (pattern.startsWith("/") || pattern.split("/").includes("..")) throw new SyntaxError("入口超出來源樹 "+pattern);
    let found=false;
    for (const path of new Bun.Glob(pattern).scanSync({cwd:root,onlyFiles:true})) {
      const file=resolve(root,path);
      if (!file.endsWith(".rs") || !realpathSync(file).startsWith(realpathSync(root)+sep)) throw new SyntaxError("無效的入口 "+path);
      entries.add(file);
      found=true;
    }
    if (!found) throw new SyntaxError("找不到入口 "+pattern);
  }
  const mappings=(opts.externs ?? []).map(value=>{
    const match=/^([^:]+):(\w+)=(.+)$/.exec(value);
    if (!match) throw new SyntaxError("需要 --extern=prefix:name=file.rs");
    const [,prefix,alias,path]=match;
    const file=resolve(root,path);
    if (!entries.has(file)) throw new SyntaxError("外部來源也必須列入入口 "+path);
    return {prefix:resolve(root,prefix)+sep,alias,file};
  });
  const editions=new Map<string,string>();
  for (const value of opts.editions ?? []) {
    const match=/^(.+):(2015|2018|2021|2024)$/.exec(value);
    if (!match || !entries.has(resolve(root,match[1]))) throw new SyntaxError("需要 --edition=入口.rs:年份 "+value);
    editions.set(resolve(root,match[1]),match[2]);
  }
  return [...entries].sort().map(entry=>{
    const externs=new Map<string,string>();
    for (const {prefix,alias,file} of mappings) if (entry.startsWith(prefix) && entry!==file) {
      if (externs.has(alias)) throw new SyntaxError("重複外部來源 "+alias+" "+relative(root,entry));
      externs.set(alias,file);
    }
    return {entry,externs,edition:editions.get(entry) ?? "2024"};
  });
}
